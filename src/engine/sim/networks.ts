import { cityById } from "../types";
import { BIOME_CATALOG, SETTLEMENT_TIER_META } from "../catalogs";
import { haversineKm, worldUnitsToKm } from "../math/geometry";
import { MinHeap } from "../math/priorityQueue";
import {
  GenerationParams,
  SettlementRecord,
  TransitRoute,
  TransitTech,
  WorldEnvironment,
  WorldGeophysics,
  WorldMesh,
  WorldSettlements,
  WorldState,
} from "../types";

export function aStarPath(
  mesh: WorldMesh,
  start: number,
  goal: number,
  costFn: (from: number, to: number, stepDist: number) => number,
  maxExpansions = mesh.cellCount,
): number[] | null {
  if (start === goal) return [start];
  const N = mesh.cellCount;
  const gScore = new Float32Array(N).fill(Infinity);
  const cameFrom = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const heap = new MinHeap();

  const gx = mesh.centroids[goal * 2];
  const gy = mesh.centroids[goal * 2 + 1];

  const h = (c: number) =>
    Math.hypot(mesh.centroids[c * 2] - gx, mesh.centroids[c * 2 + 1] - gy);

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
      const stepDist = Math.hypot(
        mesh.centroids[nb * 2] - cx,
        mesh.centroids[nb * 2 + 1] - cy,
      );
      const stepCost = costFn(cur, nb, stepDist);
      if (!Number.isFinite(stepCost)) continue;
      const tentative = gScore[cur] + stepCost;
      if (tentative < gScore[nb]) {
        cameFrom[nb] = cur;
        gScore[nb] = tentative;
        heap.push(tentative + h(nb), nb);
      }
    }
  }
  return null;
}

function buildMSTEdges(
  nodes: SettlementRecord[],
  mesh: WorldMesh,
  extraShortcuts: number,
  maxDist: number,
): Array<[SettlementRecord, SettlementRecord]> {
  if (nodes.length < 2) return [];
  const edges: Array<{ i: number; j: number; d: number }> = [];
  for (let i = 0; i < nodes.length; i++) {
    const ax = mesh.centroids[nodes[i].cellId * 2];
    const ay = mesh.centroids[nodes[i].cellId * 2 + 1];
    for (let j = i + 1; j < nodes.length; j++) {
      const d = Math.hypot(
        mesh.centroids[nodes[j].cellId * 2] - ax,
        mesh.centroids[nodes[j].cellId * 2 + 1] - ay,
      );
      if (d <= maxDist) edges.push({ i, j, d });
    }
  }
  edges.sort((a, b) => a.d - b.d);

  const parent = nodes.map((_, idx) => idx);
  const find = (x: number): number =>
    parent[x] === x ? x : (parent[x] = find(parent[x]));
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

function pathLengthKm(
  mesh: WorldMesh,
  path: number[],
  radiusKm: number,
): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const dx = mesh.centroids[b * 2] - mesh.centroids[a * 2];
    const dy = mesh.centroids[b * 2 + 1] - mesh.centroids[a * 2 + 1];
    total += worldUnitsToKm(
      dx,
      dy,
      mesh.projectionWidth,
      mesh.lat[a],
      radiusKm,
    );
  }
  return Math.round(total);
}

