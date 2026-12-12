import { refreshExits } from "./region/transit";
import { createTransitRegistry, PRESET_CATALOG } from './catalogs';
import { SeededRNG } from './math/rng';
import { generateWorldName } from './naming';
import { computeEnvironment, generateTerraformSeeds } from './sim/environment';
import {
  buildSeawallSegments,
  buildSettlementTags,
  computeProtectedCellMask,
  generateSettlementsAndFactions,
  computeUrban,
} from './sim/factionsAndSettlements';
import { computeHydrology, generateBaseGeophysics } from './sim/geophysics';
import { buildVoronoiMesh } from './sim/mesh';
import { generateTransitNetworks, indexRoutes, refreshPaths } from './sim/networks';
import {
  GenerationParams,
  HeightmapInput,
  SCHEMA_VERSION,
  WorldState,
  WorldStats,
} from './types';
import { computeResources } from './sim/resources';

export function computeWorldStats(world: WorldState): WorldStats {
  const N = world.mesh.cellCount;
  let land = 0;
  let ocean = 0;
  let lake = 0;
  let flooded = 0;
  let protectedCells = 0;
  let tempSum = 0;
  let habLand = 0;

  for (let i = 0; i < N; i++) {
    const w = world.geophysics.isWater[i];
    if (w === 0) {
      land++;
      if (world.environment.habitability[i] >= 0.45) habLand++;
    } else if (w === 1) {
      ocean++;
    } else {
      lake++;
    }
    if (world.geophysics.isFlooded[i]) flooded++;
    if (world.geophysics.isSeawallProtected[i]) protectedCells++;
    tempSum += world.environment.temperatureC[i];
  }

  let totalPop = 0;
  for (const s of world.settlements.list) totalPop += s.population;

  let seawallKm = 0;
  for (const sw of world.networks.seawalls) seawallKm += sw.lengthKm;

  // Regional constraints may be the only surviving record of a crop's true
  // planetary footprint, so replay them for both scopes.
  const regional=world.mesh.regional;
  const area=regional?.areaKm2??(regional?.cellCount?world.mesh.cellAreaKm2.reduce((n,v)=>n+v,0):0);
  return {
    landCells: land,
    oceanCells: ocean,
    lakeCells: lake,
    landFraction: land / Math.max(1, N),
    floodedCells: flooded,
    seawallProtectedCells: protectedCells,
    seawallLengthKm: Math.round(seawallKm),
    totalPopulation: totalPop,
    factionCount: world.factions.list.length,
    settlementCount: world.settlements.list.length,
    megaregionCount: world.settlements.megaregions.length,
    routeCount: world.networks.routes.length,
    riverCount: world.geophysics.rivers.length,
    avgTempC: Math.round((tempSum / Math.max(1, N)) * 10) / 10,
    habitableLandFraction: habLand / Math.max(1, land),
    ...(regional?.cellCount?{regionAreaKm2:Math.round(area)}:{}),
  };
}

/**
 * Full deterministic world generation pipeline.
 * Same `params` + optional `heightmap` always produces the identical `WorldState`.
 */
