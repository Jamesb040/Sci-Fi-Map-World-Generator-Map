import { CardinalDir } from '../types';

export interface Point2D {
  x: number;
  y: number;
}

/** Sutherland-Hodgman polygon clip against axis-aligned rectangle [0, w] x [0, h] */
export function clipPolygonToRect(poly: Point2D[], w: number, h: number): Point2D[] {
  let out = poly;
  if (out.length === 0) return out;

  const clipEdge = (
    pts: Point2D[],
    inside: (p: Point2D) => boolean,
    intersect: (a: Point2D, b: Point2D) => Point2D
  ): Point2D[] => {
    if (pts.length === 0) return pts;
    const res: Point2D[] = [];
    let prev = pts[pts.length - 1];
    let prevIn = inside(prev);
    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      const currIn = inside(curr);
      if (currIn) {
        if (!prevIn) res.push(intersect(prev, curr));
        res.push(curr);
      } else if (prevIn) {
        res.push(intersect(prev, curr));
      }
      prev = curr;
      prevIn = currIn;
    }
    return res;
  };

  out = clipEdge(
    out,
    (p) => p.x >= 0,
    (a, b) => ({ x: 0, y: a.y + ((b.y - a.y) * (0 - a.x)) / (b.x - a.x || 1e-9) })
  );
  out = clipEdge(
    out,
    (p) => p.x <= w,
    (a, b) => ({ x: w, y: a.y + ((b.y - a.y) * (w - a.x)) / (b.x - a.x || 1e-9) })
  );
  out = clipEdge(
    out,
    (p) => p.y >= 0,
    (a, b) => ({ x: a.x + ((b.x - a.x) * (0 - a.y)) / (b.y - a.y || 1e-9), y: 0 })
  );
  out = clipEdge(
    out,
    (p) => p.y <= h,
    (a, b) => ({ x: a.x + ((b.x - a.x) * (h - a.y)) / (b.y - a.y || 1e-9), y: h })
  );

  // Deduplicate nearly coincident consecutive points (preserve distinct Voronoi vertices)
  if (out.length > 2) {
    const clean: Point2D[] = [];
    for (let i = 0; i < out.length; i++) {
      const p = out[i];
      const prev = clean[clean.length - 1];
      if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) {
        clean.push(p);
      }
    }
    if (clean.length > 2) {
      const first = clean[0];
      const last = clean[clean.length - 1];
      if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-4) clean.pop();
    }
    return clean;
  }
  return out;
}

export function polygonArea2D(pts: Point2D[]): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

/** Compass bearing in degrees [0, 360) from (x1,y1) to (x2,y2), where -Y is North (0°), +X is East (90°). */
export function bearingDeg(x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y1 - y2; // invert screen Y so North is positive
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function bearingToCardinal(deg: number): CardinalDir {
  const dirs: CardinalDir[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

export function angleDiffDeg(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number, radiusKm: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * radiusKm * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function worldUnitsToKm(dx: number, dy: number, width: number, latDeg: number, radiusKm: number): number {
  const kmPerUnitY = (Math.PI * radiusKm) / (width * 0.5);
  const cosLat = Math.max(0.25, Math.cos((latDeg * Math.PI) / 180));
  const kmPerUnitX = kmPerUnitY * cosLat;
  return Math.hypot(dx * kmPerUnitX, dy * kmPerUnitY);
}

/** Stitch unordered segment pairs [[ax,ay,bx,by], ...] into continuous polylines for smooth rendering */
export function stitchSegments(segments: Array<[number, number, number, number]>): number[][] {
  if (segments.length === 0) return [];
  const keyOf = (x: number, y: number) => `${Math.round(x * 10)},${Math.round(y * 10)}`;

  const adj = new Map<string, number[]>();
  const addAdj = (k: string, idx: number) => {
    const list = adj.get(k);
    if (list) list.push(idx);
    else adj.set(k, [idx]);
  };

  for (let i = 0; i < segments.length; i++) {
    const [ax, ay, bx, by] = segments[i];
    addAdj(keyOf(ax, ay), i);
    addAdj(keyOf(bx, by), i);
  }

  const used = new Uint8Array(segments.length);
  const chains: number[][] = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const [ax, ay, bx, by] = segments[i];
    const forward: number[] = [ax, ay, bx, by];
    const backward: number[] = [];

    // Extend forward
    let cx = bx;
    let cy = by;
    while (true) {
      const k = keyOf(cx, cy);
      const list = adj.get(k);
      if (!list) break;
      let nextIdx = -1;
      for (let j = 0; j < list.length; j++) {
        if (!used[list[j]]) {
          nextIdx = list[j];
          break;
        }
      }
      if (nextIdx === -1) break;
      used[nextIdx] = 1;
      const s = segments[nextIdx];
      if (keyOf(s[0], s[1]) === k) {
        cx = s[2];
        cy = s[3];
      } else {
        cx = s[0];
        cy = s[1];
      }
      forward.push(cx, cy);
    }

    // Extend backward
    cx = ax;
    cy = ay;
    while (true) {
      const k = keyOf(cx, cy);
      const list = adj.get(k);
      if (!list) break;
      let nextIdx = -1;
      for (let j = 0; j < list.length; j++) {
        if (!used[list[j]]) {
          nextIdx = list[j];
          break;
        }
      }
      if (nextIdx === -1) break;
      used[nextIdx] = 1;
      const s = segments[nextIdx];
      if (keyOf(s[0], s[1]) === k) {
        cx = s[2];
        cy = s[3];
      } else {
        cx = s[0];
        cy = s[1];
      }
      backward.push(cx, cy);
    }

    if (backward.length > 0) {
      const full: number[] = [];
      for (let j = backward.length - 2; j >= 0; j -= 2) {
        full.push(backward[j], backward[j + 1]);
      }
      for (let j = 0; j < forward.length; j++) full.push(forward[j]);
      chains.push(full);
    } else {
      chains.push(forward);
    }
  }

  return chains;
}