/** Clean, unique 3–4 letter settlement codes for route naming (Stage 2 fix). */
export function buildSettlementCodes(
  settlements: SettlementRecord[],
): Map<number, string> {
  const used = new Set<string>();
  const codes = new Map<number, string>();
  const ordered = [...settlements].sort((a, b) => b.population - a.population);

  const candidatesFor = (name: string): string[] => {
    const words = name
      .replace(/[^A-Za-z\s-]/g, " ")
      .split(/[\s-]+/)
      .filter(Boolean);
    const letters = name.replace(/[^A-Za-z]/g, "").toUpperCase();
    const out: string[] = [];
    if (words.length >= 2) {
      const initials = words
        .map((w) => w[0])
        .join("")
        .toUpperCase();
      // Guarantee a 3+ letter readable code even for two-word names
      out.push(
        (
          initials +
          (letters.split("").find((ch) => !initials.includes(ch)) ?? "")
        ).slice(0, 4),
      );
      out.push((words[0].slice(0, 2) + words[1].slice(0, 2)).toUpperCase());
      out.push((initials.slice(0, 2) + words[1].slice(1, 2)).toUpperCase());
    }
    out.push(letters.slice(0, 3));
    if (letters.length >= 3)
      out.push(
        (letters[0] + letters[1] + letters[letters.length - 1]).toUpperCase(),
      );
    // Consonant skeleton fallback
    const consonants = letters.replace(/[AEIOU]/g, "");
    if (consonants.length >= 3) out.push(consonants.slice(0, 3));
    return out.filter((c) => c.length >= 3).map((c) => c.slice(0, 4));
  };

  for (const s of ordered) {
    let assigned = "";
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
      const base =
        s.name
          .replace(/[^A-Za-z]/g, "")
          .toUpperCase()
          .slice(0, 2) || "NX";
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
  planetRadiusKm: number,
  transitTechs: TransitTech[],
): TransitRoute[] {
  const routes: TransitRoute[] = [];
  const nodes = settlements.list;
  const codes = buildSettlementCodes(nodes);
  const continents = new Map<number, SettlementRecord[]>();
  for (const s of nodes) {
    s.connectedRouteIds = [];
    if (geo.isWater[s.cellId] || s.tier === "Seastead") continue;
    const id = mesh.landmassId[s.cellId];
    if (!continents.has(id)) continents.set(id, []);
    continents.get(id)!.push(s);
  }
  const hubs = nodes.filter((s) =>
    ["Orbital Elevator", "Spaceport", "Megacity"].includes(s.tier),
  );
  const ports = nodes.filter(
    (s) =>
      geo.isWater[s.cellId] === 1 ||
      (mesh.isCoastal[s.cellId] && (hubs.includes(s) || s.tier === "Arcology")),
  );
  const gates = nodes
    .filter(
      (s) =>
        s.isCapital ||
        s.tier === "Orbital Elevator" ||
        s.techLevel >= 8 ||
        s.tier === "Spaceport",
    )
    .sort(
      (a, b) =>
        Number(b.isCapital) - Number(a.isCapital) ||
        b.techLevel - a.techLevel ||
        b.population - a.population,
    )
    .slice(0, 7);

  for (const tech of transitTechs) {
    if (!tech.enabled) continue;
    const mode = tech.physicsMode;
    const pairs: [SettlementRecord, SettlementRecord][] = [];
    switch (mode) {
      case "surface_path":
        for (const land of continents.values()) {
          pairs.push(
            ...buildMSTEdges(
              land,
              mesh,
              Math.ceil(land.length * 0.35),
              params.preset === "ecumenopolis" ? 680 : 520,
            ),
          );
        }
        break;
      case "liquid_path":
        pairs.push(
          ...buildMSTEdges(ports, mesh, Math.ceil(ports.length * 0.3), 780),
        );
        break;
      case "aero_corridor":
        pairs.push(
          ...buildMSTEdges(
            tech.regional
              ? nodes
              : nodes.filter(
                  (s) =>
                    hubs.includes(s) || s.tier === "Arcology" || s.isCapital,
                ),
            mesh,
            0,
            tech.regional ? 135 : 420,
          ),
        );
        break;
      case "orbital_arc":
        pairs.push(...buildMSTEdges(hubs, mesh, 3, Infinity));
        break;
      case "instant_link":
        // Rank, not distance, determines access to the jump network.
        for (const gate of gates.slice(1)) pairs.push([gates[0], gate]);
        break;
    }
    for (const [a, b] of pairs) {
      const geometry = routeGeometry(
        mesh,
        geo,
        env,
        settlements,
        planetRadiusKm,
        tech,
        a,
        b,
      );
      if (!geometry) continue;
      const { cellPath: path, distanceKm } = geometry;
      if (mode === "orbital_arc" && distanceKm < 1800) continue;
      const id = routes.length;
      routes.push({
        id,
        techId: tech.id,
        isManual: false,
        name: `${tech.prefix}-${String(id + 1).padStart(2, "0")} ${codes.get(a.id)}–${codes.get(b.id)}`,
        fromSettlementId: a.id,
        toSettlementId: b.id,
        cellPath: path,
        distanceKm,
        capacityIndex: Math.min(
          1,
          (135 -
            8 *
              (SETTLEMENT_TIER_META[a.tier].rank +
                SETTLEMENT_TIER_META[b.tier].rank)) /
            100,
        ),
      });
      a.connectedRouteIds.push(id);
      b.connectedRouteIds.push(id);
    }
  }
  return routes;
}

// Both the generator and authoring tools use the same pair router. Hub
// eligibility and range limits apply only to automatic pair selection.
export function routeGeometry(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  env: WorldEnvironment,
  settlements: WorldSettlements,
  planetRadiusKm: number,
  tech: TransitTech,
  a: SettlementRecord,
  b: SettlementRecord,
) {
  const mode = tech.physicsMode;
  if (
    mode === "surface_path" &&
    (geo.isWater[a.cellId] || geo.isWater[b.cellId])
  )
    return null;
  const start = a.cellId,
    goal = b.cellId;
  let path: number[] | null = [start, goal];
  if (
    mode === "surface_path" ||
    mode === "liquid_path" ||
    mode === "aero_corridor"
  ) {
    path = aStarPath(mesh, start, goal, (from, to, step) => {
      const hazard = env.hazardIntensity[to];
      if (mode === "aero_corridor") {
        if (to !== goal && hazard >= 0.8) return Infinity;
        return step * (1 + hazard ** 4 * 5);
      }
      if (mode === "liquid_path") {
        if (to === goal && (geo.isWater[from] === 1 || geo.isWater[to] === 1))
          return step;
        if (geo.isWater[to] !== 1) return Infinity;
        return (
          step * (1 + (geo.elevation[to] < -3500 ? 0.35 : 0) + hazard * 1.4)
        );
      }
      if (geo.isWater[to]) return Infinity;
      const terrain =
        BIOME_CATALOG[env.biomeId[to]].travelCost +
        geo.slope[to] * 5.2 +
        Math.max(0, geo.elevation[to]) / 5000;
      return (
        step *
        Math.max(
          1,
          terrain + hazard * 2.1 - settlements.cellUrbanDensity[to] * 0.25,
        )
      );
    });
  }
  if (!path || path.length < 2) return null;
  const distanceKm =
    mode === "instant_link" || mode === "orbital_arc"
      ? Math.round(
          haversineKm(
            mesh.lat[start],
            mesh.lon[start],
            mesh.lat[goal],
            mesh.lon[goal],
            planetRadiusKm,
          ),
        )
      : pathLengthKm(mesh, path, planetRadiusKm);
  return { cellPath: path, distanceKm };
}

export function routePair(
  w: WorldState,
  tech: TransitTech,
  a: SettlementRecord,
  b: SettlementRecord,
) {
  return routeGeometry(
    w.mesh,
    w.geophysics,
    w.environment,
    w.settlements,
    w.meta.planetRadiusKm,
    tech,
    a,
    b,
  );
}

export function indexRoutes(w: WorldState, routes: TransitRoute[]) {
  const nodes = w.settlements.list;
  const codes = buildSettlementCodes(nodes);
  const prefixes = new Map(
    w.networks.transitTechs.map((t) => [t.id, t.prefix]),
  );
  for (const s of nodes) s.connectedRouteIds = [];
  w.networks.routes = routes.map((r, id) => {
    const { fromSettlementId: a, toSettlementId: b } = r;
    cityById(w.settlements, a)!.connectedRouteIds.push(id);
    cityById(w.settlements, b)!.connectedRouteIds.push(id);
    const name = `${prefixes.get(r.techId)}-${String(id + 1).padStart(2, "0")} ${codes.get(a)}–${codes.get(b)}`;
    return id === r.id && name === r.name ? r : { ...r, id, name };
  });
  w.meta.stats.routeCount = routes.length;
}

/** Keep authored links even when a strait breaks a rail line. A disrupted
 * link has no drawable geometry until a later edit makes it feasible again. */
export function refreshPaths(w: WorldState, changedCity?: number) {
  const { networks, settlements, geophysics: g, environment: env } = w;
  const techs = new Map(networks.transitTechs.map((t) => [t.id, t]));
  const refresh = (r: TransitRoute) => {
    const tech = techs.get(r.techId)!;
    const a = cityById(settlements, r.fromSettlementId)!,
      b = cityById(settlements, r.toSettlementId)!;
    if (changedCity !== undefined) {
      if (a.id !== changedCity && b.id !== changedCity) return r;
    } else if (!r.disrupted) {
      const invalid = r.cellPath.some((c, i, path) => {
        if (tech.physicsMode === "surface_path") return !!g.isWater[c];
        if (!i || i === path.length - 1) return false;
        if (tech.physicsMode === "liquid_path") return g.isWater[c] !== 1;
        return (
          tech.physicsMode === "aero_corridor" && env.hazardIntensity[c] >= 0.8
        );
      });
      if (
        !invalid &&
        !(
          tech.physicsMode === "liquid_path" &&
          r.cellPath.length === 2 &&
          !g.isWater[a.cellId] &&
          !g.isWater[b.cellId]
        )
      )
        return r;
    }
    const geometry = routePair(w, tech, a, b);
    return geometry
      ? { ...r, ...geometry, disrupted: false }
      : { ...r, cellPath: [], distanceKm: 0, disrupted: true };
  };
  networks.routes = networks.routes.map(refresh);
  for (const [id, routes] of Object.entries(networks.parkedRoutes ?? {}))
    networks.parkedRoutes![id] = routes.map(refresh);
}