export function generateWorld(params: GenerationParams, heightmap?: HeightmapInput | null): WorldState {
  const t0 = performance.now();
  const presetMeta = PRESET_CATALOG[params.preset];
  const rootRng = new SeededRNG(`${params.preset}::${params.seed}`);

  const worldName = generateWorldName(rootRng.fork('world-name'), params.preset);
  const substellarLon = params.tidalLock ? 0 : 0;

  // 1. Voronoi/Delaunay Mesh
  const mesh = buildVoronoiMesh(params.cellCount, presetMeta.planetRadiusKm, rootRng.fork('mesh'));

  // 2. Base Geophysics (at datum 0m first so coastal settlements anchor on original coastlines)
  const geo = generateBaseGeophysics(mesh, params, rootRng.fork('geo'), heightmap);
  computeHydrology(mesh, geo, 0, params.preset, presetMeta.planetRadiusKm, rootRng.fork('hydro'));

  // 3. Environment at datum 0m for baseline settlement founding
  const terraformSeeds = generateTerraformSeeds(params, rootRng.fork('terraform'));
  const env = computeEnvironment(
    mesh,
    geo,
    params,
    0,
    substellarLon,
    rootRng.fork('env'),
    terraformSeeds
  );

  // 4. Resources & Orbital Launch Scores
  const resources = computeResources(mesh, geo, env, params, substellarLon, rootRng.fork('res'));

  // 5 & 6. Settlements, Factions (weighted Dijkstra), and Megaregion Sprawl
  const { settlements, factions } = generateSettlementsAndFactions(
    mesh,
    geo,
    env,
    resources,
    params,
    presetMeta.planetRadiusKm,
    presetMeta.defaultYear,
    rootRng.fork('civ')
  );

  // 7. Apply requested sea-level offset (e.g., Future Earth +12m) with Mega-Seawall protection
  let seawalls = [] as ReturnType<typeof buildSeawallSegments>;
  const targetSeaOffset = params.preset === 'future_earth' ? params.seaLevelOffsetM : 0;
  if (targetSeaOffset > 0.5) {
    const prevLandmasses = mesh.landmasses;
    const { mask, ownerSettlement } = computeProtectedCellMask(mesh, geo, settlements, targetSeaOffset);
    computeHydrology(
      mesh,
      geo,
      targetSeaOffset,
      params.preset,
      presetMeta.planetRadiusKm,
      rootRng.fork('hydro'),
      mask,
      prevLandmasses
    );
    computeEnvironment(
      mesh,
      geo,
      params,
      targetSeaOffset,
      substellarLon,
      rootRng.fork('env'),
      terraformSeeds,
      env
    );
    seawalls = buildSeawallSegments(mesh, geo, ownerSettlement, presetMeta.planetRadiusKm);
    Object.assign(settlements, computeUrban(mesh, geo, params, presetMeta.planetRadiusKm, settlements.list));
    syncSettlementFloodFlags(settlements, mesh, geo, env, resources, seawalls);
  }

  const transitTechs = createTransitRegistry(params.preset);
  const routes = generateTransitNetworks(
    mesh,
    geo,
    env,
    settlements,
    params,
    presetMeta.planetRadiusKm,
    transitTechs
  );

  const world: WorldState = {
    schemaVersion: SCHEMA_VERSION,
    meta: {
      scope:'planet', regionBounds:null, name: worldName,
      seed: params.seed,
      preset: params.preset,
      planetRadiusKm: presetMeta.planetRadiusKm,
      gravityG: presetMeta.gravityG,
      seaLevelOffsetM: targetSeaOffset,
      baseSeaLevelOffsetM: 0,
      year: presetMeta.defaultYear,
      tidalLock: params.preset === 'alien_biosphere' ? params.tidalLock : false,
      substellarLon,
      liquidType: presetMeta.liquidType,
      hasImportedHeightmap: Boolean(heightmap && params.preset === 'future_earth'),
      heightmapName: heightmap && params.preset === 'future_earth' ? heightmap.name : null,
      params: { ...params, seaLevelOffsetM: targetSeaOffset },
      generationTimeMs: 0,
      stats: {} as WorldStats,
    },
    mesh,
    geophysics: geo,
    environment: env,
    resources,
    factions,
    settlements,
    networks: {
      boundaryExits: [],
      transitTechs,
      parkedRoutes: {},
      routes,
      seawalls,
    },
  };

  if (targetSeaOffset > 0.5) {
    enforceInundationState(world);
  }
  world.meta.stats = computeWorldStats(world);
  world.meta.generationTimeMs = Math.round(performance.now() - t0);
  return world;
}

