import {
  cityById,
  type BoundaryExit,
  type WorldState,
  type TransitRoute,
  type TransitTech,
} from "../types";
import { indexRoutes, routePair } from "../sim/networks";
import { clip, inside, local, point } from "./projection";

function exitPoint(
  parent: WorldState,
  w: WorldState,
  r: TransitRoute,
  from: number,
  to: number,
) {
  const b = w.meta.regionBounds!;
  const cells =
    r.fromSettlementId === from ? r.cellPath : [...r.cellPath].reverse();
  const line = cells.length
    ? cells
    : [
        cityById(parent.settlements, from)!.cellId,
        cityById(parent.settlements, to)!.cellId,
      ];
  for (let i = 1; i < line.length; i++) {
    const a = point(parent.mesh, line[i - 1]),
      z = point(parent.mesh, line[i]);
    if (inside(b, z)) continue;
    const hit = clip(b, a, z);
    if (!hit) break;
    const [x, y] = local(w.mesh, b, hit[1]);
    // Snap floating point intersections to the exact frame coordinate.
    return {
      x: x < 1e-6 ? 0 : x > w.mesh.width - 1e-6 ? w.mesh.width : x,
      y: y < 1e-6 ? 0 : y > w.mesh.height - 1e-6 ? w.mesh.height : y,
    };
  }
  throw Error("Route has no regional boundary crossing.");
}

function exitPath(w: WorldState, exit: BoundaryExit, tech: TransitTech) {
  const s = cityById(w.settlements, exit.fromSettlementId)!;
  const { mesh: m, geophysics: g } = w;
  // Point-to-point jumps and orbital arcs leave from their city; surface
  // and air links must still reach a legal frame cell.
  if (tech.physicsMode === "instant_link") return [s.cellId];
  const candidates: number[] = [];
  for (let c = 0; c < m.cellCount; c++) {
    if (!m.isBorder[c]) continue;
    if (tech.physicsMode === "surface_path" && g.isWater[c]) continue;
    if (tech.physicsMode === "liquid_path" && g.isWater[c] !== 1) continue;
    candidates.push(c);
  }
  const dist = (c: number) =>
    Math.hypot(m.centroids[c * 2] - exit.x, m.centroids[c * 2 + 1] - exit.y);
  candidates.sort((a, b) => dist(a) - dist(b));
  for (const c of candidates.slice(0, 8)) {
    if (c === s.cellId) return [c];
    const path = routePair(w, tech, s, { ...s, cellId: c });
    if (path) return path.cellPath;
  }
  return [];
}

export function refreshExits(w: WorldState, cityId?: number) {
  if (!w.networks.boundaryExits.length) return;
  const techs = new Map(w.networks.transitTechs.map((t) => [t.id, t]));
  w.networks.boundaryExits = w.networks.boundaryExits.map((e) => {
    if (cityId !== undefined && e.fromSettlementId !== cityId) return e;
    return { ...e, cellPath: exitPath(w, e, techs.get(e.techId)!) };
  });
}

export function inheritTransit(parent: WorldState, w: WorldState) {
  const {
    networks: n,
    settlements: { list },
    mesh,
  } = w;
  const techs = new Map(n.transitTechs.map((t) => [t.id, t]));
  const hubs = list.filter((s) => !s.isRegionalDetail);
  const byId = new Map(hubs.map((s) => [s.id, s]));
  const inherit = (routes: TransitRoute[]) => {
    const result: TransitRoute[] = [];
    for (const r of routes) {
      const a = byId.get(r.fromSettlementId),
        b = byId.get(r.toSettlementId);
      if (!a && !b) continue;
      if (a && b) {
        const geometry = routePair(w, techs.get(r.techId)!, a, b);
        result.push(
          geometry
            ? { ...r, ...geometry, disrupted: false }
            : { ...r, cellPath: [], distanceKm: 0, disrupted: true },
        );
      } else {
        const start = (a ?? b)!;
        const other = cityById(
          parent.settlements,
          a ? r.toSettlementId : r.fromSettlementId,
        )!;
        n.boundaryExits.push({
          parentRouteId: r.id,
          techId: r.techId,
          isManual: r.isManual,
          fromSettlementId: start.id,
          destinationSettlementId: other.id,
          destinationName: other.name,
          destinationTier: other.tier,
          distanceKm: r.distanceKm,
          ...exitPoint(parent, w, r, start.id, other.id),
          cellPath: [],
        });
      }
    }
    return result;
  };
  const routes = inherit(parent.networks.routes);
  n.parkedRoutes = Object.fromEntries(
    Object.entries(parent.networks.parkedRoutes ?? {}).map(([id, rs]) => [
      id,
      inherit(rs),
    ]),
  );
  refreshExits(w);
  const localTechs = n.transitTechs.filter(
    (t) =>
      t.enabled &&
      (t.physicsMode === "surface_path" || t.physicsMode === "aero_corridor"),
  );
  for (const town of list.filter((s) => s.isRegionalDetail)) {
    const [x, y] = point(mesh, town.cellId);
    const distance = (c: number) =>
      Math.hypot(mesh.centroids[c * 2] - x, mesh.centroids[c * 2 + 1] - y);
    const nearest = hubs
      .slice()
      .sort((a, b) => distance(a.cellId) - distance(b.cellId));
    hub: for (const hub of nearest)
      for (const t of localTechs) {
        if (
          t.physicsMode === "surface_path" &&
          mesh.landmassId[hub.cellId] !== mesh.landmassId[town.cellId]
        )
          continue;
        const geometry = routePair(w, t, town, hub);
        if (!geometry) continue;
        routes.push({
          id: routes.length,
          name: "",
          techId: t.id,
          fromSettlementId: town.id,
          toSettlementId: hub.id,
          isManual: false,
          capacityIndex: 0.25,
          ...geometry,
        });
        break hub;
      }
  }
  indexRoutes(w, routes);
}
