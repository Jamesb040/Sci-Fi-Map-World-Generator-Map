import { BIOME_CATALOG, FACTION_PALETTE, SETTLEMENT_TIER_META } from '../catalogs';
import { worldUnitsToKm } from '../math/geometry';
import { clamp } from '../math/noise';
import { MinHeap } from '../math/priorityQueue';
import { SeededRNG } from '../math/rng';
import {
  generateFactionIdentity,
  generateMegaregionName,
  generateSettlementName,
} from '../naming';
import {
  DiplomaticRelation,
  FactionArchetype,
  FactionRecord,
  FactionStance,
  GenerationParams,
  MegaregionRecord,
  SeawallSegment,
  SettlementRecord,
  SettlementTier,
  WorldEnvironment,
  WorldFactions,
  WorldGeophysics,
  WorldMesh,
  WorldResources,
  WorldSettlements,
} from '../types';
import { findSharedEdge } from './mesh';

export const ECONOMIES: Record<SettlementTier, string[]> = {
  'Regional Town': ['Local trade'], 'Industrial Depot': ['Mineral processing'], 'Sensor Array': ['Telemetry'],
  'Local Port': ['Coastal freight'], 'Outpost': ['Field services'],
  'Orbital Elevator': ['Orbital Logistics', 'Heavy Lift & Tether Ops', 'Exo-Trade Clearing'],
  Megacity: ['Finance & Governance', 'Advanced Manufacturing', 'Civic Services & Biotech', 'Maritime & Rail Trade'],
  Arcology: ['Closed-Loop Bioengineering', 'High-Density Compute', 'Precision Fabrication', 'Climate Refuge Services'],
  Spaceport: ['Sub-Orbital Freight', 'Propellant Refining', 'Aerospace Assembly'],
  Seastead: ['Pelagic Aquaculture', 'Offshore Energy', 'Freeport Brokerage', 'Desalination & Logistics'],
  'Mining Outpost': ['Rare-Earth Extraction', 'Helium-3 Harvesting', 'Geothermal Power', 'Volatile Ice Mining'],
  'Research Station': ['Xenobiology', 'Atmospheric Telemetry', 'Deep-Crust Geophysics', 'Astrophysics & Relay'],
  'Terraforming Hub': ['Atmospheric Processing', 'Hydrological Seeding', 'Biosphere Engineering'],
};

