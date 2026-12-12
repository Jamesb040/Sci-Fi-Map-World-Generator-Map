import { refreshExits } from "../region/transit";
import { cityById } from '../types';
import { SETTLEMENT_TIER_META } from '../catalogs';
import { SeededRNG } from '../math/rng';
import { generateSettlementName } from '../naming';
import { applySeaLevelUpdate, rebuildPopulation, rebuildTerritories, updateTransit } from '../pipeline';
import { buildSettlementTags, computeUrban, ECONOMIES } from '../sim/factionsAndSettlements';
import { indexRoutes, refreshPaths, routePair } from '../sim/networks';
import type {
  FactionRecord,
  SettlementRecord,
  SettlementTier,
  TransitRoute,
  TransitTech,
  WorldState,
} from '../types';
import type { Command } from './editorStore';

type FactionFields = Pick<
  FactionRecord,
  'name' | 'color' | 'archetype' | 'stance' | 'shortCode' | 'doctrine' | 'lore'
>;
type CityFields = Pick<
  SettlementRecord,
  'name' | 'population' | 'techLevel' | 'tier' | 'primaryEconomy' | 'customTags' | 'lore'
>;

export function editMeta(w: WorldState, name: string, year: number): Command {
  const before = { name: w.meta.name, year: w.meta.year };
  return (world, forward) => {
    Object.assign(world.meta, forward ? { name, year } : before);
  };
}

export function editLandmass(w: WorldState, id: number, name: string, lore: string): Command {
  const old = { ...w.mesh.landmasses[id] };
  return (world, forward) => {
    world.mesh.landmasses[id] = forward ? { ...old, name, lore, isManual: true } : { ...old };
  };
}

function tags(w: WorldState, s: SettlementRecord) {
  s.tags = buildSettlementTags(s, w.mesh, w.geophysics, w.environment, w.resources);
}

// Capital references must never point at a different city after packing ids.
export function syncCapitals(w: WorldState) {
  for (const f of w.factions.list) {
    const s = cityById(w.settlements, f.capitalSettlementId)!;
    if (!s || s.factionId !== f.id) f.capitalCellId = f.capitalSettlementId = -1;
    else f.capitalCellId = s.cellId;
  }
  for (const s of w.settlements.list) {
    const capital = w.factions.list[s.factionId]?.capitalSettlementId === s.id;
    if (capital !== s.isCapital) {
      s.isCapital = capital;
      tags(w, s);
    }
  }
}

export function saveFaction(w: WorldState, id: number, fields: FactionFields): Command {
  const existing = w.factions.list[id];
  const before = existing && { ...existing, territoryCells: [] };
  const next: FactionRecord = {
    id,
    techLevel: 6,
    stability: 75,
    capitalSettlementId: -1,
    capitalCellId: -1,
    areaKm2: 0,
    population: 0,
    gdpIndex: 0,
    relations: {},
    territoryCells: [],
    centroidX: 0,
    centroidY: 0,
    ...fields,
    isManual: true,
  };
  return (world, forward) => {
    const { list } = world.factions;
    if (before) {
      const current = list[id];
      const { name, color, archetype, stance, shortCode, doctrine, lore, isManual } = forward ? next : before;
      Object.assign(current, { name, color, archetype, stance, shortCode, doctrine, lore, isManual });
    } else if (forward) {
      list.push({ ...next, relations: {} });
      for (const f of list.slice(0, -1)) f.relations[id] = list[id].relations[f.id] = 'Neutral';
    } else {
      list.pop();
      for (const f of list) delete f.relations[id];
    }
    world.meta.stats.factionCount = list.length;
    if (before?.color !== next.color) world.factions = { ...world.factions };
  };
}

export function deleteFaction(w: WorldState, id: number): Command {
  const deleted = { ...w.factions.list[id] };
  const cells = Int32Array.from(deleted.territoryCells);
  const owners = w.settlements.list.map((s) => s.factionId);
  const relations = w.factions.list.map((f) => ({ ...f.relations }));
  const pack = (n: number) => (n === id ? -1 : n > id ? n - 1 : n);
  return (world, forward) => {
    const { list, cellFaction } = world.factions;
    if (forward) list.splice(id, 1);
    else list.splice(id, 0, { ...deleted });
    for (let c = 0; c < cellFaction.length; c++) {
      const f = cellFaction[c];
      cellFaction[c] = forward ? pack(f) : f >= id ? f + 1 : f;
    }
    if (!forward) for (const c of cells) cellFaction[c] = id;
    list.forEach((f, i) => {
      f.id = i;
      const rel = relations[forward && i >= id ? i + 1 : i];
      f.relations = {};
      for (const [key, value] of Object.entries(rel)) {
        if (!forward || +key !== id) f.relations[forward ? pack(+key) : +key] = value;
      }
    });
    for (const s of world.settlements.list) s.factionId = forward ? pack(owners[s.id]) : owners[s.id];
    syncCapitals(world);
    rebuildTerritories(world);
    world.meta.stats.factionCount = list.length;
    world.factions = { ...world.factions };
  };
}

