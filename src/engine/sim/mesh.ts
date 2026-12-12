import Delaunator from "delaunator";
import {
  clipPolygonToRect,
  Point2D,
  polygonArea2D,
  worldUnitsToKm,
} from "../math/geometry";
import { SeededRNG } from "../math/rng";
import { RegionBounds, WorldMesh } from "../types";

export const WORLD_WIDTH = 2000;
export const WORLD_HEIGHT = 1000;

function triangleCircumcenter(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): [number, number] {
  const ad = ax * ax + ay * ay;
  const bd = bx * bx + by * by;
  const cd = cx * cx + cy * cy;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) {
    return [(ax + bx + cx) / 3, (ay + by + cy) / 3];
  }
  const ux = (ad * (by - cy) + bd * (cy - ay) + cd * (ay - by)) / d;
  const uy = (ad * (cx - bx) + bd * (ax - cx) + cd * (bx - ax)) / d;
  return [ux, uy];
}

export function buildVoronoiMesh(
  targetCells: number,
  planetRadiusKm: number,
  rng: SeededRNG,
  region?: { bounds: RegionBounds; pins: [number, number][] },
): WorldMesh {
  const bounds = region?.bounds;
  const spanX = bounds ? bounds.maxX - bounds.minX : WORLD_WIDTH;
  const spanY = bounds ? bounds.maxY - bounds.minY : WORLD_HEIGHT;
  const zoom = Math.min(WORLD_WIDTH / spanX, 1800 / spanY);
  const width = spanX * zoom,
    height = spanY * zoom;
  const projectionWidth = WORLD_WIDTH * zoom;
  const clampedTarget = Math.max(
    4000,
    Math.min(22000, Math.round(targetCells)),
  );

  // Aspect-preserving jittered grid for organic, evenly-sized Voronoi cells
  const aspect = width / height;
  // Very tall or thin crops still need a usable cell budget. Aspect outside
  // [1/6, 6] keeps roughly ±300 cells of slivers at the frame instead of
  // inflating the whole document to 80k samples.
  const densityAspect = Math.min(6, Math.max(1 / 6, aspect));
  const rows = Math.max(
    region ? 2 : 40,
    Math.round(Math.sqrt(clampedTarget / densityAspect)),
  );
  const cols = region
    ? Math.round(clampedTarget / rows)
    : Math.max(80, Math.round(rows * aspect));
  const spacingX = width / cols;
  const spacingY = height / rows;
  const jitterX = spacingX * 0.42;
  const jitterY = spacingY * 0.42;

  const ptsX: number[] = [];
  const ptsY: number[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const bx = (c + 0.5) * spacingX;
      const by = (r + 0.5) * spacingY;
      const x = Math.max(
        0.5,
        Math.min(width - 0.5, bx + rng.range(-jitterX, jitterX)),
      );
      const y = Math.max(
        0.5,
        Math.min(height - 0.5, by + rng.range(-jitterY, jitterY)),
      );
      ptsX.push(x);
      ptsY.push(y);
    }
  }

  const cellCount = ptsX.length;

  // Pin city sites before triangulation, not by snapping their screen markers
  // afterwards. Even two nearby authored cities must own distinct cells.
  if (region) {
    const taken = new Set<number>();
    for (const [px, py] of region.pins) {
      const x = (px - region.bounds.minX) * zoom,
        y = (py - region.bounds.minY) * zoom;
      let best = -1,
        distance = Infinity;
      for (let c = 0; c < cellCount; c++) {
        const d = (ptsX[c] - x) ** 2 + (ptsY[c] - y) ** 2;
        if (d < distance && !taken.has(c)) {
          best = c;
          distance = d;
        }
      }
      taken.add(best);
      ptsX[best] = x;
      ptsY[best] = y;
    }
  }

  // Add exterior guard ring points so all interior Voronoi cells are closed and well-shaped
  const pad = Math.max(spacingX, spacingY) * 1.6;
  const guardStepX = spacingX * 1.8;
  const guardStepY = spacingY * 1.8;
  for (let x = -pad; x <= width + pad; x += guardStepX) {
    ptsX.push(x, x);
    ptsY.push(-pad, height + pad);
  }
  for (let y = 0; y <= height; y += guardStepY) {
    ptsX.push(-pad, width + pad);
    ptsY.push(y, y);
  }

  const totalPts = ptsX.length;
  const coords = new Float64Array(totalPts * 2);
  for (let i = 0; i < totalPts; i++) {
    coords[i * 2] = ptsX[i];
    coords[i * 2 + 1] = ptsY[i];
  }

  const delaunay = new Delaunator(coords);
  const { triangles, halfedges } = delaunay;
  const numTriangles = triangles.length / 3;

  // Compute triangle circumcenters (Voronoi vertices)
  const triCX = new Float32Array(numTriangles);
  const triCY = new Float32Array(numTriangles);
  for (let t = 0; t < numTriangles; t++) {
    const a = triangles[t * 3];
    const b = triangles[t * 3 + 1];
    const c = triangles[t * 3 + 2];
    const [ux, uy] = triangleCircumcenter(
      coords[a * 2],
      coords[a * 2 + 1],
      coords[b * 2],
      coords[b * 2 + 1],
      coords[c * 2],
      coords[c * 2 + 1],
    );
    triCX[t] = ux;
    triCY[t] = uy;
  }

  // Map each point to one incoming halfedge for fast Voronoi fan traversal
  const inedge = new Int32Array(totalPts).fill(-1);
  for (let e = 0; e < triangles.length; e++) {
    const endpoint = triangles[e % 3 === 2 ? e - 2 : e + 1];
    if (inedge[endpoint] === -1 || halfedges[e] === -1) {
      inedge[endpoint] = e;
    }
  }

  // Shared vertex pool with quantized deduplication so adjacent polygons share exact vertex IDs
  const vertPool: number[] = [];
  const vertMap = new Map<string, number>();
  const getOrAddVertex = (x: number, y: number): number => {
    const rx = x >= width - 1e-6 ? width : Math.round(x * 20) / 20;
    const ry = y >= height - 1e-6 ? height : Math.round(y * 20) / 20;
    const key = `${rx},${ry}`;
    const existing = vertMap.get(key);
    if (existing !== undefined) return existing;
    const idx = vertPool.length >> 1;
    vertPool.push(rx, ry);
    vertMap.set(key, idx);
    return idx;
  };

  const centroids = new Float32Array(cellCount * 2);
  const lat = new Float32Array(cellCount);
  const lon = new Float32Array(cellCount);
  const cellVertices: number[][] = new Array(cellCount);
  const neighbors: number[][] = new Array(cellCount);
  const edgeLengthsKm: number[][] = new Array(cellCount);
  const cellAreaKm2 = new Float32Array(cellCount);
  const isBorder = new Uint8Array(cellCount);

  const kmPerUnitY = (Math.PI * planetRadiusKm) / (projectionWidth / 2);

  for (let p = 0; p < cellCount; p++) {
    const px = ptsX[p];
    const py = ptsY[p];
    centroids[p * 2] = px;
    centroids[p * 2 + 1] = py;
    const pLat = (bounds?.maxLat ?? 90) - (py / projectionWidth) * 360;
    const pLon = (px / projectionWidth) * 360 + (bounds?.minLon ?? -180);
    lat[p] = pLat;
    lon[p] = pLon;

    const start = inedge[p];
    const rawPoly: Point2D[] = [];
    const nbrs: number[] = [];
    const nbrEdgeWorld: Array<[number, number, number, number]> = [];
    let touchesEdge = false;

    if (start !== -1) {
      let e = start;
      let guard = 0;
      do {
        const t = Math.floor(e / 3);
        const vx = triCX[t];
        const vy = triCY[t];
        rawPoly.push({ x: vx, y: vy });

        const opp = halfedges[e];
        const neighborPt = triangles[e];
        if (neighborPt < cellCount) {
          nbrs.push(neighborPt);
          if (opp !== -1) {
            const t2 = Math.floor(opp / 3);
            nbrEdgeWorld.push([vx, vy, triCX[t2], triCY[t2]]);
          } else {
            nbrEdgeWorld.push([vx, vy, vx, vy]);
          }
        } else {
          touchesEdge = true;
        }

        const outgoing = e % 3 === 2 ? e - 2 : e + 1;
        e = halfedges[outgoing];
        guard++;
      } while (e !== -1 && e !== start && guard < 40);
    }

    const clipped = clipPolygonToRect(rawPoly, width, height);
    const vIdx: number[] = [];
    for (let i = 0; i < clipped.length; i++) {
      const pt = clipped[i];
      if (
        pt.x <= 0.1 ||
        pt.x >= width - 0.1 ||
        pt.y <= 0.1 ||
        pt.y >= height - 0.1
      ) {
        touchesEdge = true;
      }
      const id = getOrAddVertex(pt.x, pt.y);
      if (vIdx.length === 0 || vIdx[vIdx.length - 1] !== id) {
        vIdx.push(id);
      }
    }
    if (vIdx.length > 1 && vIdx[0] === vIdx[vIdx.length - 1]) vIdx.pop();

    cellVertices[p] = vIdx;
    neighbors[p] = nbrs;
    isBorder[p] = touchesEdge ? 1 : 0;

    const cosLat = Math.max(
      region ? 0 : 0.22,
      Math.cos((pLat * Math.PI) / 180),
    );
    const areaUnits = polygonArea2D(clipped);
    cellAreaKm2[p] = Math.max(
      region ? 0 : 1,
      areaUnits * kmPerUnitY * kmPerUnitY * cosLat,
    );

    const lens: number[] = new Array(nbrs.length);
    for (let i = 0; i < nbrs.length; i++) {
      const [ax, ay, bx, by] = nbrEdgeWorld[i];
      lens[i] = Math.max(
        region ? 0 : 0.5,
        worldUnitsToKm(bx - ax, by - ay, projectionWidth, pLat, planetRadiusKm),
      );
    }
    edgeLengthsKm[p] = lens;
  }

  return {
    cellCount,
    projectionWidth,
    width,
    height,
    centroids,
    lat,
    lon,
    vertices: new Float32Array(vertPool),
    cellVertices,
    neighbors,
    edgeLengthsKm,
    cellAreaKm2,
    isBorder,
    isCoastal: new Uint8Array(cellCount),
    landmassId: new Int32Array(cellCount).fill(-1),
    landmasses: [],
  };
}

