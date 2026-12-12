import { worldUnitsToKm } from '../math/geometry';
import { clamp, SimplexNoise, smoothstep } from '../math/noise';
import { SeededRNG } from '../math/rng';
import { generateLandmassName } from '../naming';
import {
  GenerationParams,
  HeightmapInput,
  LandmassKind,
  LandmassRecord,
  PresetId,
  RiverRecord,
  WorldGeophysics,
  WorldMesh,
} from '../types';

function sampleHeightmapBilinear(hm: HeightmapInput, u: number, v: number): number {
  const x = clamp(u, 0, 1) * (hm.width - 1);
  const y = clamp(v, 0, 1) * (hm.height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(hm.width - 1, x0 + 1);
  const y1 = Math.min(hm.height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const i00 = hm.data[y0 * hm.width + x0];
  const i10 = hm.data[y0 * hm.width + x1];
  const i01 = hm.data[y1 * hm.width + x0];
  const i11 = hm.data[y1 * hm.width + x1];
  const top = i00 + (i10 - i00) * fx;
  const bot = i01 + (i11 - i01) * fx;
  return top + (bot - top) * fy;
}

/** Map normalized height h relative to sea threshold s into realistic meters with rich coastal lowlands */
function hypsometricMeters(h: number, seaThreshold: number, preset: PresetId): number {
  if (h >= seaThreshold) {
    const t = clamp((h - seaThreshold) / Math.max(0.001, 1 - seaThreshold), 0, 1);
    if (preset === 'future_earth') {
      // Realistic coastal plain (0..80m) so +0..+70m sea-level rise floods ~18-26% of lowlands cleanly
      if (t < 0.095) {
        return (t / 0.095) * 78;
      }
      const u = (t - 0.095) / 0.905;
      return 78 + Math.pow(u, 1.62) * 7600;
    }
    if (preset === 'exoplanet') {
      return Math.pow(t, 1.35) * 9200;
    }
    if (preset === 'ecumenopolis') {
      // Terraced deck elevations (meters above coolant datum)
      const stepped = Math.floor(t * 9) / 9;
      return (stepped * 0.72 + t * 0.28) * 4200;
    }
    return Math.pow(t, 1.48) * 8400;
  } else {
    const t = clamp((seaThreshold - h) / Math.max(0.001, seaThreshold), 0, 1);
    if (preset === 'future_earth') {
      if (t < 0.18) return -(t / 0.18) * 180; // continental shelf
      const u = (t - 0.18) / 0.82;
      return -180 - Math.pow(u, 1.25) * 7800;
    }
    if (preset === 'ecumenopolis') {
      return -Math.pow(t, 0.9) * 3400;
    }
    return -Math.pow(t, 1.2) * 7200;
  }
}

export function generateBaseGeophysics(
  mesh: WorldMesh,
  params: GenerationParams,
  rng: SeededRNG,
  heightmap?: HeightmapInput | null
): WorldGeophysics {
  const N = mesh.cellCount;
  const noiseA = new SimplexNoise(rng.fork('elevA'));
  const noiseB = new SimplexNoise(rng.fork('elevB'));
  const noiseWarp = new SimplexNoise(rng.fork('warp'));

  const raw = new Float32Array(N);
  const tectonicPlate = new Uint8Array(N);
  const tectonicStress = new Float32Array(N);
  const craterMask = new Float32Array(N);

  // Build synthetic tectonic plates (cylindrically wrapped in X)
  const plateCount = params.preset === 'ecumenopolis' ? 14 : rng.int(10, 16);
  const plateU = new Float32Array(plateCount);
  const plateV = new Float32Array(plateCount);
  const plateBias = new Float32Array(plateCount);
  const plateVX = new Float32Array(plateCount);
  const plateVY = new Float32Array(plateCount);

  for (let p = 0; p < plateCount; p++) {
    plateU[p] = rng.next();
    plateV[p] = rng.range(0.08, 0.92);
    // Mix of continental and oceanic plates
    plateBias[p] = rng.chance(1 - params.seaCoverage * 0.85) ? rng.range(0.18, 0.42) : rng.range(-0.38, -0.08);
    const ang = rng.range(0, Math.PI * 2);
    plateVX[p] = Math.cos(ang);
    plateVY[p] = Math.sin(ang);
  }

  // Optional impact craters (exoplanet, alien, tiny trace on earth)
  interface Crater {
    u: number;
    v: number;
    r: number;
    depth: number;
    hasPeak: boolean;
  }
  const craters: Crater[] = [];
  if (params.craterDensity > 0.01 && !heightmap) {
    const count = Math.round(params.craterDensity * 48);
    for (let c = 0; c < count; c++) {
      const big = c < Math.max(2, Math.floor(count * 0.14));
      craters.push({
        u: rng.next(),
        v: rng.range(0.06, 0.94),
        r: big ? rng.range(0.045, 0.095) : rng.range(0.014, 0.042),
        depth: big ? rng.range(0.24, 0.38) : rng.range(0.12, 0.24),
        hasPeak: big && rng.chance(0.65),
      });
    }
  }

  // Ecumenopolis structural trench lines & spire hubs
  const spireHubs: Array<{ u: number; v: number; r: number }> = [];
  if (params.preset === 'ecumenopolis') {
    const hubCount = 9;
    for (let i = 0; i < hubCount; i++) {
      spireHubs.push({
        u: rng.range(0.08, 0.92),
        v: rng.range(0.16, 0.84),
        r: rng.range(0.08, 0.15),
      });
    }
  }

  const rough = params.tectonicRoughness;

  for (let i = 0; i < N; i++) {
    const x = mesh.centroids[i * 2];
    const y = mesh.centroids[i * 2 + 1];
    const u = x / mesh.width;
    const v = y / mesh.height;

    // Domain warp for organic continents
    const warpAmt = params.preset === 'alien_biosphere' ? 0.085 : params.preset === 'ecumenopolis' ? 0.012 : 0.048;
    const wu = (u + noiseWarp.fbmCyl(u, v, 3.2, 1.8, 3) * warpAmt + 1) % 1;
    const wv = clamp(v + noiseWarp.fbmCyl(u + 0.37, v + 0.19, 3.2, 1.8, 3) * warpAmt, 0, 1);

    // Find 2 nearest tectonic plates (wrapped in X)
    let d1 = Infinity;
    let d2 = Infinity;
    let p1 = 0;
    let p2 = 0;
    for (let p = 0; p < plateCount; p++) {
      let du = Math.abs(wu - plateU[p]);
      if (du > 0.5) du = 1 - du;
      du *= 2.0; // aspect compensation (2:1)
      const dv = wv - plateV[p];
      const dist =
        params.preset === 'ecumenopolis'
          ? Math.max(Math.abs(du), Math.abs(dv)) * 0.72 + (Math.abs(du) + Math.abs(dv)) * 0.28
          : Math.hypot(du, dv);
      if (dist < d1) {
        d2 = d1;
        p2 = p1;
        d1 = dist;
        p1 = p;
      } else if (dist < d2) {
        d2 = dist;
        p2 = p;
      }
    }

    tectonicPlate[i] = p1;
    const borderProx = 1 - smoothstep(0, 0.14, d2 - d1);

    // Convergence vs divergence between p1 and p2
    let relX = plateU[p2] - plateU[p1];
    if (relX > 0.5) relX -= 1;
    if (relX < -0.5) relX += 1;
    const relY = plateV[p2] - plateV[p1];
    const relLen = Math.hypot(relX, relY) || 1;
    const nx = relX / relLen;
    const ny = relY / relLen;
    const convergence = (plateVX[p1] - plateVX[p2]) * nx + (plateVY[p1] - plateVY[p2]) * ny;

    const stress = clamp(borderProx * (0.45 + 0.55 * Math.abs(convergence) * 0.65), 0, 1);
    tectonicStress[i] = stress;

    let h = 0;

    if (heightmap && params.preset === 'future_earth') {
      const sampled = sampleHeightmapBilinear(heightmap, u, v);
      const micro = noiseB.fbmCyl(u, v, 18, 9, 3) * 0.018;
      h = clamp(sampled + micro, 0, 1);
      // Estimate tectonic stress softly from ridge noise + high elevation
      tectonicStress[i] = clamp(stress * 0.4 + Math.max(0, sampled - 0.72) * 1.6, 0, 1);
    } else if (params.preset === 'future_earth') {
      const cont = noiseA.fbmCyl(wu, wv, 3.6, 2.0, 5);
      const detail = noiseB.fbmCyl(u, v, 11.0, 5.5, 4);
      const ridges = noiseB.ridgedCyl(wu, wv, 6.4, 3.4, 4);
      const plateTerm = plateBias[p1] * 0.52;
      const mountainBelt = convergence > 0 ? borderProx * ridges * (0.35 + rough * 0.45) : -borderProx * 0.22;
      // Gentle polar margin taper so continents don't slab awkwardly along top/bottom
      const polarFade = smoothstep(0.0, 0.09, v) * smoothstep(1.0, 0.91, v);
      h = (cont * 0.58 + detail * 0.16 * rough + plateTerm + mountainBelt) * (0.55 + 0.45 * polarFade);
      // Slight antarctic-style southern shelf option
      if (v > 0.88) h += (v - 0.88) * 1.1;
      h = h * 0.5 + 0.5;
    } else if (params.preset === 'exoplanet') {
      // Martian-like hemisphere/highland dichotomy + sharp ridges + canyons
      const macro = noiseA.fbmCyl(wu, wv, 3.0, 1.7, 5);
      const ridges = noiseB.ridgedCyl(wu, wv, 7.5, 3.8, 4);
      const canyon = 1 - Math.abs(noiseWarp.cylindrical(u, v, 2.8, 1.6));
      const canyonCut = canyon > 0.93 ? -Math.pow((canyon - 0.93) / 0.07, 1.4) * 0.36 : 0;
      const dichotomy = (v - 0.44) * 0.28;
      h = 0.52 + macro * 0.38 + (ridges - 0.45) * 0.34 * rough + plateBias[p1] * 0.22 + dichotomy + canyonCut;
    } else if (params.preset === 'ecumenopolis') {
      // Plated megastructure blocks, rectilinear trenches, circular heat-sink reservoirs, hive spires
      const macro = noiseA.fbmCyl(wu, wv, 3.0, 1.6, 3);
      const gridX = Math.abs(((u * 14) % 1) - 0.5) * 2;
      const gridY = Math.abs(((v * 7) % 1) - 0.5) * 2;
      const trench = gridX > 0.91 || gridY > 0.91 ? -0.34 : 0;
      const plateStep = Math.round((plateBias[p1] + 0.4) * 4) / 4;
      let spire = 0;
      for (let s = 0; s < spireHubs.length; s++) {
        const sh = spireHubs[s];
        const du = (u - sh.u) * 2;
        const dv = v - sh.v;
        const d = Math.hypot(du, dv);
        if (d < sh.r) {
          const t = 1 - d / sh.r;
          spire = Math.max(spire, Math.pow(t, 1.5) * 0.52);
        }
      }
      const borderTrench = borderProx > 0.62 ? -0.38 * (borderProx - 0.62) / 0.38 : 0;
      h = 0.42 + params.platingDensity * 0.16 + macro * 0.2 + plateStep * 0.16 + trench + borderTrench + spire;
      tectonicStress[i] = clamp(Math.max(borderProx * 0.7, trench < 0 ? 0.55 : 0), 0, 1);
    } else {
      // Alien Biosphere: heavily warped archipelagos, fractured ridges, volcanic rings
      const macro = noiseA.fbmCyl(wu, wv, 4.4, 2.4, 5);
      const ridges = noiseB.ridgedCyl(wu, wv, 8.2, 4.2, 4);
      const cellular = Math.abs(noiseWarp.fbmCyl(u, v, 6.0, 3.2, 3));
      let tidalMod = 0;
      if (params.tidalLock) {
        // Subtle ridge belt near twilight terminator (lon ~ -90 and +90 when substellar = 0)
        const lonRad = (u * 2 - 1) * Math.PI;
        const latRad = (0.5 - v) * Math.PI;
        const cosAng = Math.cos(latRad) * Math.cos(lonRad);
        const ang = Math.acos(clamp(cosAng, -1, 1)); // 0 at substellar, pi/2 at terminator
        const term = Math.exp(-Math.pow((ang - Math.PI / 2) / 0.32, 2));
        tidalMod = term * 0.14 - (ang < 0.45 ? 0.08 : 0);
      }
      h = 0.5 + macro * 0.44 + (ridges - 0.4) * 0.34 * rough - cellular * 0.18 + plateBias[p1] * 0.25 + tidalMod;
    }

    // Apply procedural impact craters
    if (craters.length > 0) {
      let cMask = 0;
      for (let c = 0; c < craters.length; c++) {
        const cr = craters[c];
        let du = Math.abs(u - cr.u);
        if (du > 0.5) du = 1 - du;
        du *= 2.0;
        const dv = v - cr.v;
        const d = Math.hypot(du, dv) / cr.r;
        if (d < 1.35) {
          if (d < 0.85) {
            const bowl = Math.pow(d / 0.85, 2.2) - 1; // -1 at center, 0 at 0.85
            h += bowl * cr.depth * 0.72;
            if (cr.hasPeak && d < 0.22) {
              h += (1 - d / 0.22) * cr.depth * 0.38;
            }
            cMask = Math.max(cMask, 0.85 * (1 - d * 0.4));
          } else {
            // Raised ejecta rim
            const rt = 1 - Math.abs(d - 0.98) / 0.37;
            if (rt > 0) {
              h += rt * rt * cr.depth * 0.48;
              cMask = Math.max(cMask, rt * 0.95);
            }
          }
        }
      }
      craterMask[i] = clamp(cMask, 0, 1);
    }

    raw[i] = h;
  }

  // Normalize raw to [0, 1] and calibrate sea threshold via quantile to match seaCoverage
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < N; i++) {
    if (raw[i] < minH) minH = raw[i];
    if (raw[i] > maxH) maxH = raw[i];
  }
  const span = Math.max(1e-6, maxH - minH);
  for (let i = 0; i < N; i++) {
    raw[i] = (raw[i] - minH) / span;
  }

  // Quick histogram quantile for seaThreshold (O(N), deterministic)
  const bins = 512;
  const hist = new Uint32Array(bins);
  for (let i = 0; i < N; i++) {
    hist[Math.min(bins - 1, Math.floor(raw[i] * bins))]++;
  }
  const targetWater = Math.floor(N * clamp(params.seaCoverage, 0.08, 0.88));
  let acc = 0;
  let seaBin = Math.floor(bins * 0.5);
  for (let b = 0; b < bins; b++) {
    acc += hist[b];
    if (acc >= targetWater) {
      seaBin = b;
      break;
    }
  }
  const seaThreshold = heightmap && params.preset === 'future_earth' ? 0.38 : (seaBin + 0.5) / bins;

  const baseElevation = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    baseElevation[i] = Math.round(hypsometricMeters(raw[i], seaThreshold, params.preset) * 10) / 10;
  }

  return {
    baseElevation,
    elevation: new Float32Array(N),
    tectonicPlate,
    tectonicStress,
    craterMask,
    slope: new Float32Array(N),
    isWater: new Uint8Array(N),
    isFlooded: new Uint8Array(N),
    isSeawallProtected: new Uint8Array(N),
    coastDistance: new Int16Array(N),
    downhill: new Int32Array(N).fill(-1),
    riverFlux: new Float32Array(N),
    rivers: [],
  };
}

