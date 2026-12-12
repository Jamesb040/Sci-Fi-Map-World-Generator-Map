import { BIOME_CATALOG, SETTLEMENT_TIER_META } from '../catalogs';
import { haversineKm, worldUnitsToKm } from '../math/geometry';
import { MinHeap } from '../math/priorityQueue';
import {
  GenerationParams,
  SettlementRecord,
  TransitRoute,
  TransitType,
  WorldEnvironment,
  WorldGeophysics,
  WorldMesh,
  WorldSettlements,
} from '../types';

function aStarPath(
  mesh: WorldMesh,
  start: number,
  goal: number,
  costFn: (from: number, to: number, stepDist: number) => number,
  maxExpansions = 4200
): number[] | null {
  if (start === goal) return [start];
  const N = mesh.cellCount;
  const gScore = new Float32Array(N).fill(Infinity);
  const cameFrom = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = new MinHeap();

  const gx = mesh.centroids[goal * 2];
  const gy = mesh.centroids[goal * 2 + 1];

  const h = (c: number) => Math.hypot(mesh.centroids[c * 2] - gx, mesh.centroids[c * 2 + 1] - gy);

  gScore[start] = 0;
  heap.push(h(start), start);

  let expanded = 0;
  while (heap.size > 0 && expanded < maxExpansions) {
    const cur = heap.pop()!.value;
    if (cur === goal) {
      const path: number[] = [];
      let p = goal;
      while (p !== -1) {
        path.push(p);
        p = cameFrom[p];
      }
      path.reverse();
      return path;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;
    expanded++;

    const cx = mesh.centroids[cur * 2];
    const cy = mesh.centroids[cur * 2 + 1];
    const nbrs = mesh.neighbors[cur];
    for (let k = 0; k < nbrs.length; k++) {
      const nb = nbrs[k];
      if (closed[nb]) continue;
      const stepDist = Math.hypot(mesh.centroids[nb * 2] - cx, mesh.centroids[nb * 2 + 1] - cy);
      const stepCost = costFn(cur, nb, stepDist);
      if (!Number.isFinite(stepCost)) continue;
      const tentative = gScore[cur] + stepCost;
      if (tentative < gScore[nb]) {
        cameFrom[nb] = cur;
        gScore[nb] = tentative;
        heap.push(tentative + h(nb) * 1.05, nb);
      }
    }
  }
  return null;
}

function buildMSTEdges(nodes: SettlementRecord[], mesh: WorldMesh, extraShortcuts: number, maxDist: number): Array<[SettlementRecord, SettlementRecord]> {
  if (nodes.length < 2) return [];
  const edges: Array<{ i: number; j: number; d: number }> = [];
  for (let i = 0; i < nodes.length; i++) {
    const ax = mesh.centroids[nodes[i].cellId * 2];
    const ay = mesh.centroids[nodes[i].cellId * 2 + 1];
    for (let j = i + 1; j < nodes.length; j++) {
      const d = Math.hypot(mesh.centroids[nodes[j].cellId * 2] - ax, mesh.centroids[nodes[j].cellId * 2 + 1] - ay);
      if (d <= maxDist) edges.push({ i, j, d });
    }
  }
  edges.sort((a, b) => a.d - b.d);

  const parent = nodes.map((_, idx) => idx);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const result: Array<[SettlementRecord, SettlementRecord]> = [];
  const used = new Set<string>();

  for (const e of edges) {
    const ra = find(e.i);
    const rb = find(e.j);
    if (ra !== rb) {
      parent[ra] = rb;
      result.push([nodes[e.i], nodes[e.j]]);
      used.add(`${e.i}-${e.j}`);
    }
  }

  // Add a few strategic loop shortcuts between high-tier nodes
  let added = 0;
  for (const e of edges) {
    if (added >= extraShortcuts) break;
    if (used.has(`${e.i}-${e.j}`)) continue;
    const ra = SETTLEMENT_TIER_META[nodes[e.i].tier].rank;
    const rb = SETTLEMENT_TIER_META[nodes[e.j].tier].rank;
    if (ra <= 4 && rb <= 4 && e.d < maxDist * 0.62) {
      result.push([nodes[e.i], nodes[e.j]]);
      used.add(`${e.i}-${e.j}`);
      added++;
    }
  }
  return result;
}

function pathLengthKm(mesh: WorldMesh, path: number[], radiusKm: number): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const dx = mesh.centroids[b * 2] - mesh.centroids[a * 2];
    const dy = mesh.centroids[b * 2 + 1] - mesh.centroids[a * 2 + 1];
    total += worldUnitsToKm(dx, dy, mesh.width, mesh.lat[a], radiusKm);
  }
  return Math.round(total);
}