/** Find the shared Voronoi edge [ax, ay, bx, by] between two adjacent cells, or null if none. */
export function findSharedEdge(
  mesh: WorldMesh,
  cellA: number,
  cellB: number,
): [number, number, number, number] | null {
  const va = mesh.cellVertices[cellA];
  const vb = mesh.cellVertices[cellB];
  if (!va || !vb || va.length < 2 || vb.length < 2) return null;

  const shared: number[] = [];
  for (let i = 0; i < va.length; i++) {
    const id = va[i];
    for (let j = 0; j < vb.length; j++) {
      if (vb[j] === id) {
        shared.push(id);
        break;
      }
    }
  }
  if (shared.length >= 2) {
    const i0 = shared[0] * 2;
    const i1 = shared[1] * 2;
    return [
      mesh.vertices[i0],
      mesh.vertices[i0 + 1],
      mesh.vertices[i1],
      mesh.vertices[i1 + 1],
    ];
  }
  return null;
}

/** Fast uniform-grid spatial index for O(1) hover/click Voronoi cell lookup */
export class SpatialIndex {
  private cols: number;
  private rows: number;
  private cellW: number;
  private cellH: number;
  private buckets: number[][];
  private mesh: WorldMesh;

  constructor(mesh: WorldMesh) {
    this.mesh = mesh;
    this.cols = 100;
    this.rows = 50;
    if (mesh.projectionWidth !== mesh.width || mesh.height !== 1000) {
      this.cols = Math.max(
        1,
        Math.round(Math.sqrt((mesh.cellCount * mesh.width) / mesh.height) / 2),
      );
      this.rows = Math.max(1, Math.round(mesh.cellCount / this.cols / 4));
    }
    this.cellW = mesh.width / this.cols;
    this.cellH = mesh.height / this.rows;
    this.buckets = Array.from({ length: this.cols * this.rows }, () => []);

    for (let i = 0; i < mesh.cellCount; i++) {
      const x = mesh.centroids[i * 2];
      const y = mesh.centroids[i * 2 + 1];
      const c = Math.max(
        0,
        Math.min(this.cols - 1, Math.floor(x / this.cellW)),
      );
      const r = Math.max(
        0,
        Math.min(this.rows - 1, Math.floor(y / this.cellH)),
      );
      this.buckets[r * this.cols + c].push(i);
    }
  }

