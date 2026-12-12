import type { WorldState } from "../types";
import { findSharedEdge } from "../sim/mesh";

export function frontlines({ mesh, factions, geophysics: g }: WorldState) {
  const edges: {
    relation: "Cold War" | "Rival";
    edge: [number, number, number, number];
  }[] = [];
  for (let c = 0; c < mesh.cellCount; c++) {
    const a = factions.cellFaction[c];
    if (a < 0) continue;
    for (const n of mesh.neighbors[c]) {
      const b = factions.cellFaction[n];
      if (
        n <= c ||
        b < 0 ||
        a === b ||
        (g.isWater[c] && !mesh.isCoastal[c]) ||
        (g.isWater[n] && !mesh.isCoastal[n])
      )
        continue;
      const relation = factions.list[a].relations[b];
      if (relation !== "Cold War" && relation !== "Rival") continue;
      const edge = findSharedEdge(mesh, c, n);
      if (edge) edges.push({ relation, edge });
    }
  }
  return edges;
}
export const inclinations = [0, 33, -52];
export function orbitalStations(w: WorldState) {
  const {
    mesh,
    meta: { regionBounds: b },
  } = w;
  const stations = w.settlements.list
    .filter((s) => s.tier === "Orbital Elevator" || s.tier === "Spaceport")
    .map((s) => ({
      x: mesh.centroids[2 * s.cellId],
      y: mesh.centroids[2 * s.cellId + 1],
      cityId: s.id,
      label:
        s.tier === "Orbital Elevator"
          ? "GEO TETHER"
          : s.isCapital || s.population >= 1000000
            ? "SHIPYARD"
            : "DEFENSE",
    }));
  const tracks = inclinations.map((angle, i) => {
    const points: [number, number][] = [];
    for (let k = 0; k <= 180; k++) {
      const x = (mesh.width * k) / 180,
        lon = (b?.minLon ?? -180) + (x * 360) / mesh.projectionWidth;
      const lat = angle * Math.sin(((lon + i * 60) * Math.PI) / 180),
        y = (((b?.maxLat ?? 90) - lat) * mesh.projectionWidth) / 360;
      points.push([x, y]);
    }
    for (let lon = -165; lon < 180; lon += 30) {
      const x = ((lon - (b?.minLon ?? -180)) * mesh.projectionWidth) / 360;
      const y =
        (((b?.maxLat ?? 90) -
          angle * Math.sin(((lon + i * 60) * Math.PI) / 180)) *
          mesh.projectionWidth) /
        360;
      if (x >= 0 && x <= mesh.width && y >= 0 && y <= mesh.height)
        stations.push({ x, y, cityId: -1, label: "RELAY" });
    }
    return points;
  });
  return { stations, tracks };
}

type Context = CanvasRenderingContext2D;
export function drawOrbit(ctx: Context, w: WorldState, u: number) {
  const { tracks, stations } = orbitalStations(w);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w.mesh.width, w.mesh.height);
  ctx.clip();
  ctx.lineWidth = u;
  ctx.strokeStyle = "#93e8ff88";
  ctx.setLineDash([8 * u, 4 * u, 2 * u, 4 * u]);
  for (const track of tracks) {
    ctx.beginPath();
    for (const [x, y] of track) ctx.lineTo(x, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.font = `600 ${9 * u}px monospace`;
  ctx.textAlign = "center";
  for (const { x, y, label, cityId } of stations) {
    const relay = cityId === -1,
      h = relay ? 0 : label === "GEO TETHER" ? 62 : 36;
    const sy = y + (y > u * (h + 20) ? -h : h) * u;
    ctx.strokeStyle = relay ? "#afefff" : "#ffdb88";
    ctx.fillStyle = "#081522";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, sy);
    ctx.stroke();
    const r = u * (relay ? 2 : 4);
    ctx.fillRect(x - r, sy - r, r * 2, r * 2);
    ctx.strokeRect(x - r, sy - r, r * 2, r * 2);
    if (!relay) {
      ctx.fillStyle = "#ffdb88";
      ctx.fillRect(x - 9 * u, sy - u, 4 * u, 2 * u);
      ctx.fillRect(x + 5 * u, sy - u, 4 * u, 2 * u);
      ctx.strokeStyle = "#09111b";
      ctx.lineWidth = 3 * u;
      ctx.strokeText(label, x, sy - 8 * u);
      ctx.fillText(label, x, sy - 8 * u);
      ctx.lineWidth = u;
    }
  }
  ctx.restore();
}
export function drawExits(
  ctx: Context,
  w: WorldState,
  u: number,
  selected: number | null,
) {
  const { mesh, networks } = w;
  const taken: number[][] = [];
  ctx.save();
  ctx.font = `600 ${10 * u}px monospace`;
  ctx.lineWidth = 1.5 * u;
  const enabled = networks.transitTechs.filter((t) => t.enabled);
  const exits = networks.boundaryExits
    .slice()
    .sort(
      (a, b) =>
        Number(b.fromSettlementId === selected) -
        Number(a.fromSettlementId === selected),
    );
  for (const e of exits) {
    const t = enabled.find((t) => t.id === e.techId);
    if (!t) continue;
    const { x, y } = e;
    ctx.strokeStyle = t.color;
    ctx.setLineDash([4 * u, 3 * u]);
    ctx.beginPath();
    if (t.physicsMode !== "instant_link")
      for (const c of e.cellPath)
        ctx.lineTo(mesh.centroids[2 * c], mesh.centroids[2 * c + 1]);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = t.color;
    ctx.beginPath();
    ctx.arc(x, y, 4 * u, 0, Math.PI * 2);
    ctx.fill();
    const label = `→ ${t.name} to ${e.destinationName}, ${Math.round(e.distanceKm).toLocaleString()} km`;
    const width = ctx.measureText(label).width + 10 * u;
    const left = Math.max(
      0,
      Math.min(
        mesh.width - width,
        x + (x > mesh.width / 2 ? -width - 8 * u : 8 * u),
      ),
    );
    let top = y > mesh.height / 2 ? y - 21 * u : y + 5 * u;
    while (
      taken.some(
        ([l, r, v]) =>
          left < r && left + width > l && Math.abs(top - v) < 17 * u,
      )
    )
      top += y > mesh.height / 2 ? -17 * u : 17 * u;
    if (Math.abs(top - y) > 75 * u) continue;
    taken.push([left, left + width, top]);
    ctx.fillStyle = "#05111def";
    ctx.fillRect(left, top, width, 16 * u);
    ctx.fillStyle = t.color;
    ctx.textAlign = "left";
    ctx.fillText(label, left + 5 * u, top + 11 * u);
  }
  ctx.restore();
}