function pickTopSpaced(
  mesh: WorldMesh,
  count: number,
  minDist: number,
  existing: SettlementRecord[],
  scoreFn: (i: number) => number,
  sameTierMinDist?: number,
  tier?: SettlementTier
): number[] {
  const N = mesh.cellCount;
  const scored: Array<{ id: number; s: number }> = [];
  for (let i = 0; i < N; i++) {
    if (mesh.isBorder[i]) continue;
    const s = scoreFn(i);
    if (s > 0.05) scored.push({ id: i, s });
  }
  scored.sort((a, b) => b.s - a.s);

  const chosen: number[] = [];
  const minD2 = minDist * minDist;
  const sameD2 = (sameTierMinDist ?? minDist * 1.45) ** 2;

  for (let k = 0; k < scored.length && chosen.length < count; k++) {
    const id = scored[k].id;
    const x = mesh.centroids[id * 2];
    const y = mesh.centroids[id * 2 + 1];
    let ok = true;

    for (let j = 0; j < existing.length; j++) {
      const ec = existing[j].cellId;
      const dx = mesh.centroids[ec * 2] - x;
      const dy = mesh.centroids[ec * 2 + 1] - y;
      const req = tier && existing[j].tier === tier ? sameD2 : minD2;
      if (dx * dx + dy * dy < req) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    for (let j = 0; j < chosen.length; j++) {
      const ec = chosen[j];
      const dx = mesh.centroids[ec * 2] - x;
      const dy = mesh.centroids[ec * 2 + 1] - y;
      if (dx * dx + dy * dy < sameD2) {
        ok = false;
        break;
      }
    }
    if (ok) chosen.push(id);
  }
  return chosen;
}

export function buildSettlementTags(
  s: SettlementRecord,
  mesh: WorldMesh,
  geo: WorldGeophysics,
  env: WorldEnvironment,
  res: WorldResources
): string[] {
  const c = s.cellId;
  const tags: string[] = [];
  if (s.isCapital) tags.push('capital');
  if (mesh.isCoastal[c] === 1 || (s.tier === 'Seastead' && geo.isWater[c] === 1)) tags.push('coastal');
  if (geo.isWater[c] === 1 && s.tier === 'Seastead') tags.push('pelagic');
  if (s.seawallProtected) tags.push('seawall_protected');
  if (geo.elevation[c] < 0 && s.seawallProtected) tags.push('below_sea_level');
  if (s.isFlooded) tags.push('flooded_outpost');
  if (s.tier === 'Orbital Elevator' || s.tier === 'Spaceport') tags.push('orbital_hub');
  if (Math.abs(mesh.lat[c]) <= 12) tags.push('equatorial');
  if (Math.abs(mesh.lat[c]) >= 66) tags.push('polar');
  if (geo.riverFlux[c] >= 24) tags.push('riverine');
  if (geo.elevation[c] >= 2400) tags.push('high_altitude');
  if (geo.craterMask[c] >= 0.4) tags.push('crater_site');
  if (s.megaregionId !== null) tags.push('sprawl_corridor');
  if (env.hazardIntensity[c] >= 0.45) tags.push('hazard_zone');
  if (env.breathability[c] < 0.45) tags.push('sealed_habitat');
  if (res.rareEarths[c] > 0.65 || res.helium3[c] > 0.55) tags.push('resource_rich');
  if (res.geothermal[c] > 0.62) tags.push('geothermal_node');
  if (res.orbitalLaunchScore[c] > 0.82) tags.push('prime_launch_site');
  return [...new Set([...tags, ...s.customTags])];
}

export function generateSettlementsAndFactions(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  env: WorldEnvironment,
  res: WorldResources,
  params: GenerationParams,
  planetRadiusKm: number,
  worldYear: number,
  rng: SeededRNG
): { settlements: WorldSettlements; factions: WorldFactions } {
  const N = mesh.cellCount;
  const density = params.settlementDensity;
  const usedNames = new Set<string>();
  const list: SettlementRecord[] = [];
  const cellSettlement = new Int32Array(N).fill(-1);

  const addSettlement = (cellId: number, tier: SettlementTier, econOverride?: string) => {
    const meta = SETTLEMENT_TIER_META[tier];
    const popScale =
      params.preset === 'ecumenopolis'
        ? 4.2
        : params.preset === 'future_earth'
        ? 1.15
        : params.preset === 'exoplanet'
        ? 0.48
        : 0.35;
    const basePop = rng.range(meta.popRange[0], meta.popRange[1]) * popScale;
    const habBoost = 0.65 + env.habitability[cellId] * 0.65;
    const population = Math.round((basePop * habBoost) / 100) * 100;

    const econPool = ECONOMIES[tier];
    const primaryEconomy = econOverride ?? rng.pick(econPool);
    const secondaryEconomies = econPool.filter((e) => e !== primaryEconomy).slice(0, 2);

    const techBase =
      params.preset === 'ecumenopolis' ? 8 : params.preset === 'exoplanet' ? 7 : params.preset === 'alien_biosphere' ? 7 : 6;
    const techLevel = clamp(Math.round(techBase + (meta.rank <= 3 ? 1 : 0) + rng.range(-1.4, 1.8)), 3, 10);

    const rec: SettlementRecord = {
      lore: '', isManual: false, customTags: [], isRegionalDetail:false,
      id: list.length,
      name: generateSettlementName(rng, params.preset, tier, usedNames),
      cellId,
      tier,
      factionId: -1,
      population,
      techLevel,
      foundedYear: worldYear - rng.int(18, params.preset === 'future_earth' ? 280 : 160),
      primaryEconomy,
      secondaryEconomies,
      tags: [],
      isCapital: false,
      seawallProtected: false,
      isFlooded: false,
      megaregionId: null,
      connectedRouteIds: [],
    };
    list.push(rec);
    cellSettlement[cellId] = rec.id;
  };

  // 1. Orbital Elevators (strictly equatorial, stable, high launch score)
  const elevCount = params.preset === 'ecumenopolis' ? 4 : params.preset === 'exoplanet' ? 3 : 3;
  const elevCells = pickTopSpaced(
    mesh,
    elevCount,
    120,
    list,
    (i) => {
      if (geo.isWater[i] !== 0) return 0;
      const absLat = Math.abs(mesh.lat[i]);
      if (absLat > 14) return 0;
      const eq = 1 - absLat / 14;
      return eq * 0.65 + res.orbitalLaunchScore[i] * 0.5 - geo.tectonicStress[i] * 0.55 - geo.slope[i] * 0.3;
    },
    360,
    'Orbital Elevator'
  );
  for (const c of elevCells) addSettlement(c, 'Orbital Elevator');

  // 2. Megacities (coastal/riverine, high habitability; on Future Earth strongly favor low-lying coasts so seawalls shine)
  const megaCount = Math.round((params.preset === 'ecumenopolis' ? 16 : params.preset === 'future_earth' ? 14 : 9) * density);
  const megaCells = pickTopSpaced(
    mesh,
    megaCount,
    68,
    list,
    (i) => {
      if (geo.isWater[i] !== 0) return 0;
      const hab = env.habitability[i];
      const coast = mesh.isCoastal[i] === 1 ? 0.42 : geo.coastDistance[i] <= 2 ? 0.22 : 0;
      const river = clamp(geo.riverFlux[i] / 80, 0, 0.36);
      const lowCoast =
        params.preset === 'future_earth' && geo.baseElevation[i] >= 0 && geo.baseElevation[i] <= 55
          ? 0.35
          : 0;
      const spire = params.preset === 'ecumenopolis' && geo.elevation[i] > 2200 ? 0.5 : 0;
      const flat = (1 - geo.slope[i]) * 0.25;
      return hab * 0.85 + coast + river + lowCoast + spire + flat - env.hazardIntensity[i] * 0.4;
    },
    115,
    'Megacity'
  );
  for (const c of megaCells) addSettlement(c, 'Megacity');

  // 3. Arcologies (often clustered near megacities to form continental sprawl corridors, or in harsh strategic zones)
  const arcoCount = Math.round((params.preset === 'ecumenopolis' ? 18 : 13) * density);
  const arcoCells = pickTopSpaced(
    mesh,
    arcoCount,
    46,
    list,
    (i) => {
      if (geo.isWater[i] !== 0) return 0;
      const hab = env.habitability[i];
      // Moderate attraction to existing megacities/elevators for realistic megaregion corridors
      let corridorBonus = 0;
      const x = mesh.centroids[i * 2];
      const y = mesh.centroids[i * 2 + 1];
      for (let j = 0; j < list.length; j++) {
        if (list[j].tier === 'Megacity' || list[j].tier === 'Orbital Elevator') {
          const d = Math.hypot(mesh.centroids[list[j].cellId * 2] - x, mesh.centroids[list[j].cellId * 2 + 1] - y);
          if (d > 52 && d < 175 && mesh.landmassId[list[j].cellId] === mesh.landmassId[i]) {
            corridorBonus = Math.max(corridorBonus, 0.38);
          }
        }
      }
      const coast = mesh.isCoastal[i] === 1 ? 0.2 : 0;
      const lowCoast = params.preset === 'future_earth' && geo.baseElevation[i] < 60 ? 0.18 : 0;
      return hab * 0.55 + corridorBonus + coast + lowCoast + (1 - geo.slope[i]) * 0.2;
    },
    78,
    'Arcology'
  );
  for (const c of arcoCells) addSettlement(c, 'Arcology');

  // 4. Spaceports (equator/mid-lat flat plains)
  const portCount = Math.round(10 * density);
  const portCells = pickTopSpaced(
    mesh,
    portCount,
    54,
    list,
    (i) => {
      if (geo.isWater[i] !== 0) return 0;
      if (Math.abs(mesh.lat[i]) > 52) return 0;
      return res.orbitalLaunchScore[i] * 0.72 + (1 - geo.slope[i]) * 0.3 + env.habitability[i] * 0.2;
    },
    140,
    'Spaceport'
  );
  for (const c of portCells) addSettlement(c, 'Spaceport');

  // 5. Terraforming Hubs (exoplanet & alien)
  const tfCount =
    params.preset === 'exoplanet'
      ? Math.round(9 * density)
      : params.preset === 'alien_biosphere'
      ? Math.round(4 * density)
      : 0;
  if (tfCount > 0) {
    const tfCells = pickTopSpaced(
      mesh,
      tfCount,
      58,
      list,
      (i) => {
        if (geo.isWater[i] !== 0) return 0;
        const b = env.breathability[i];
        // Prefer frontier edge of terraforming zones (0.35..0.75) in lowlands
        const edge = 1 - Math.abs(b - 0.52) * 2.1;
        const low = geo.elevation[i] < 2000 ? 0.3 : 0;
        return Math.max(0, edge) * 0.7 + low + res.waterIce[i] * 0.25;
      },
      125,
      'Terraforming Hub'
    );
    for (const c of tfCells) addSettlement(c, 'Terraforming Hub');
  }

  // 6. Seasteads (shallow ocean shelves / basins)
  const seaCount = Math.round((params.preset === 'ecumenopolis' ? 5 : params.preset === 'exoplanet' ? 4 : 7) * density);
  const seaCells = pickTopSpaced(
    mesh,
    seaCount,
    62,
    list,
    (i) => {
      if (geo.isWater[i] !== 1) return 0;
      const e = geo.elevation[i];
      if (e < -2200 || e > -18) return 0;
      const cd = Math.abs(geo.coastDistance[i]);
      if (cd < 2 || cd > 10) return 0;
      const tempOk = clamp(1 - Math.abs(env.temperatureC[i] - 18) / 38, 0, 1);
      return 0.5 + tempOk * 0.4 + (1 - cd / 12) * 0.25 - env.hazardIntensity[i] * 0.35;
    },
    185,
    'Seastead'
  );
  for (const c of seaCells) addSettlement(c, 'Seastead');

  // 7. Mining Outposts (anchored directly on top resource deposits)
  const mineTarget = Math.round((params.preset === 'exoplanet' ? 18 : 13) * density);
  let minesPlaced = 0;
  for (const dep of res.deposits) {
    if (minesPlaced >= mineTarget) break;
    if (dep.type === 'solar') continue;
    const c = dep.cellId;
    if (cellSettlement[c] !== -1 || geo.isWater[c] !== 0) continue;
    const cx = mesh.centroids[c * 2];
    const cy = mesh.centroids[c * 2 + 1];
    let close = false;
    for (const s of list) {
      const dx = mesh.centroids[s.cellId * 2] - cx;
      const dy = mesh.centroids[s.cellId * 2 + 1] - cy;
      if (dx * dx + dy * dy < 48 * 48) {
        close = true;
        break;
      }
    }
    if (close) continue;
    const econMap = {
      rare_earths: 'Rare-Earth Extraction',
      helium3: 'Helium-3 Harvesting',
      geothermal: 'Geothermal Power',
      water_ice: 'Volatile Ice Mining',
      solar: 'Solar Array Ops',
    };
    addSettlement(c, 'Mining Outpost', econMap[dep.type]);
    minesPlaced++;
  }

  // 8. Research Stations (extreme / scientifically rich cells)
  const sciCount = Math.round((params.preset === 'alien_biosphere' ? 14 : 9) * density);
  const sciCells = pickTopSpaced(
    mesh,
    sciCount,
    56,
    list,
    (i) => {
      if (geo.isWater[i] !== 0) return 0;
      const extreme =
        (Math.abs(mesh.lat[i]) > 64 ? 0.45 : 0) +
        geo.craterMask[i] * 0.4 +
        env.hazardIntensity[i] * 0.35 +
        (geo.elevation[i] > 2800 ? 0.3 : 0);
      return extreme + rng.next() * 0.08;
    },
    130,
    'Research Station'
  );
  for (const c of sciCells) addSettlement(c, 'Research Station');

  // ---------- Factions & Weighted Dijkstra Flood-Fill ----------
  const targetFactions = clamp(Math.round(params.factionCount), 2, Math.min(14, Math.max(2, list.length)));
  const capitalCandidates = list
    .filter((s) => s.tier === 'Orbital Elevator' || s.tier === 'Megacity' || s.tier === 'Arcology')
    .sort((a, b) => SETTLEMENT_TIER_META[a.tier].rank - SETTLEMENT_TIER_META[b.tier].rank || b.population - a.population);

  const capitals: SettlementRecord[] = [];
  if (capitalCandidates.length > 0) {
    capitals.push(capitalCandidates[0]);
    while (capitals.length < targetFactions && capitals.length < capitalCandidates.length) {
      let best: SettlementRecord | null = null;
      let bestScore = -1;
      for (const cand of capitalCandidates) {
        if (capitals.includes(cand)) continue;
        let minD = Infinity;
        const cx = mesh.centroids[cand.cellId * 2];
        const cy = mesh.centroids[cand.cellId * 2 + 1];
        for (const cap of capitals) {
          const d = Math.hypot(mesh.centroids[cap.cellId * 2] - cx, mesh.centroids[cap.cellId * 2 + 1] - cy);
          if (d < minD) minD = d;
        }
        const score = minD * (cand.tier === 'Orbital Elevator' ? 1.15 : cand.tier === 'Megacity' ? 1.05 : 0.85);
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
      if (!best) break;
      capitals.push(best);
    }
  }

  const archetypePool: FactionArchetype[] = [
    'Nation-State',
    'Megacorp Zone',
    'Autonomous AI Sector',
    'Free Trade Enclave',
    'Nation-State',
    'Megacorp Zone',
    'Free Trade Enclave',
    'Unclaimed Wasteland',
    'Autonomous AI Sector',
    'Nation-State',
  ];
  const stances: FactionStance[] = ['Expansionist', 'Mercantile', 'Isolationist', 'Technocratic', 'Cooperative'];
  const usedFactionNames = new Set<string>();
  const factionsList: FactionRecord[] = [];

  for (let f = 0; f < capitals.length; f++) {
    const cap = capitals[f];
    cap.isCapital = true;
    const archetype = archetypePool[f % archetypePool.length];
    const ident = generateFactionIdentity(rng, archetype, usedFactionNames);
    const color = archetype === 'Unclaimed Wasteland' ? '#7a7265' : FACTION_PALETTE[f % FACTION_PALETTE.length];
    factionsList.push({
      id: f,
      lore: '', isManual: false,
      name: ident.name,
      shortCode: ident.shortCode,
      color,
      archetype,
      capitalSettlementId: cap.id,
      capitalCellId: cap.cellId,
      territoryCells: [],
      areaKm2: 0,
      population: 0,
      gdpIndex: 0,
      techLevel: clamp(cap.techLevel + (archetype === 'Autonomous AI Sector' ? 1 : 0), 3, 10),
      stability: archetype === 'Unclaimed Wasteland' ? rng.int(22, 48) : rng.int(58, 94),
      stance:
        archetype === 'Megacorp Zone' || archetype === 'Free Trade Enclave'
          ? 'Mercantile'
          : archetype === 'Autonomous AI Sector'
          ? 'Technocratic'
          : rng.pick(stances),
      relations: {},
      doctrine: ident.doctrine,
      centroidX: mesh.centroids[cap.cellId * 2],
      centroidY: mesh.centroids[cap.cellId * 2 + 1],
    });
  }

  // Weighted Dijkstra across Voronoi graph
  const cellFaction = new Int16Array(N).fill(-1);
  const dist = new Float32Array(N).fill(Infinity);
  const heap = new MinHeap();
  const maxBudget = params.preset === 'ecumenopolis' ? 880 : params.preset === 'exoplanet' ? 680 : 760;

  for (let f = 0; f < factionsList.length; f++) {
    const capCell = factionsList[f].capitalCellId;
    dist[capCell] = 0;
    cellFaction[capCell] = f;
    heap.push(0, capCell);
  }

  while (heap.size > 0) {
    const item = heap.pop()!;
    const c = item.value;
    const d = item.key;
    if (d > dist[c] || d > maxBudget) continue;
    const fid = cellFaction[c];
    if (fid === -1) continue;
    const arch = factionsList[fid].archetype;

    const cx = mesh.centroids[c * 2];
    const cy = mesh.centroids[c * 2 + 1];
    const cWater = geo.isWater[c];
    const nbrs = mesh.neighbors[c];

    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k];
      const nWater = geo.isWater[nb];
      const stepDist = Math.hypot(mesh.centroids[nb * 2] - cx, mesh.centroids[nb * 2 + 1] - cy);

      const biomeCost = BIOME_CATALOG[env.biomeId[nb]].travelCost;
      const slopeCost = geo.slope[nb] * 3.8;
      const hazCost = env.hazardIntensity[nb] * (arch === 'Autonomous AI Sector' ? 1.2 : 2.9);

      let waterCost = 0;
      if (nWater === 1) {
        // Allow crossing narrow straits/seas to colonize islands, heavier for non-maritime factions
        waterCost = arch === 'Free Trade Enclave' ? 2.4 : 4.6;
        if (cWater === 0) waterCost += 12; // embarkation penalty
      } else if (cWater === 1 && nWater === 0) {
        waterCost += 8; // landing penalty
      }

      // Megacorps expand more eagerly toward resource-rich cells
      const resDiscount =
        arch === 'Megacorp Zone' ? -0.35 * Math.max(res.rareEarths[nb], res.helium3[nb]) : 0;
      const strength = arch === 'Unclaimed Wasteland' ? 1.35 : arch === 'Nation-State' ? 0.92 : 1.0;

      const stepCost = Math.max(2, stepDist * Math.max(0.45, biomeCost + slopeCost + hazCost + resDiscount) * strength + waterCost);
      const nd = d + stepCost;
      if (nd < dist[nb] && nd <= maxBudget) {
        dist[nb] = nd;
        cellFaction[nb] = fid;
        heap.push(nd, nb);
      }
    }
  }

  // Clear open ocean claims so political borders sit cleanly on coastlines
  for (let i = 0; i < N; i++) {
    if (geo.isWater[i] === 1) {
      cellFaction[i] = -1;
    }
  }

  // ---------- No-orphan faction assignment (Stage 2 integrity) ----------
  // Every settlement receives a valid polity. Frontier outposts may belong to an
  // 'Unclaimed Wasteland' faction, but no Megacity (or any other settlement) may export
  // with faction: null while at least one faction exists.
  const nearestFactionByGeo = (cellId: number, preferSameLandmass: boolean): number => {
    const x = mesh.centroids[cellId * 2];
    const y = mesh.centroids[cellId * 2 + 1];
    const lm = mesh.landmassId[cellId];
    let bestId = -1;
    let bestScore = Infinity;
    for (const f of factionsList) {
      const sameLand = mesh.landmassId[f.capitalCellId] === lm;
      const d = Math.hypot(mesh.centroids[f.capitalCellId * 2] - x, mesh.centroids[f.capitalCellId * 2 + 1] - y);
      const pen = preferSameLandmass && !sameLand ? 900 : 0;
      const score = d + pen + (f.archetype === 'Unclaimed Wasteland' ? 80 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestId = f.id;
      }
    }
    return bestId;
  };

  const nearestFactionByGraph = (cellId: number, maxVisits = 3500): number => {
    const visited = new Uint8Array(N);
    const queue: number[] = [cellId];
    visited[cellId] = 1;
    let head = 0;
    let visits = 0;
    while (head < queue.length && visits++ < maxVisits) {
      const cur = queue[head++];
      if (cellFaction[cur] >= 0 && cur !== cellId) return cellFaction[cur];
      for (const nb of mesh.neighbors[cur]) {
        if (visited[nb] || geo.isWater[nb] !== 0) continue;
        visited[nb] = 1;
        queue.push(nb);
      }
    }
    return -1;
  };

  for (const s of list) {
    let fid = cellFaction[s.cellId];
    if (fid === -1) fid = nearestFactionByGraph(s.cellId);
    if (fid === -1) fid = nearestFactionByGeo(s.cellId, geo.isWater[s.cellId] === 0);
    if (fid === -1 && factionsList.length > 0) fid = 0;
    s.factionId = fid;

    // Legitimize the settlement cell as part of its faction's territory (dry land only).
    if (fid >= 0 && geo.isWater[s.cellId] === 0 && cellFaction[s.cellId] === -1) {
      cellFaction[s.cellId] = fid;
    }
  }

  // Tally faction territories & compute diplomatic relations
  const sumX = new Float64Array(factionsList.length);
  const sumY = new Float64Array(factionsList.length);
  for (let i = 0; i < N; i++) {
    const f = cellFaction[i];
    if (f >= 0) {
      const rec = factionsList[f];
      rec.territoryCells.push(i);
      rec.areaKm2 += mesh.cellAreaKm2[i];
      sumX[f] += mesh.centroids[i * 2];
      sumY[f] += mesh.centroids[i * 2 + 1];
    }
  }
  for (const s of list) {
    if (s.factionId >= 0) {
      factionsList[s.factionId].population += s.population;
    }
  }
  const relPool: DiplomaticRelation[] = ['Allied', 'Trade', 'Neutral', 'Rival', 'Cold War'];
  for (let f = 0; f < factionsList.length; f++) {
    const rec = factionsList[f];
    rec.areaKm2 = Math.round(rec.areaKm2);
    if (rec.territoryCells.length > 0) {
      rec.centroidX = sumX[f] / rec.territoryCells.length;
      rec.centroidY = sumY[f] / rec.territoryCells.length;
    }
    rec.gdpIndex = Math.round(((rec.population / 1_000_000) * rec.techLevel * (rec.stability / 80)) * 10) / 10;
    for (let g = f + 1; g < factionsList.length; g++) {
      const rel =
        rec.archetype === 'Free Trade Enclave' || factionsList[g].archetype === 'Free Trade Enclave'
          ? rng.weightedPick(relPool, [2, 5, 2, 1, 0])
          : rng.weightedPick(relPool, [1.5, 2.5, 3, 2, 1.2]);
      rec.relations[g] = rel;
      factionsList[g].relations[f] = rel;
    }
  }

  const { cellUrbanDensity, megaregions } = computeUrban(mesh, geo, params, planetRadiusKm, list);

  // Finalize initial tags
  for (const s of list) {
    s.tags = buildSettlementTags(s, mesh, geo, env, res);
  }

  return {
    settlements: {
      cellSettlement,
      cellUrbanDensity,
      list,
      megaregions,
    },
    factions: {
      cellFaction,
      list: factionsList,
    },
  };
}