  findCell(x: number, y: number): number {
    if (x < 0 || y < 0 || x > this.mesh.width || y > this.mesh.height)
      return -1;
    const c0 = Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cellW)));
    const r0 = Math.max(0, Math.min(this.rows - 1, Math.floor(y / this.cellH)));

    let bestId = -1;
    let bestDist = Infinity;

    for (let dr = -1; dr <= 1; dr++) {
      const r = r0 + dr;
      if (r < 0 || r >= this.rows) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const c = c0 + dc;
        if (c < 0 || c >= this.cols) continue;
        const bucket = this.buckets[r * this.cols + c];
        for (let i = 0; i < bucket.length; i++) {
          const id = bucket[i];
          const dx = this.mesh.centroids[id * 2] - x;
          const dy = this.mesh.centroids[id * 2 + 1] - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDist) {
            bestDist = d2;
            bestId = id;
          }
        }
      }
    }

    // Refine with 1-step neighbor walk for exact Voronoi cell membership
    if (bestId !== -1) {
      let improved = true;
      let guard = 0;
      while (improved && guard++ < 8) {
        improved = false;
        const nbrs = this.mesh.neighbors[bestId];
        for (let i = 0; i < nbrs.length; i++) {
          const nb = nbrs[i];
          const dx = this.mesh.centroids[nb * 2] - x;
          const dy = this.mesh.centroids[nb * 2 + 1] - y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDist) {
            bestDist = d2;
            bestId = nb;
            improved = true;
          }
        }
      }
    }
    return bestId;
  }
}