/** Clean, unique 3–4 letter settlement codes for route naming (Stage 2 fix). */
export function buildSettlementCodes(settlements: SettlementRecord[]): Map<number, string> {
  const used = new Set<string>();
  const codes = new Map<number, string>();
  const ordered = [...settlements].sort((a, b) => b.population - a.population);

  const candidatesFor = (name: string): string[] => {
    const words = name
      .replace(/[^A-Za-z\s-]/g, ' ')
      .split(/[\s-]+/)
      .filter(Boolean);
    const letters = name.replace(/[^A-Za-z]/g, '').toUpperCase();
    const out: string[] = [];
    if (words.length >= 2) {
      const initials = words.map((w) => w[0]).join('').toUpperCase();
      // Guarantee a 3+ letter readable code even for two-word names
      out.push((initials + letters.split('').find((ch) => !initials.includes(ch))).slice(0, 4));
      out.push((words[0].slice(0, 2) + words[1].slice(0, 2)).toUpperCase());
      out.push((initials.slice(0, 2) + words[1].slice(1, 2)).toUpperCase());
    }
    out.push(letters.slice(0, 3));
    if (letters.length >= 3) out.push((letters[0] + letters[1] + letters[letters.length - 1]).toUpperCase());
    // Consonant skeleton fallback
    const consonants = letters.replace(/[AEIOU]/g, '');
    if (consonants.length >= 3) out.push(consonants.slice(0, 3));
    return out.filter((c) => c.length >= 3).map((c) => c.slice(0, 4));
  };

  for (const s of ordered) {
    let assigned = '';
    for (const raw of candidatesFor(s.name)) {
      const code = raw.slice(0, 4);
      if (!used.has(code)) {
        assigned = code;
        break;
      }
      for (let suffix = 2; suffix <= 9; suffix++) {
        const variant = `${code.slice(0, 2)}${suffix}`;
        if (!used.has(variant)) {
          assigned = variant;
          break;
        }
      }
      if (assigned) break;
    }
    if (!assigned) {
      const base = (s.name.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2) || 'NX');
      let n = 10;
      while (used.has(`${base}${n}`)) n++;
      assigned = `${base}${n}`;
    }
    used.add(assigned);
    codes.set(s.id, assigned);
  }
  return codes;
}