// Routes are immutable records. Snapshot references, not paths, for commands
// that can change connectivity or dense endpoint indices.
function connections(w: WorldState) {
  const routes = w.networks.routes;
  const parked = { ...w.networks.parkedRoutes };
  return (world: WorldState) => {
    world.networks.parkedRoutes = { ...parked };
    indexRoutes(world, routes);
  };
}

export function transitMatrix(w: WorldState, techs: TransitTech[]): Command {
  const old = w.networks.transitTechs;
  const restore = connections(w);
  return (world, forward) => {
    if (forward) {
      const next = updateTransit(world, techs);
      world.networks = next.networks;
      world.settlements.list.forEach(
        (s, i) => (s.connectedRouteIds = next.settlements.list[i].connectedRouteIds)
      );
      world.meta.stats.routeCount = next.meta.stats.routeCount;
    } else {
      world.networks.transitTechs = old;
      restore(world);
    }
  };
}

export function drawRoute(w: WorldState, techId: string, from: number, to: number): Command {
  const tech = w.networks.transitTechs.find((t) => t.enabled && t.id === techId);
  const a = cityById(w.settlements, from)!,
    b = cityById(w.settlements, to)!;
  if (!tech || !a || !b || from === to)
    throw Error('Choose an active technology and two different settlements.');
  const geometry = routePair(w, tech, a, b);
  if (!geometry) throw Error('No traversable path for this technology. Try another pair or mode.');
  const id = w.networks.routes.length;
  const route: TransitRoute = {
    id,
    name: '',
    techId,
    isManual: true,
    fromSettlementId: from,
    toSettlementId: to,
    capacityIndex: 1,
    ...geometry,
  };
  return (world, forward) =>
    indexRoutes(world, forward ? [...world.networks.routes, route] : world.networks.routes.slice(0, id));
}

export function deleteRoute(w: WorldState, id: number): Command {
  const route = w.networks.routes[id];
  return (world, forward) => {
    const routes = world.networks.routes.slice();
    if (forward) routes.splice(id, 1);
    else routes.splice(id, 0, route);
    indexRoutes(world, routes);
  };
}

export function recomputeFromElevation(w: WorldState, offset = w.meta.seaLevelOffsetM) {
  applySeaLevelUpdate(w, offset);
}

/** Retain pre-split labels (including those lost to total inundation) and
 * prior paths so undo restores even a still-passable detour exactly. */
export function terrainChange(w: WorldState, change: Command): Command {
  const labels = w.mesh.landmasses.map(({ name, lore, isManual }) => ({ name, lore, isManual }));
  const restore = connections(w);
  return (world, forward) => {
    change(world, forward);
    recomputeFromElevation(world);
    if (!forward) {
      world.mesh.landmasses.forEach((m, i) => Object.assign(m, labels[i]));
      restore(world);
    }
  };
}

export function seaLevel(w: WorldState, offset: number): Command {
  const old = w.meta.seaLevelOffsetM;
  return terrainChange(w, (world, forward) => {
    world.meta.seaLevelOffsetM = forward ? offset : old;
  });
}

function validSite(w: WorldState, cellId: number, tier: SettlementTier, except = -1) {
  const occupant = w.settlements.cellSettlement[cellId];
  if (cellId < 0 || cellId >= w.mesh.cellCount || (occupant >= 0 && occupant !== except))
    throw Error('Choose an empty cell.');
  if (!!w.geophysics.isWater[cellId] !== (tier === 'Seastead'))
    throw Error(tier === 'Seastead' ? 'Seasteads need water.' : 'Choose dry land or place a Seastead.');
}