export function syncSettlementFloodFlags(
  settlements: WorldState['settlements'],
  mesh: WorldState['mesh'],
  geo: WorldState['geophysics'],
  env: WorldState['environment'],
  res: WorldState['resources'],
  seawalls: WorldState['networks']['seawalls']
): void {
  const walledSettlements = new Set<number>();
  for (const sw of seawalls) {
    if (sw.settlementId >= 0) walledSettlements.add(sw.settlementId);
  }

  const walledCells = new Set<number>();
  for (const sw of seawalls) walledCells.add(sw.protectedCellId);

  // Stage 2 threshold invariant: only genuinely threatened low ground may remain "protected".
  // Any cell at or above +3 m is dry high ground — never a seawall polder.
  for (let i = 0; i < mesh.cellCount; i++) {
    if (!geo.isSeawallProtected[i]) continue;
    if (geo.elevation[i] >= 3 || geo.isWater[i] !== 0) {
      geo.isSeawallProtected[i] = 0;
      continue;
    }
    let nearWall = walledCells.has(i);
    if (!nearWall) {
      for (const nb of mesh.neighbors[i]) {
        if (walledCells.has(nb) || geo.isWater[nb] === 1) {
          nearWall = true;
          break;
        }
      }
    }
    if (!nearWall) geo.isSeawallProtected[i] = 0;
  }

  for (const s of settlements.list) {
    s.seawallProtected =
      geo.isSeawallProtected[s.cellId] === 1 || (walledSettlements.has(s.id) && geo.elevation[s.cellId] < 3);
    s.isFlooded = s.tier !== 'Seastead' && geo.isWater[s.cellId] !== 0 && !s.seawallProtected;
    s.tags = buildSettlementTags(s, mesh, geo, env, res);
  }
}

/**
 * Stage 2 inundation clean-up. Any submerged cell immediately loses its urban footprint
 * and political claim (except an explicit Seastead), and all faction aggregates are rebuilt
 * so exported data cannot reference drowned or orphaned territory.
 */
function enforceInundationState(world: WorldState): void {
  const { geophysics: geo, settlements, factions, mesh } = world;
  const seasteadCells = new Set<number>();
  for (const s of settlements.list) {
    if (s.tier === 'Seastead') seasteadCells.add(s.cellId);
  }

  for (let i = 0; i < mesh.cellCount; i++) {
    if (geo.isWater[i] !== 0) {
      settlements.cellUrbanDensity[i] = 0;
      if (!seasteadCells.has(i)) {
        factions.cellFaction[i] = -1;
      }
    }
  }

  rebuildTerritories(world);
}

export function rebuildPopulation({ factions, settlements }: WorldState) {
  for (const f of factions.list) f.population = 0;
  for (const s of settlements.list) {
    if (s.factionId >= 0 && factions.list[s.factionId]) {
      factions.list[s.factionId].population += s.population;
    }
  }
  for (const f of factions.list) {
    f.gdpIndex = Math.round((f.population / 1e6) * f.techLevel * (f.stability / 80) * 10) / 10;
  }
}

export function rebuildTerritories(world: WorldState) {
  const { factions, mesh } = world;
  // Rebuild faction territory aggregates
  for (const f of factions.list) {
    f.territoryCells = [];
    f.areaKm2 = 0;
  }
  const sumX = new Float64Array(factions.list.length);
  const sumY = new Float64Array(factions.list.length);
  for (let i = 0; i < mesh.cellCount; i++) {
    const fid = factions.cellFaction[i];
    if (fid < 0) continue;
    const rec = factions.list[fid];
    if (!rec) continue;
    rec.territoryCells.push(i);
    rec.areaKm2 += mesh.cellAreaKm2[i];
    sumX[fid] += mesh.centroids[i * 2];
    sumY[fid] += mesh.centroids[i * 2 + 1];
  }
  rebuildPopulation(world);
  for (let f = 0; f < factions.list.length; f++) {
    const rec = factions.list[f];
    const count = rec.territoryCells.length;
    rec.centroidX = count ? sumX[f] / count : 0;
    rec.centroidY = count ? sumY[f] / count : 0;
    rec.areaKm2 = Math.round(rec.areaKm2);
  }
}