export function generateTransitNetworks(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  env: WorldEnvironment,
  settlements: WorldSettlements,
  params: GenerationParams,
  planetRadiusKm: number
): TransitRoute[] {
  const routes: TransitRoute[] = [];
  const pairSeen = new Set<string>();
  const settlementCodes = buildSettlementCodes(settlements.list);
  let rid = 0;

  const registerRoute = (
    type: TransitType,
    a: SettlementRecord,
    b: SettlementRecord,
    cellPath: number[],
    distanceKm: number,
    capacityIndex: number
  ) => {
    const key = a.id < b.id ? `${type}:${a.id}-${b.id}` : `${type}:${b.id}-${a.id}`;
    if (pairSeen.has(key)) return;
    pairSeen.add(key);

    const prefix =
      type === 'maglev' ? 'ML' : type === 'maritime' ? 'SL' : type === 'subsea' ? 'SS' : 'SO';
    const codeA = settlementCodes.get(a.id) ?? 'UNK';
    const codeB = settlementCodes.get(b.id) ?? 'UNK';
    rid++;
    const route: TransitRoute = {
      id: rid,
      name: `${prefix}-${String(rid).padStart(2, '0')} ${codeA}–${codeB}`,
      type,
      fromSettlementId: a.id,
      toSettlementId: b.id,
      cellPath,
      distanceKm,
      capacityIndex: Math.round(capacityIndex * 100) / 100,
    };
    routes.push(route);
    a.connectedRouteIds.push(route.id);
    b.connectedRouteIds.push(route.id);
  };

  // Clear existing route refs
  for (const s of settlements.list) s.connectedRouteIds = [];

  // 1. Land Maglev / Hyperloop per connected landmass (A* avoiding water & steep ridges)
  const byLandmass = new Map<number, SettlementRecord[]>();
  for (const s of settlements.list) {
    if (s.tier === 'Seastead' || geo.isWater[s.cellId] !== 0) continue;
    const lm = mesh.landmassId[s.cellId];
    const arr = byLandmass.get(lm);
    if (arr) arr.push(s);
    else byLandmass.set(lm, [s]);
  }

  const maglevCost = (_from: number, to: number, stepDist: number): number => {
    if (geo.isWater[to] === 1) return Infinity;
    if (geo.isWater[to] === 2) return stepDist * 6.5; // bridge/tunnel over lake
    const bCost = BIOME_CATALOG[env.biomeId[to]].travelCost;
    const slopePen = geo.slope[to] * 5.2;
    const hazPen = env.hazardIntensity[to] * 2.1;
    const urbanBonus = settlements.cellUrbanDensity[to] > 0.45 ? -0.25 : 0;
    return stepDist * Math.max(0.55, bCost * 0.8 + slopePen + hazPen + urbanBonus);
  };

  for (const nodes of byLandmass.values()) {
    if (nodes.length < 2) continue;
    const shortcuts =
      params.preset === 'ecumenopolis'
        ? Math.ceil(nodes.length * 0.9)
        : Math.ceil(nodes.length * 0.35);
    const maxDist = params.preset === 'ecumenopolis' ? 680 : 520;
    const pairs = buildMSTEdges(nodes, mesh, shortcuts, maxDist);
    for (const [a, b] of pairs) {
      const path = aStarPath(mesh, a.cellId, b.cellId, maglevCost, 3800);
      if (path && path.length >= 2) {
        const cap = Math.min(1, 0.35 + (10 - SETTLEMENT_TIER_META[a.tier].rank - SETTLEMENT_TIER_META[b.tier].rank) * 0.08);
        registerRoute('maglev', a, b, path, pathLengthKm(mesh, path, planetRadiusKm), cap);
      }
    }
  }

  // 2. Maritime / Sub-sea shipping lanes between coastal hubs & seasteads
  const seaNodes = settlements.list.filter(
    (s) =>
      s.tier === 'Seastead' ||
      (mesh.isCoastal[s.cellId] === 1 &&
        (s.tier === 'Megacity' || s.tier === 'Orbital Elevator' || s.tier === 'Arcology' || s.tier === 'Spaceport'))
  );

  const seaCost = (_from: number, to: number, stepDist: number, goal: number): number => {
    if (to === goal) return stepDist;
    if (geo.isWater[to] !== 1) return Infinity;
    // Slightly prefer continental shelves/moderate depth over abyssal trenches
    const depthPen = geo.elevation[to] < -3500 ? 0.35 : 0;
    const hazPen = env.hazardIntensity[to] * 1.4;
    return stepDist * (1 + depthPen + hazPen);
  };

  const seaPairs = buildMSTEdges(seaNodes, mesh, Math.ceil(seaNodes.length * 0.3), 780);
  for (const [a, b] of seaPairs) {
    // Skip short links already connected directly on same landmass by maglev
    if (
      a.tier !== 'Seastead' &&
      b.tier !== 'Seastead' &&
      mesh.landmassId[a.cellId] === mesh.landmassId[b.cellId]
    ) {
      const d = Math.hypot(
        mesh.centroids[a.cellId * 2] - mesh.centroids[b.cellId * 2],
        mesh.centroids[a.cellId * 2 + 1] - mesh.centroids[b.cellId * 2 + 1]
      );
      if (d < 240) continue;
    }
    const path = aStarPath(
      mesh,
      a.cellId,
      b.cellId,
      (from, to, sd) => seaCost(from, to, sd, b.cellId),
      4500
    );
    if (path && path.length >= 2) {
      const rType: TransitType =
        params.preset === 'ecumenopolis' || (a.tier === 'Seastead' && b.tier === 'Seastead')
          ? 'subsea'
          : 'maritime';
      registerRoute(rType, a, b, path, pathLengthKm(mesh, path, planetRadiusKm), 0.72);
    }
  }

  // 3. Sub-orbital flight arcs linking Orbital Elevators, Spaceports, and distant Megacities
  const aeroNodes = settlements.list.filter(
    (s) => s.tier === 'Orbital Elevator' || s.tier === 'Spaceport' || (s.tier === 'Megacity' && s.isCapital)
  );
  // Connect every Orbital Elevator to nearest 3-4 major hubs across the globe
  const elevators = aeroNodes.filter((s) => s.tier === 'Orbital Elevator');
  for (const el of elevators) {
    const others = aeroNodes
      .filter((o) => o.id !== el.id)
      .map((o) => ({
        o,
        d: haversineKm(mesh.lat[el.cellId], mesh.lon[el.cellId], mesh.lat[o.cellId], mesh.lon[o.cellId], planetRadiusKm),
      }))
      .sort((x, y) => x.d - y.d);
    let linked = 0;
    for (const { o, d } of others) {
      if (linked >= 4) break;
      if (d < 1600) continue;
      registerRoute('suborbital', el, o, [el.cellId, o.cellId], Math.round(d), 0.9);
      linked++;
    }
  }

  // Also link spaceports across continents
  const aeroPairs = buildMSTEdges(aeroNodes, mesh, Math.ceil(aeroNodes.length * 0.2), 1400);
  for (const [a, b] of aeroPairs) {
    const dKm = haversineKm(
      mesh.lat[a.cellId],
      mesh.lon[a.cellId],
      mesh.lat[b.cellId],
      mesh.lon[b.cellId],
      planetRadiusKm
    );
    if (dKm < 2200) continue;
    registerRoute('suborbital', a, b, [a.cellId, b.cellId], Math.round(dKm), 0.78);
  }

  return routes;
}