function cityChange(w: WorldState, id: number, next?: SettlementRecord): Command {
  const regional = w.meta.scope === 'region';
  const current = cityById(w.settlements,id);
  const position = current ? w.settlements.list.indexOf(current) : w.settlements.list.length;
  const exits = w.networks.boundaryExits;
  const before = current && { ...current };
  const moved = before?.cellId !== next?.cellId;
  const physical = moved || before?.tier !== next?.tier;
  const density = physical || before?.population !== next?.population;
  const capitals = w.factions.list.map((f) => f.capitalSettlementId);
  const restore = physical ? connections(w) : null;
  const wallOwners = !next ? w.networks.seawalls.map((sw) => sw.settlementId) : [];
  const affectsWalls =
    physical &&
    w.meta.seaLevelOffsetM > 0 &&
    [before, next].some(
      (s) =>
        s &&
        SETTLEMENT_TIER_META[s.tier].highValueCoastal &&
        w.geophysics.elevation[s.cellId] < 3 &&
        w.geophysics.baseElevation[s.cellId] >= 0
    );
  const labels = affectsWalls
    ? w.mesh.landmasses.map(({ name, lore, isManual }) => ({ name, lore, isManual }))
    : [];
  return (world, forward) => {
    const { settlements, factions, mesh, meta, networks, geophysics: geo } = world;
    const { list } = settlements;
    const value = forward ? next : before;
    list.splice(position, (forward ? before : next) ? 1 : 0, ...(value ? [{ ...value }] : []));
    if (moved) {
      settlements.cellSettlement.fill(-1);
      list.forEach((s, i) => {
        if (!regional) s.id = i;
        settlements.cellSettlement[s.cellId] = s.id;
      });
      for (const f of factions.list) {
        const cap = capitals[f.id];
        f.capitalSettlementId = forward && !next && cap >= id ? (cap === id ? -1 : regional ? cap : cap - 1) : cap;
      }
      syncCapitals(world);
    }
    if (regional && moved) networks.boundaryExits = forward && !next ? exits.filter(e=>e.fromSettlementId!==id) : exits;
    if (forward && !next) {
      const pack = (routes: TransitRoute[]) =>
        routes
          .filter((r) => r.fromSettlementId !== id && r.toSettlementId !== id)
          .map((r) => ({
            ...r,
            fromSettlementId: !regional && r.fromSettlementId > id ? r.fromSettlementId - 1 : r.fromSettlementId,
            toSettlementId: !regional && r.toSettlementId > id ? r.toSettlementId - 1 : r.toSettlementId,
          }));
      networks.routes = pack(networks.routes);
      for (const [key, routes] of Object.entries(networks.parkedRoutes ?? {}))
        networks.parkedRoutes![key] = pack(routes);
    }
    // Only a change to low-lying defenses can affect the water graph.
    if (affectsWalls) {
      recomputeFromElevation(world);
      if (!forward) mesh.landmasses.forEach((m, i) => Object.assign(m, labels[i]));
    } else if (density) {
      if (!next) {
        networks.seawalls.forEach((wall, i) => {
          const owner = wallOwners[i];
          wall.settlementId = forward && !regional && owner > id ? owner - 1 : owner;
        });
      }
      Object.assign(settlements, computeUrban(mesh, geo, meta.params, meta.planetRadiusKm, list));
      for (const s of list) {
        s.seawallProtected = !!geo.isSeawallProtected[s.cellId];
        s.isFlooded = s.tier !== 'Seastead' && !!geo.isWater[s.cellId];
        tags(world, s);
      }
    } else if (value) tags(world, list[position]);
    if (density) {
      // Footprints and inhabitants change, not territorial geometry.
      rebuildPopulation(world);
      meta.stats.totalPopulation = list.reduce((n, s) => n + s.population, 0);
      meta.stats.settlementCount = list.length;
      meta.stats.megaregionCount = settlements.megaregions.length;
    }
    if (!forward && restore) restore(world);
    else {
      if (moved && before && next) { refreshPaths(world, id); refreshExits(world,id); }
      if (moved || before?.name !== next?.name || before?.population !== next?.population)
        indexRoutes(world, networks.routes);
    }
  };
}

export function placeSettlement(w: WorldState, cellId: number, tier: SettlementTier): Command {
  validSite(w, cellId, tier);
  const rng = new SeededRNG(`${w.meta.seed}::${tier}::${cellId}`);
  const [low, high] = SETTLEMENT_TIER_META[tier].popRange;
  const id = w.meta.regionBounds ? Math.max(w.meta.regionBounds.parentSettlementCount,...w.settlements.list.map(s=>s.id+1)) : w.settlements.list.length;
  const factionId = w.factions.cellFaction[cellId];
  const economy =
    tier === 'Mining Outpost' && w.resources.geothermal[cellId] > 0.62
      ? 'Geothermal Power'
      : tier === 'Megacity' && w.mesh.isCoastal[cellId] === 1
        ? 'Maritime & Rail Trade'
        : rng.pick(ECONOMIES[tier]);
  const name = generateSettlementName(rng, w.meta.preset, tier, new Set(w.settlements.list.map((s) => s.name)));
  return cityChange(w, id, {
    id,
    cellId,
    name,
    tier,
    factionId,
    isRegionalDetail:false, isManual: true,
    lore: '',
    customTags: [],
    population: Math.round(low + (high - low) * w.environment.habitability[cellId]),
    primaryEconomy: economy,
    secondaryEconomies: [],
    foundedYear: w.meta.year,
    techLevel: w.factions.list[factionId]?.techLevel ?? 6,
    isCapital: false,
    isFlooded: false,
    seawallProtected: false,
    connectedRouteIds: [],
    tags: [],
    megaregionId: null,
  });
}

export function moveSettlement(w: WorldState, id: number, cellId: number): Command {
  const s = cityById(w.settlements, id)!;
  validSite(w, cellId, s.tier, id);
  return cityChange(w, id, { ...s, cellId, factionId: w.factions.cellFaction[cellId], isManual: true });
}
export function editSettlement(w: WorldState, id: number, fields: Partial<CityFields>): Command {
  const s = cityById(w.settlements, id)!;
  if (fields.tier && fields.tier !== s.tier) validSite(w, s.cellId, fields.tier, id);
  return cityChange(w, id, { ...s, ...fields, isManual: true });
}
export function deleteSettlement(w: WorldState, id: number) {
  return cityChange(w, id);
}
