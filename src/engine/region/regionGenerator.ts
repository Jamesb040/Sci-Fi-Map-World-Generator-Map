import { SETTLEMENT_TIER_META } from "../catalogs";
import { clamp } from "../math/noise";
import { SeededRNG } from "../math/rng";
import { generateSettlementName } from "../naming";
import {
  computeWorldStats,
  rebuildTerritories,
  syncSettlementFloodFlags,
} from "../pipeline";
import { computeEnvironment, generateTerraformSeeds } from "../sim/environment";
import {
  buildSeawallSegments,
  computeProtectedCellMask,
  computeUrban,
  ECONOMIES,
} from "../sim/factionsAndSettlements";
import { computeHydrology } from "../sim/geophysics";
import { buildVoronoiMesh, SpatialIndex } from "../sim/mesh";
import { computeResources } from "../sim/resources";
import {
  cityById,
  type SettlementTier,
  type WorldSettlements,
  type WorldState,
} from "../types";
import { describeBounds, inside, local, point, type Box } from "./projection";
import { inheritTerrain, preserveHarbors } from "./terrain";
import { inheritTransit } from "./transit";

// Name a cropped sector after the landmass under its centre, so two frames over
// the same continent are distinguishable in the breadcrumb and in exports.
function describeCrop(parent: WorldState, x: number, y: number) {
  const m = parent.mesh,
    c = new SpatialIndex(m).findCell(
      clamp(x, 0, m.width),
      clamp(y, 0, m.height),
    );
  const lm = m.landmasses[m.landmassId[c]];
  return `${lm?.isMajor ? lm.name : "Open Ocean"} · Detail Frame`;
}