/**
 * Fast, deterministic incremental sea-level rise recomputation (+0m to +70m).
 * Reuses existing Voronoi mesh, baseElevation, factions, settlements, and the transit registry
 * while dynamically flooding lowlands, placing Mega-Seawalls, and shifting climate/wet-bulb zones.
 */
export function applySeaLevelUpdate(world: WorldState, newSeaLevelOffsetM: number): WorldState {
  const offset = Math.max(0, Math.min(70, Math.round(newSeaLevelOffsetM * 10) / 10));
  const rootRng = new SeededRNG(`${world.meta.preset}::${world.meta.seed}`);
  const prevLandmasses = world.mesh.landmasses;

  const { mask, ownerSettlement } = computeProtectedCellMask(
    world.mesh,
    world.geophysics,
    world.settlements,
    offset
  );

  computeHydrology(
    world.mesh,
    world.geophysics,
    offset,
    world.meta.preset,
    world.meta.planetRadiusKm,
    rootRng.fork('hydro'),
    mask,
    prevLandmasses
  );

  const terraformSeeds = generateTerraformSeeds(world.meta.params, rootRng.fork('terraform'));
  computeEnvironment(
    world.mesh,
    world.geophysics,
    world.meta.params,
    offset,
    world.meta.substellarLon,
    rootRng.fork('env'),
    terraformSeeds,
    world.environment
  );

  const seawalls = buildSeawallSegments(
    world.mesh,
    world.geophysics,
    ownerSettlement,
    world.meta.planetRadiusKm
  );
  world.networks.seawalls = seawalls;

  // Political claims survive inundation. Rebuild only dependent footprints.
  Object.assign(world.settlements, computeUrban(world.mesh, world.geophysics, world.meta.params,
    world.meta.planetRadiusKm, world.settlements.list));
  syncSettlementFloodFlags(
    world.settlements,
    world.mesh,
    world.geophysics,
    world.environment,
    world.resources,
    seawalls
  );
  world.meta.seaLevelOffsetM = offset;
  world.meta.params = { ...world.meta.params, seaLevelOffsetM: offset };
  // Water and extreme-hazard masks can invalidate previously passable corridors.
  refreshPaths(world);
  refreshExits(world);
  world.meta.stats = computeWorldStats(world);

  // Return shallow wrapper so React detects the updated state reference cleanly
  return { ...world, meta: { ...world.meta }, networks: { ...world.networks } };
}

/** Rebuild only route geometry, counts and settlement references. */
export function updateTransit(world: WorldState, transitTechs: WorldState['networks']['transitTechs']): WorldState {
  const settlements = { ...world.settlements, list: world.settlements.list.map(s => ({ ...s })) };
  // Park disabled networks, including intentional empty sets. Never regenerate
  // existing technologies just because an unrelated checkbox changed.
  const parkedRoutes = { ...world.networks.parkedRoutes };
  const active = new Set(transitTechs.filter(t => t.enabled).map(t => t.id));
  const routes = world.networks.routes.filter(r => active.has(r.techId));
  for (const tech of world.networks.transitTechs) {
    if (tech.enabled && !active.has(tech.id)) parkedRoutes[tech.id] = world.networks.routes.filter(r => r.techId === tech.id);
  }
  for (const t of transitTechs) {
    if (!t.enabled || world.networks.transitTechs.some(old => old.id === t.id && old.enabled)) continue;
    routes.push(...(parkedRoutes[t.id] ?? generateTransitNetworks(world.mesh, world.geophysics, world.environment,
      settlements, world.meta.params, world.meta.planetRadiusKm, [t])));
    delete parkedRoutes[t.id];
  }
  const next = { ...world, settlements, networks: { ...world.networks, transitTechs, parkedRoutes },
    meta: { ...world.meta, stats: { ...world.meta.stats } } };
  indexRoutes(next, routes);
  return next;
}