export function computeHydrology(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  seaLevelOffsetM: number,
  preset: PresetId,
  planetRadiusKm: number,
  rng: SeededRNG,
  protectedCells?: Uint8Array | null,
  previousLandmasses?: LandmassRecord[]
): void {
  const N = mesh.cellCount;
  const { baseElevation, elevation, isWater, isFlooded, isSeawallProtected, slope, downhill, riverFlux, coastDistance } = geo;

  isWater.fill(0);
  isFlooded.fill(0);
  isSeawallProtected.fill(0);

  for (let i = 0; i < N; i++) {
    elevation[i] = baseElevation[i] - seaLevelOffsetM;
    if (protectedCells && protectedCells[i]) {
      isSeawallProtected[i] = 1;
    }
  }

  // Flood-fill ocean from border water cells (and any major below-sea-level basins)
  const queue = new Int32Array(N);
  let qHead = 0;
  let qTail = 0;

  for (let i = 0; i < N; i++) {
    if (mesh.isBorder[i] && elevation[i] < 0 && !isSeawallProtected[i]) {
      isWater[i] = 1;
      queue[qTail++] = i;
    }
  }

  // Fallback for enclosed-sea worlds (e.g. exoplanet with no border ocean)
  if (qTail < 20) {
    let deepest = -1;
    let deepestVal = 0;
    for (let i = 0; i < N; i++) {
      if (elevation[i] < deepestVal && !isSeawallProtected[i]) {
        deepestVal = elevation[i];
        deepest = i;
      }
    }
    if (deepest !== -1 && isWater[deepest] === 0) {
      isWater[deepest] = 1;
      queue[qTail++] = deepest;
    }
  }

  while (qHead < qTail) {
    const c = queue[qHead++];
    const nbrs = mesh.neighbors[c];
    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k];
      if (isWater[nb] === 0 && elevation[nb] < 0 && !isSeawallProtected[nb]) {
        isWater[nb] = 1;
        queue[qTail++] = nb;
      }
    }
  }

  // Remaining submerged cells become inland lakes / reservoirs (or ocean if huge basin)
  const visitedLake = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (isWater[i] === 0 && elevation[i] < 0 && !isSeawallProtected[i] && !visitedLake[i]) {
      let lHead = 0;
      let lTail = 0;
      queue[lTail++] = i;
      visitedLake[i] = 1;
      while (lHead < lTail) {
        const c = queue[lHead++];
        const nbrs = mesh.neighbors[c];
        for (let k = 0; k < nbrs.length; k++) {
          const nb = nbrs[k];
          if (!visitedLake[nb] && isWater[nb] === 0 && elevation[nb] < 0 && !isSeawallProtected[nb]) {
            visitedLake[nb] = 1;
            queue[lTail++] = nb;
          }
        }
      }
      const kind = lTail > N * 0.045 ? 1 : 2;
      for (let t = 0; t < lTail; t++) {
        isWater[queue[t]] = kind;
      }
    }
  }

  // Mark flooded lowlands
  for (let i = 0; i < N; i++) {
    if (isWater[i] === 1 && baseElevation[i] >= 0) {
      isFlooded[i] = 1;
    }
  }

  // Coastal flags & BFS coast distance
  mesh.isCoastal.fill(0);
  coastDistance.fill(0);
  const distVisited = new Uint8Array(N);
  qHead = 0;
  qTail = 0;

  for (let i = 0; i < N; i++) {
    const w = isWater[i] === 1;
    const nbrs = mesh.neighbors[i];
    let bordersOpp = false;
    for (let k = 0; k < nbrs.length; k++) {
      if ((isWater[nbrs[k]] === 1) !== w) {
        bordersOpp = true;
        break;
      }
    }
    if (bordersOpp) {
      mesh.isCoastal[i] = w ? 2 : 1;
      coastDistance[i] = w ? -1 : 1;
      distVisited[i] = 1;
      queue[qTail++] = i;
    }
  }

  while (qHead < qTail) {
    const c = queue[qHead++];
    const cd = coastDistance[c];
    const nbrs = mesh.neighbors[c];
    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k];
      if (!distVisited[nb]) {
        distVisited[nb] = 1;
        coastDistance[nb] = isWater[nb] === 1 ? Math.min(-1, cd - 1) : Math.max(1, cd + 1);
        queue[qTail++] = nb;
      }
    }
  }

  // Slope & steepest downhill neighbor
  for (let i = 0; i < N; i++) {
    const e = elevation[i];
    const nbrs = mesh.neighbors[i];
    let maxGrad = 0;
    let lowest = e;
    let lowestNb = -1;
    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k];
      const ne = elevation[nb];
      const diff = Math.abs(e - ne);
      const grad = diff / 2200;
      if (grad > maxGrad) maxGrad = grad;
      if (ne < lowest) {
        lowest = ne;
        lowestNb = nb;
      }
    }
    slope[i] = clamp(maxGrad, 0, 1);
    downhill[i] = isWater[i] === 0 ? lowestNb : -1;
  }

  // River flux accumulation (skip on ecumenopolis except tiny coolant channels)
  riverFlux.fill(0);
  const rivers: RiverRecord[] = [];
  if (preset !== 'ecumenopolis') {
    const landCells: number[] = [];
    for (let i = 0; i < N; i++) {
      if (isWater[i] === 0) landCells.push(i);
    }
    landCells.sort((a, b) => elevation[b] - elevation[a]);

    // Resolve shallow local pits by routing sinks toward the neighbor closest to the coast
    for (let i = 0; i < N; i++) {
      if (isWater[i] === 0 && downhill[i] === -1) {
        const nbrs = mesh.neighbors[i];
        let bestNb = -1;
        let bestScore = Infinity;
        for (let k = 0; k < nbrs.length; k++) {
          const nb = nbrs[k];
          if (downhill[nb] === i) continue; // avoid 2-cycle
          const score = coastDistance[nb] * 120 + elevation[nb];
          if (score < bestScore) {
            bestScore = score;
            bestNb = nb;
          }
        }
        if (bestNb !== -1) downhill[i] = bestNb;
      }
    }

    // Re-accumulate flux cleanly after pit routing
    for (let i = 0; i < landCells.length; i++) {
      const c = landCells[i];
      const absLat = Math.abs(mesh.lat[c]);
      const latRain = absLat < 18 ? 1.35 : absLat > 25 && absLat < 38 ? 0.55 : absLat > 65 ? 0.45 : 0.95;
      const coastFactor = clamp(1.15 - coastDistance[c] * 0.035, 0.28, 1.15);
      const presetScale = preset === 'exoplanet' ? 0.62 : preset === 'alien_biosphere' ? 0.78 : 1.0;
      riverFlux[c] = latRain * coastFactor * presetScale;
    }
    for (let i = 0; i < landCells.length; i++) {
      const c = landCells[i];
      const dn = downhill[c];
      if (dn !== -1 && dn !== c) {
        riverFlux[dn] += riverFlux[c];
      }
    }

    // Extract major rivers from high-flux headwaters down to coast/lake
    const fluxThreshold = Math.max(9, N * (preset === 'exoplanet' ? 0.0012 : 0.00095));
    const traced = new Uint8Array(N);
    let rid = 0;

    for (let i = 0; i < landCells.length; i++) {
      const start = landCells[i];
      if (riverFlux[start] < fluxThreshold || traced[start]) continue;
      // Only start if no upstream neighbor already exceeds threshold
      let hasUpstream = false;
      const nbrs = mesh.neighbors[start];
      for (let k = 0; k < nbrs.length; k++) {
        const nb = nbrs[k];
        if (downhill[nb] === start && riverFlux[nb] >= fluxThreshold) {
          hasUpstream = true;
          break;
        }
      }
      if (hasUpstream) continue;

      const path: number[] = [start];
      let cur = start;
      let maxFlux = riverFlux[start];
      let lengthKm = 0;
      let guard = 0;
      while (guard++ < 300) {
        traced[cur] = 1;
        const dn = downhill[cur];
        if (dn === -1) break;
        const dx = mesh.centroids[dn * 2] - mesh.centroids[cur * 2];
        const dy = mesh.centroids[dn * 2 + 1] - mesh.centroids[cur * 2 + 1];
        lengthKm += worldUnitsToKm(dx, dy, mesh.width, mesh.lat[cur], planetRadiusKm);
        path.push(dn);
        if (riverFlux[dn] > maxFlux) maxFlux = riverFlux[dn];
        if (isWater[dn] !== 0 || traced[dn]) break;
        cur = dn;
      }

      if (path.length >= 4) {
        rivers.push({
          id: rid++,
          cellPath: path,
          maxFlux,
          lengthKm: Math.round(lengthKm),
          mouthCell: path[path.length - 1],
        });
      }
    }

    // ---------- Lake outlets (Stage 2 hydrology polish) ----------
    // Spillways restart from the lowest rim of each lake body so a river visually
    // leaves the lake shore rather than cutting straight through the basin.
    const lakeVisited = new Uint8Array(N);
    for (let seed = 0; seed < N; seed++) {
      if (isWater[seed] !== 2 || lakeVisited[seed]) continue;
      const body: number[] = [seed];
      const bodySet = new Set<number>([seed]);
      lakeVisited[seed] = 1;
      let bHead = 0;
      while (bHead < body.length) {
        const c = body[bHead++];
        for (const nb of mesh.neighbors[c]) {
          if (!lakeVisited[nb] && isWater[nb] === 2) {
            lakeVisited[nb] = 1;
            bodySet.add(nb);
            body.push(nb);
          }
        }
      }

      let inflow = 0;
      const rimCandidates: number[] = [];
      for (const lakeCell of body) {
        for (const nb of mesh.neighbors[lakeCell]) {
          if (isWater[nb] !== 0) continue;
          rimCandidates.push(nb);
          if (downhill[nb] === lakeCell) inflow += riverFlux[nb];
        }
      }
      rimCandidates.sort((a, b) => elevation[a] - elevation[b]);

      for (const start of rimCandidates) {
        if (traced[start]) continue;
        // Pick the first genuinely descending dry neighbour, never back into this lake.
        let cur = start;
        let next = -1;
        let nextElev = elevation[start];
        for (const nb of mesh.neighbors[start]) {
          if (bodySet.has(nb) || isWater[nb] !== 0) continue;
          if (elevation[nb] < nextElev) {
            nextElev = elevation[nb];
            next = nb;
          }
        }
        if (next === -1) continue;

        const path: number[] = [start];
        const seen = new Set<number>([start]);
        path.push(next);
        cur = next;
        let lengthKm = 0;
        let maxFlux = Math.max(inflow * 0.65, riverFlux[start]);
        let mouth = -1;
        let guard = 0;
        while (guard++ < 260) {
          seen.add(cur);
          traced[cur] = 1;
          if (riverFlux[cur] > maxFlux) maxFlux = riverFlux[cur];
          const dn = downhill[cur];
          if (dn === -1) break;
          const dx = mesh.centroids[dn * 2] - mesh.centroids[cur * 2];
          const dy = mesh.centroids[dn * 2 + 1] - mesh.centroids[cur * 2 + 1];
          lengthKm += worldUnitsToKm(dx, dy, mesh.width, mesh.lat[cur], planetRadiusKm);
          if (isWater[dn] === 1) {
            path.push(dn);
            mouth = dn;
            break;
          }
          if (isWater[dn] === 2 || seen.has(dn)) break;
          path.push(dn);
          cur = dn;
        }

        if (path.length >= 2) {
          rivers.push({
            id: rid++,
            cellPath: path,
            maxFlux,
            lengthKm: Math.round(lengthKm),
            mouthCell: mouth !== -1 ? mouth : path[path.length - 1],
          });
        }
        break; // one spillway per lake basin
      }
    }
  }
  geo.rivers = rivers;

  // Connected landmasses (continents, islands, oceans, seas, lakes)
  mesh.landmassId.fill(-1);
  const landmasses: LandmassRecord[] = [];
  const usedNames = new Set<string>();
  const nameRng = rng.fork('landmass-names');
  let lmId = 0;

  for (let i = 0; i < N; i++) {
    if (mesh.landmassId[i] !== -1) continue;
    const wType = isWater[i]; // 0 land, 1 ocean, 2 lake
    qHead = 0;
    qTail = 0;
    queue[qTail++] = i;
    mesh.landmassId[i] = lmId;

    let sumX = 0;
    let sumY = 0;
    let area = 0;
    while (qHead < qTail) {
      const c = queue[qHead++];
      sumX += mesh.centroids[c * 2];
      sumY += mesh.centroids[c * 2 + 1];
      area += mesh.cellAreaKm2[c];
      const nbrs = mesh.neighbors[c];
      for (let k = 0; k < nbrs.length; k++) {
        const nb = nbrs[k];
        if (mesh.landmassId[nb] === -1 && isWater[nb] === wType) {
          mesh.landmassId[nb] = lmId;
          queue[qTail++] = nb;
        }
      }
    }

    const count = qTail;
    const cx = sumX / count;
    const cy = sumY / count;

    let kind: LandmassKind;
    let isMajor = false;
    if (wType === 0) {
      if (count >= N * 0.032) {
        kind = 'continent';
        isMajor = true;
      } else {
        kind = 'island';
        isMajor = count >= N * 0.008;
      }
    } else if (wType === 1) {
      if (count >= N * 0.08) {
        kind = 'ocean';
        isMajor = true;
      } else {
        kind = 'sea';
        isMajor = count >= N * 0.015;
      }
    } else {
      kind = 'lake';
      isMajor = count >= N * 0.004;
    }

    // Try matching previous landmass name by proximity for smooth live sea-level updates
    let name = '';
    if (previousLandmasses && isMajor) {
      let bestD = 90;
      for (const prev of previousLandmasses) {
        if (prev.kind === kind || (prev.kind === 'continent' && kind === 'island')) {
          const d = Math.hypot(prev.centroidX - cx, prev.centroidY - cy);
          if (d < bestD && !usedNames.has(prev.name)) {
            bestD = d;
            name = prev.name;
          }
        }
      }
    }
    if (!name) {
      name = isMajor ? generateLandmassName(nameRng, preset, kind, usedNames) : `${kind.toUpperCase()}-${lmId}`;
    } else {
      usedNames.add(name);
    }

    landmasses.push({
      id: lmId,
      name,
      kind,
      cellCount: count,
      areaKm2: Math.round(area),
      centroidX: cx,
      centroidY: cy,
      isMajor,
    });
    lmId++;
  }

  mesh.landmasses = landmasses;
}