/**
 * Determine which cells should be protected behind Mega-Seawalls for a given sea-level offset,
 * keeping high-value coastal settlements dry as engineered polders.
 */
export function computeProtectedCellMask(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  settlements: WorldSettlements,
  seaLevelOffsetM: number
): { mask: Uint8Array; ownerSettlement: Int32Array } {
  const N = mesh.cellCount;
  const mask = new Uint8Array(N);
  const ownerSettlement = new Int32Array(N).fill(-1);

  if (seaLevelOffsetM <= 0.5) {
    return { mask, ownerSettlement };
  }

  for (const c of mesh.regional?.protectedCells ?? []) {
    if (geo.baseElevation[c] >= 0 && geo.baseElevation[c]-seaLevelOffsetM < 3) mask[c]=1;
  }
  // Storm-surge defense band. Only genuinely threatened shorelines qualify —
  // a dry +10m hill behind the coast is never marked seawall-protected.
  const DEFENSE_BAND_M = 3;

  // Use datum elevations, never the previous stroke's water mask. The
  // eligibility of a polder must be identical on forward and inverse replay.
  const nearShore = (c: number) => {
    let frontier = [c];
    for (let step = 0; step < 3; step++) {
      frontier = frontier.flatMap(i => mesh.neighbors[i]);
      if (frontier.some(i => geo.baseElevation[i] < 0)) return true;
    }
    return false;
  };

  for (const s of settlements.list) {
    const meta = SETTLEMENT_TIER_META[s.tier];
    if (!meta.highValueCoastal) continue;
    const c = s.cellId;
    const baseE = geo.baseElevation[c];
    if (baseE < 0) continue; // was already marine (seastead / invalid tier)
    const newE = baseE - seaLevelOffsetM;
    if (newE < DEFENSE_BAND_M && (mask[c] || nearShore(c))) {
      mask[c] = 1;
      ownerSettlement[c] = s.id;
      // Protect the immediate low-lying urban ring for major coastal hubs only.
      if (s.tier === 'Megacity' || s.tier === 'Orbital Elevator' || s.tier === 'Arcology') {
        for (const nb of mesh.neighbors[c]) {
          if (geo.baseElevation[nb] >= 0 && geo.baseElevation[nb] - seaLevelOffsetM < DEFENSE_BAND_M) {
            mask[nb] = 1;
            if (ownerSettlement[nb] === -1) ownerSettlement[nb] = s.id;
          }
        }
      }
    }
  }
  return { mask, ownerSettlement };
}

