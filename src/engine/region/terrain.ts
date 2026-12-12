import { clamp, SimplexNoise } from "../math/noise";
import { SeededRNG } from "../math/rng";
import { SpatialIndex } from "../sim/mesh";
import { aStarPath } from "../sim/networks";
import type {
  RegionBounds,
  RegionalConstraints,
  WorldGeophysics,
  WorldMesh,
  WorldState,
} from "../types";
import { clip, inside, local, point } from "./projection";

// Resample each clipped parent stem into a connected high-resolution graph.
function channels(
  parent: WorldState,
  mesh: WorldMesh,
  b: RegionBounds,
  index: SpatialIndex,
) {
  const result: RegionalConstraints["channels"] = [];
  for (const river of parent.geophysics.rivers) {
    let cells: number[] = [],
      inflow = 0;
    function finish(leavesRegion: boolean) {
      if (cells.length >= 2)
        result.push({ name: river.name, cells, inflow, leavesRegion });
      cells = [];
    }
    for (let j = 1; j < river.cellPath.length; j++) {
      const start = river.cellPath[j - 1];
      const a = point(parent.mesh, start),
        z = point(parent.mesh, river.cellPath[j]);
      const section = clip(b, a, z);
      if (!section) continue;
      const [u, v] = section.map((p) => index.findCell(...local(mesh, b, p)));
      if (!cells.length) {
        cells.push(u);
        inflow = inside(b, a) ? 0 : parent.geophysics.riverFlux[start];
      }
      const path = aStarPath(mesh, u, v, (_a, _b, d) => d);
      if (path)
        for (const c of path.slice(1)) {
          const repeat = cells.indexOf(c);
          if (repeat >= 0) cells.length = repeat + 1;
          else cells.push(c);
        }
      if (!inside(b, z)) finish(true);
    }
    finish(false);
  }
  return result;
}

export function inheritTerrain(
  parent: WorldState,
  mesh: WorldMesh,
  b: RegionBounds,
  index: SpatialIndex,
  rng: SeededRNG,
) {
  const N = mesh.cellCount,
    pm = parent.mesh,
    pg = parent.geophysics;
  const source = new SpatialIndex(pm),
    noise = new SimplexNoise(rng);
  const owner = new Int32Array(N),
    cellFaction = new Int16Array(N);
  const step = Math.sqrt((pm.width * pm.height) / pm.cellCount);
  const pixel = Math.sqrt((mesh.width * mesh.height) / N);
  const seaLevel = parent.meta.seaLevelOffsetM;
  const g: WorldGeophysics = {
    baseElevation: new Float32Array(N),
    elevation: new Float32Array(N),
    tectonicPlate: new Uint8Array(N),
    tectonicStress: new Float32Array(N),
    craterMask: new Float32Array(N),
    slope: new Float32Array(N),
    isWater: new Uint8Array(N),
    isFlooded: new Uint8Array(N),
    isSeawallProtected: new Uint8Array(N),
    coastDistance: new Int16Array(N),
    drainageElevation: new Float64Array(N),
    downhill: new Int32Array(N),
    riverFlux: new Float32Array(N),
    rivers: [],
  };
  const regional: RegionalConstraints = {
    seaLevel,
    protectedCells: [],
    lakes: [],
    oceans: [],
    climate: [],
    channels: channels(parent, mesh, b, index),
  };
  mesh.regional = regional;
  for (let i = 0; i < N; i++) {
    const [px, py] = point(mesh, i);
    const x = b.minX + (px / mesh.width) * (b.maxX - b.minX),
      y = b.minY + (py / mesh.height) * (b.maxY - b.minY);
    const c = source.findCell(x, y);
    owner[i] = c;
    const fx = px / pixel / 4,
      fy = py / pixel / 4;
    const micro = noise.fbm2D(fx, fy, 4);
    const stable = !!pg.isSeawallProtected[c] || pg.isWater[c] === 2;
    // Perturb only near a former cell edge. Preserve all authored sample
    // points, including one-cell islands and narrow painted borders.
    const distance = Math.hypot(
      x - pm.centroids[2 * c],
      y - pm.centroids[2 * c + 1],
    );
    const warp = stable ? 0 : Math.min(step * 0.16, distance * 0.33);
    const near = source.findCell(
      clamp(x + micro * warp, 0, pm.width),
      clamp(y + noise.fbm2D(fx + 37, fy, 3) * warp, 0, pm.height),
    );
    cellFaction[i] = parent.factions.cellFaction[near];
    let sum = 0,
      weights = 0;
    for (const n of [c, ...pm.neighbors[c]]) {
      const d2 =
        (pm.centroids[n * 2] - x) ** 2 + (pm.centroids[n * 2 + 1] - y) ** 2;
      const weight = 1 / Math.max(1e-9, d2 ** 1.5);
      weights += weight;
      sum += weight * pg.baseElevation[n];
    }
    const amp =
      (12 + pg.slope[c] * 180) *
      parent.meta.params.tectonicRoughness *
      Math.min(1, (distance / step) * 3);
    let h = sum / weights + amp * micro;
    if (stable || distance < 0.001) h = pg.baseElevation[c];
    else {
      // Do not let deep ocean samples pull entire mountain promontories
      // below datum. Domain warp supplies sub-cell shoreline variation.
      const dry = pg.isWater[near] === 0;
      const margin = Math.max(0.05, Math.abs(pg.elevation[near]) * 0.12);
      h = dry ? Math.max(h, seaLevel + margin) : Math.min(h, seaLevel - margin);
    }
    g.baseElevation[i] = h;
    g.tectonicPlate[i] = pg.tectonicPlate[c];
    g.tectonicStress[i] = pg.tectonicStress[c];
    g.craterMask[i] = pg.craterMask[c];
    if (pg.isSeawallProtected[c]) regional.protectedCells.push(i);
    if (pg.isWater[c] === 2) regional.lakes.push(i);
    if (pg.isWater[c] === 1) regional.oceans.push(i);
    regional.climate.push({
      temperature: parent.environment.temperatureC[c],
      moisture: parent.environment.moisture[c],
      elevation: pg.elevation[c],
      water: !!pg.isWater[c],
    });
  }
  return { g, owner, cellFaction };
}

// Maintain a coastal city's actual waterfront at its pinned site. A parent
// harbour spans a much larger cell than its local terminal. Cut the shortest
// inlet toward the corresponding sea, never through another pinned city.
export function preserveHarbors(
  parent: WorldState,
  mesh: WorldMesh,
  g: WorldGeophysics,
  pins: Map<number, number>,
) {
  const locked = new Set(pins.values());
  const level = parent.meta.seaLevelOffsetM;
  for (const [c, site] of pins) {
    if (parent.mesh.isCoastal[c] !== 1 || parent.geophysics.isWater[c])
      continue;
    const queue = [site],
      prev = new Map<number, number>([[site, -1]]);
    for (let head = 0; head < queue.length; head++) {
      const v = queue[head];
      if (
        v !== site &&
        g.baseElevation[v] < level &&
        mesh.regional!.oceans.includes(v)
      ) {
        for (let n = prev.get(v)!; n !== site; n = prev.get(n)!) {
          g.baseElevation[n] = -2;
          mesh.regional!.oceans.push(n);
        }
        break;
      }
      for (const n of mesh.neighbors[v])
        if (!prev.has(n) && !locked.has(n)) {
          prev.set(n, v);
          queue.push(n);
        }
    }
  }
}