function populate(w: WorldState, rng: SeededRNG) {
  const {
    mesh,
    geophysics: g,
    resources: r,
    settlements: s,
    environment: env,
  } = w;
  const names = new Set(s.list.map((t) => t.name));
  const candidates: { cellId: number; tier: SettlementTier; score: number }[] =
    [];
  const junctions = new Set(
    g.rivers.filter((rv) => !g.isWater[rv.mouthCell]).map((rv) => rv.mouthCell),
  );
  for (let c = 0; c < mesh.cellCount; c++) {
    if (g.isWater[c] || mesh.isBorder[c] || s.cellSettlement[c] >= 0) continue;
    const minerals = Math.max(r.geothermal[c], r.rareEarths[c], r.helium3[c]);
    const port = mesh.isCoastal[c] === 1;
    const tier = port
      ? "Local Port"
      : junctions.has(c) || g.riverFlux[c] > 20
        ? "Regional Town"
        : minerals > 0.58
          ? "Industrial Depot"
          : g.elevation[c] > 1200
            ? "Sensor Array"
            : "Outpost";
    const score =
      env.habitability[c] +
      minerals * 0.45 +
      (port ? 0.42 : junctions.has(c) ? 0.8 : 0) +
      rng.next() * 0.65;
    candidates.push({ cellId: c, tier, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  const spacing = Math.sqrt((mesh.width * mesh.height) / mesh.cellCount) * 8;
  let count = 0;
  const totals = new Map<string, number>();
  for (const { cellId, tier } of candidates) {
    if ((totals.get(tier) ?? 0) >= 9) continue;
    const [x, y] = point(mesh, cellId);
    if (
      s.list.some(
        (node) =>
          Math.hypot(
            mesh.centroids[node.cellId * 2] - x,
            mesh.centroids[node.cellId * 2 + 1] - y,
          ) < spacing,
      )
    )
      continue;
    const id = w.meta.regionBounds!.parentSettlementCount + count;
    const [lo, hi] = SETTLEMENT_TIER_META[tier].popRange;
    s.list.push({
      id,
      cellId,
      tier,
      name: generateSettlementName(rng, w.meta.preset, tier, names),
      factionId: w.factions.cellFaction[cellId],
      population: rng.int(lo, hi),
      techLevel: rng.int(4, 8),
      foundedYear: w.meta.year - rng.int(3, 90),
      primaryEconomy: rng.pick(ECONOMIES[tier]),
      secondaryEconomies: [],
      lore: "",
      customTags: [],
      tags: [],
      isRegionalDetail: true,
      isManual: false,
      isFlooded: false,
      seawallProtected: false,
      megaregionId: null,
      isCapital: false,
      connectedRouteIds: [],
    });
    s.cellSettlement[cellId] = id;
    totals.set(tier, (totals.get(tier) ?? 0) + 1);
    if (++count === 32) break;
  }
}

/** Refine a crop in parent units. No planetary terrain or civilization generator
 * runs here, and no mutable child record aliases its source document. */
export function generateRegion(
  parent: WorldState,
  box: Box,
  landmassName: string | null = null,
  targetCells = 14000,
): WorldState {
  const t0 = performance.now();
  const bounds = describeBounds(parent, box, landmassName);
  const meta = structuredClone(parent.meta);
  meta.scope = "region";
  meta.regionBounds = bounds;
  meta.name =
    landmassName ??
    describeCrop(
      parent,
      (bounds.minX + bounds.maxX) / 2,
      (bounds.minY + bounds.maxY) / 2,
    );
  const { planetRadiusKm: radius, seaLevelOffsetM: sea, preset, params } = meta;
  const root = new SeededRNG(`${preset}::${meta.seed}`);
  const rng = root.fork(
    `region:${bounds.minX},${bounds.minY},${bounds.maxX},${bounds.maxY}`,
  );
  const inherited = parent.settlements.list.filter((s) =>
    inside(bounds, point(parent.mesh, s.cellId)),
  );
  const mesh = buildVoronoiMesh(
    Math.max(10000, Math.min(14000, targetCells)),
    radius,
    rng.fork("sites"),
    {
      bounds,
      pins: inherited.map((s) => point(parent.mesh, s.cellId)),
    },
  );
  const N = mesh.cellCount;
  params.cellCount = N;
  const index = new SpatialIndex(mesh);
  const { g, owner, cellFaction } = inheritTerrain(
    parent,
    mesh,
    bounds,
    index,
    rng.fork("detail"),
  );
  const settlements: WorldSettlements = {
    list: [],
    cellSettlement: new Int32Array(N).fill(-1),
    cellUrbanDensity: new Float32Array(N),
    megaregions: [],
  };
  const pins = new Map<number, number>();
  for (const city of inherited) {
    const cellId = index.findCell(
      ...local(mesh, bounds, point(parent.mesh, city.cellId)),
    );
    pins.set(city.cellId, cellId);
    g.baseElevation[cellId] = parent.geophysics.baseElevation[city.cellId];
    cellFaction[cellId] = city.factionId;
    settlements.list.push({
      ...structuredClone(city),
      cellId,
      connectedRouteIds: [],
      megaregionId: null,
    });
    settlements.cellSettlement[cellId] = city.id;
  }
  preserveHarbors(parent, mesh, g, pins);
  const { mask, ownerSettlement } = computeProtectedCellMask(
    mesh,
    g,
    settlements,
    sea,
  );
  computeHydrology(mesh, g, sea, preset, radius, rng.fork("hydro"), mask);
  // Name each component from its largest overlapping parent, not its new id.
  const overlap = mesh.landmasses.map(() => new Map<number, number>());
  for (let c = 0; c < N; c++) {
    const source = owner[c],
      old = parent.mesh.landmassId[source];
    if (!!g.isWater[c] !== !!parent.geophysics.isWater[source]) continue;
    const counts = overlap[mesh.landmassId[c]];
    counts.set(old, (counts.get(old) ?? 0) + 1);
  }
  const assigned = new Set<number>();
  const seen = new Set<string>();
  for (const m of [...mesh.landmasses].sort(
    (a, b) => b.cellCount - a.cellCount,
  )) {
    const match = [...overlap[m.id]].sort((a, b) => b[1] - a[1])[0];
    if (!match || assigned.has(match[0])) continue;
    const { name, lore, isManual } = parent.mesh.landmasses[match[0]];
    Object.assign(m, { name, lore, isManual });
    assigned.add(match[0]);
    seen.add(name);
  }
  // A split continent's fragments share one inherited label. Only repeats get
  // a numeric suffix; the largest fragment keeps the plain name.
  const used = new Set<string>();
  for (const m of [...mesh.landmasses].sort(
    (a, b) => b.cellCount - a.cellCount,
  )) {
    if (!used.has(m.name)) {
      used.add(m.name);
      continue;
    }
    let n = 2,
      next = `${m.name} ${n}`;
    while (used.has(next)) {
      n++;
      next = `${m.name} ${n}`;
    }
    m.name = next;
    used.add(next);
  }
  const env = computeEnvironment(
    mesh,
    g,
    params,
    sea,
    meta.substellarLon,
    root.fork("env"),
    generateTerraformSeeds(params, root.fork("terraform")),
  );
  const resources = computeResources(
    mesh,
    g,
    env,
    params,
    meta.substellarLon,
    root.fork("res"),
  );
  const seawalls = buildSeawallSegments(mesh, g, ownerSettlement, radius);
  const list = parent.factions.list.map((f) => {
    const cap = cityById(settlements, f.capitalSettlementId);
    return {
      ...f,
      relations: { ...f.relations },
      territoryCells: [],
      capitalSettlementId: cap?.id ?? -1,
      capitalCellId: cap?.cellId ?? -1,
    };
  });
  const w: WorldState = {
    schemaVersion: parent.schemaVersion,
    meta,
    mesh,
    geophysics: g,
    environment: env,
    resources,
    settlements,
    factions: { cellFaction, list },
    networks: {
      transitTechs: structuredClone(parent.networks.transitTechs),
      routes: [],
      seawalls,
      boundaryExits: [],
    },
  };
  populate(w, rng.fork("towns"));
  Object.assign(
    settlements,
    computeUrban(mesh, g, params, radius, settlements.list),
  );
  syncSettlementFloodFlags(settlements, mesh, g, env, resources, seawalls);
  for (const s of inherited) cityById(settlements, s.id)!.tags = [...s.tags];
  rebuildTerritories(w);
  inheritTransit(parent, w);
  mesh.regional!.cellCount = mesh.cellCount;
  mesh.regional!.areaKm2 = Math.round(
    mesh.cellAreaKm2.reduce((n, v) => n + v, 0),
  );
  meta.stats = computeWorldStats(w);
  meta.generationTimeMs = Math.round(performance.now() - t0);
  return w;
}