/** Extract exact fortified Voronoi edge segments where protected cells border ocean cells */
export function buildSeawallSegments(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  ownerSettlement: Int32Array,
  planetRadiusKm: number
): SeawallSegment[] {
  const segments: SeawallSegment[] = [];
  let id = 0;

  // Height is a physical response to the deepest inundation the wall must hold back.
  // height = max(6m, ceil(|min protected elevation| + 8m surge margin))
  const minProtectedElevation = new Map<number, number>();
  for (let c = 0; c < mesh.cellCount; c++) {
    if (!geo.isSeawallProtected[c]) continue;
    const owner = ownerSettlement[c];
    const e = geo.elevation[c];
    const prev = minProtectedElevation.get(owner);
    if (prev === undefined || e < prev) minProtectedElevation.set(owner, e);
  }

  for (let c = 0; c < mesh.cellCount; c++) {
    if (!geo.isSeawallProtected[c]) continue;
    // Hard guard: never raise a wall for a cell sitting comfortably above the surge band.
    if (geo.elevation[c] >= 3) continue;
    const owner = ownerSettlement[c];
    const minE = minProtectedElevation.get(owner) ?? Math.min(geo.elevation[c], -1);
    const heightM = Math.round(Math.max(6, Math.ceil(Math.abs(minE) + 8)) * 10) / 10;

    const nbrs = mesh.neighbors[c];
    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k];
      if (geo.isWater[nb] === 1) {
        const edge = findSharedEdge(mesh, c, nb);
        if (!edge) continue;
        const [ax, ay, bx, by] = edge;
        const lenKm = worldUnitsToKm(bx - ax, by - ay, mesh.projectionWidth, mesh.lat[c], planetRadiusKm);
        segments.push({
          id: id++,
          settlementId: owner,
          protectedCellId: c,
          waterCellId: nb,
          ax,
          ay,
          bx,
          by,
          heightM,
          lengthKm: Math.round(lenKm * 10) / 10,
        });
      }
    }
  }
  return segments;
}

export function computeUrban(mesh: WorldMesh, geo: WorldGeophysics, params: GenerationParams,
  planetRadiusKm: number, list: SettlementRecord[]) {
  const N = mesh.cellCount;
  const rng = new SeededRNG(`${params.preset}::${params.seed}::urban`);
  for (const s of list) s.megaregionId = null;
  // ---------- Urban Density & Megaregion Sprawl ----------
  const cellUrbanDensity = new Float32Array(N);
  if (params.preset === 'ecumenopolis') {
    for (let i = 0; i < N; i++) {
      if (geo.isWater[i] === 0) {
        cellUrbanDensity[i] = clamp(0.28 + (geo.elevation[i] / 4200) * 0.45, 0.2, 0.8);
      }
    }
  }

  // ---------- Population-budgeted urban footprints ----------
  // Density is derived strictly from developed footprint area vs. actual cell area.
  // A 1.2M colony therefore occupies a fraction of a single ~60–90k km² cell rather
  // than painting multiple neighbouring cells as dense sprawl.
  const developedPeoplePerKm2: Partial<Record<SettlementTier, number>> = {
    'Orbital Elevator': 4400,
    Megacity: 3900,
    Arcology: 6200,
    Spaceport: 2600,
    'Terraforming Hub': 1400,
    'Mining Outpost': 950,
    'Research Station': 800,
    'Seastead': 5200,
  };
  const peakBySettlement = new Map<number, number>();
  const radiusBySettlement = new Map<number, number>();

  for (const s of list) {
    const targetDensity = developedPeoplePerKm2[s.tier] ?? 1500;
    const urbanAreaKm2 = Math.max(28, s.population / targetDensity);
    const cellArea = Math.max(1200, mesh.cellAreaKm2[s.cellId]);
    const footprintRatio = urbanAreaKm2 / cellArea;
    const urbanRadiusKm = Math.sqrt(urbanAreaKm2 / Math.PI);
    const cellRadiusKm = Math.sqrt(cellArea / Math.PI);
    radiusBySettlement.set(s.id, urbanRadiusKm);

    let peak = clamp(Math.sqrt(footprintRatio) * 1.55 + 0.11, 0.08, 1);
    let radiusRatio = urbanRadiusKm / Math.max(12, cellRadiusKm);
    if (params.preset === 'ecumenopolis') {
      peak = clamp(peak + 0.32, 0.34, 1);
      radiusRatio += 0.55;
    }
    peakBySettlement.set(s.id, peak);

    const maxHops = clamp(Math.floor(radiusRatio * 1.85 + (SETTLEMENT_TIER_META[s.tier].rank <= 2 ? 0.55 : 0)), 0, params.preset === 'ecumenopolis' ? 5 : 3);

    if (s.tier === 'Seastead' || geo.isWater[s.cellId] !== 0) {
      cellUrbanDensity[s.cellId] = Math.max(cellUrbanDensity[s.cellId], peak);
      continue;
    }

    const visited = new Set<number>([s.cellId]);
    let frontier: number[] = [s.cellId];
    cellUrbanDensity[s.cellId] = Math.max(cellUrbanDensity[s.cellId], peak);

    // Neighbour spillover is strongly attenuated by the footprint/cell ratio.
    const spill = clamp(footprintRatio * 1.5, 0.08, 0.55);
    for (let hop = 1; hop <= maxHops; hop++) {
      const next: number[] = [];
      const falloff = peak * Math.pow(1 - hop / (maxHops + 1), 1.9) * spill;
      for (const c of frontier) {
        const nbrs = mesh.neighbors[c];
        for (let k = 0; k < nbrs.length; k++) {
          const nb = nbrs[k];
          if (visited.has(nb) || geo.isWater[nb] !== 0) continue;
          if (geo.slope[nb] > 0.7 && params.preset !== 'ecumenopolis') continue;
          visited.add(nb);
          cellUrbanDensity[nb] = Math.min(1, Math.max(cellUrbanDensity[nb], falloff));
          next.push(nb);
        }
      }
      frontier = next;
    }
  }

  // ---------- Capped Megaregion Sprawl clustering (Stage 2 integrity) ----------
  // Regional corridors only. We bound both the single settlement-to-settlement link
  // and the total belt diameter so a continent can never fuse into a 13,800 km blob.
  const urbanNodes = list.filter(
    (s) =>
      s.tier === 'Megacity' ||
      s.tier === 'Orbital Elevator' ||
      s.tier === 'Arcology' ||
      s.tier === 'Spaceport'
  );
  const maxLinkKm =
    params.preset === 'ecumenopolis' ? 2200 : params.preset === 'future_earth' ? 1650 : 1250;
  const maxSpanKm =
    params.preset === 'ecumenopolis' ? 3500 : params.preset === 'future_earth' ? 3200 : 2600;
  const maxMembers = 8;

  const nodeKm = (a: SettlementRecord, b: SettlementRecord): number =>
    worldUnitsToKm(
      mesh.centroids[b.cellId * 2] - mesh.centroids[a.cellId * 2],
      mesh.centroids[b.cellId * 2 + 1] - mesh.centroids[a.cellId * 2 + 1],
      mesh.projectionWidth,
      mesh.lat[a.cellId],
      planetRadiusKm
    );

  const parent = urbanNodes.map((_, idx) => idx);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const clusterMembers = new Map<number, number[]>();
  urbanNodes.forEach((_, idx) => clusterMembers.set(idx, [idx]));

  const links: Array<{ i: number; j: number; dKm: number }> = [];
  for (let i = 0; i < urbanNodes.length; i++) {
    for (let j = i + 1; j < urbanNodes.length; j++) {
      if (mesh.landmassId[urbanNodes[i].cellId] !== mesh.landmassId[urbanNodes[j].cellId]) continue;
      const dKm = nodeKm(urbanNodes[i], urbanNodes[j]);
      if (dKm <= maxLinkKm) links.push({ i, j, dKm });
    }
  }
  links.sort((a, b) => a.dKm - b.dKm);

  for (const link of links) {
    const ra = find(link.i);
    const rb = find(link.j);
    if (ra === rb) continue;
    const A = clusterMembers.get(ra) ?? [];
    const B = clusterMembers.get(rb) ?? [];
    if (A.length + B.length > maxMembers) continue;

    // Enforce the maximum corridor diameter of the *combined* belt.
    let diameter = 0;
    let tooFar = false;
    for (const ai of A) {
      for (const bi of B) {
        const d = nodeKm(urbanNodes[ai], urbanNodes[bi]);
        if (d > diameter) diameter = d;
        if (diameter > maxSpanKm) {
          tooFar = true;
          break;
        }
      }
      if (tooFar) break;
    }
    if (tooFar) continue;

    parent[ra] = rb;
    clusterMembers.set(rb, [...A, ...B]);
    clusterMembers.delete(ra);
  }

  const megaregions: MegaregionRecord[] = [];
  for (const indices of clusterMembers.values()) {
    if (indices.length < 2) continue;
    const members = indices.map((idx) => urbanNodes[idx]);
    members.sort((a, b) => b.population - a.population);
    const mrId = megaregions.length;
    const cellSet = new Set<number>();
    let totalPop = 0;
    let cxSum = 0;
    let cySum = 0;
    let beltSpanKm = 0;

    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      m.megaregionId = mrId;
      totalPop += m.population;
      const mx = mesh.centroids[m.cellId * 2];
      const my = mesh.centroids[m.cellId * 2 + 1];
      cxSum += mx;
      cySum += my;
      cellSet.add(m.cellId);
      const peak = peakBySettlement.get(m.id) ?? 0.4;

      // Modest halo (never a fixed high-density blanket)
      const nbrs = mesh.neighbors[m.cellId];
      for (const nb of nbrs) {
        if (geo.isWater[nb] === 0) {
          cellSet.add(nb);
          cellUrbanDensity[nb] = Math.max(cellUrbanDensity[nb], peak * 0.4);
        }
      }

      for (let j = i + 1; j < members.length; j++) {
        const o = members[j];
        const ox = mesh.centroids[o.cellId * 2];
        const oy = mesh.centroids[o.cellId * 2 + 1];
        const dKm = nodeKm(m, o);
        if (dKm > beltSpanKm) beltSpanKm = dKm;
        if (dKm > maxLinkKm * 0.9) continue;

        // Greedy landward corridor spine, capped by actual corridor distance.
        let cur = m.cellId;
        let guard = 0;
        let travelledUnits = 0;
        const maxTravelUnits = Math.hypot(ox - mx, oy - my) * 1.35 + 18;
        const corridorDensity = Math.min(peakBySettlement.get(m.id) ?? 0.4, peakBySettlement.get(o.id) ?? 0.4) * 0.45;
        while (cur !== o.cellId && guard++ < 48) {
          cellSet.add(cur);
          if (geo.isWater[cur] === 0) {
            cellUrbanDensity[cur] = Math.max(cellUrbanDensity[cur], corridorDensity);
          }
          let bestNb = -1;
          let bestD = Infinity;
          for (const nb of mesh.neighbors[cur]) {
            const nd = Math.hypot(mesh.centroids[nb * 2] - ox, mesh.centroids[nb * 2 + 1] - oy);
            const penalty = geo.isWater[nb] !== 0 ? 60 : 0;
            if (nd + penalty < bestD) {
              bestD = nd + penalty;
              bestNb = nb;
            }
          }
          if (bestNb === -1 || bestNb === cur) break;
          travelledUnits += Math.hypot(
            mesh.centroids[bestNb * 2] - mesh.centroids[cur * 2],
            mesh.centroids[bestNb * 2 + 1] - mesh.centroids[cur * 2 + 1]
          );
          if (travelledUnits > maxTravelUnits) break;
          cur = bestNb;
        }
      }
    }

    megaregions.push({
      id: mrId,
      name: generateMegaregionName(rng, members[0].name, members[members.length - 1].name, params.preset),
      settlementIds: members.map((m) => m.id),
      cellIds: Array.from(cellSet),
      totalPopulation: totalPop,
      corridorLengthKm: Math.round(Math.min(beltSpanKm, maxSpanKm)),
      centroidX: cxSum / members.length,
      centroidY: cySum / members.length,
    });
  }

  for (let c = 0; c < N; c++) if (geo.isWater[c]) cellUrbanDensity[c] = 0;
  return { cellUrbanDensity, megaregions };
}
