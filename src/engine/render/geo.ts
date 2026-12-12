// Cartographic geometry toolkit: organic boundary smoothing, spline rivers,
// variable-width ribbons and deterministic urban speck sampling.

export interface BBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function polylineBBox(pts: number[]): BBox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i];
    const y = pts[i + 1];
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

export function bboxOverlaps(a: BBox, b: BBox, pad = 0): boolean {
  return !(a.x1 + pad < b.x0 || a.x0 - pad > b.x1 || a.y1 + pad < b.y0 || a.y0 - pad > b.y1);
}

export function isClosed(pts: number[], tolerance = 0.35): boolean {
  if (pts.length < 6) return false;
  const dx = pts[0] - pts[pts.length - 2];
  const dy = pts[1] - pts[pts.length - 1];
  return Math.hypot(dx, dy) <= tolerance;
}

/** One pass of Chaikin corner cutting. */
export function chaikin(pts: number[], closed: boolean, iterations = 1): number[] {
  let src = pts;
  if (src.length < 6) return src;
  const isClosedChain = closed;
  for (let it = 0; it < iterations; it++) {
    const out: number[] = [];
    const n = src.length >> 1;
    if (!isClosedChain) out.push(src[0], src[1]);
    const segments = isClosedChain ? n : n - 1;
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % n;
      const ax = src[i * 2];
      const ay = src[i * 2 + 1];
      const bx = src[j * 2];
      const by = src[j * 2 + 1];
      out.push(ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25);
      out.push(ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75);
    }
    if (!isClosedChain) out.push(src[(n - 1) * 2], src[(n - 1) * 2 + 1]);
    src = out;
    if (src.length > 12000) break;
  }
  return src;
}

/** Deterministic midpoint fractal jitter along segment normals, scaled to local edge length. */
export function fractalJitter(
  pts: number[],
  closed: boolean,
  random: () => number,
  amplitudeNorm = 0.22,
  depth = 2
): number[] {
  if (pts.length < 6) return pts;
  let src = pts;
  const closedChain = closed;

  for (let d = 0; d < depth; d++) {
    const out: number[] = [];
    const n = src.length >> 1;
    if (!closedChain) out.push(src[0], src[1]);
    const segments = closedChain ? n : n - 1;
    const ampScale = amplitudeNorm / Math.pow(2, d);
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % n;
      const ax = src[i * 2];
      const ay = src[i * 2 + 1];
      const bx = src[j * 2];
      const by = src[j * 2 + 1];
      out.push(ax, ay);
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len > 0.6) {
        // Two-scale jitter: broad wobble + fine crenulation
        const nx = -dy / len;
        const ny = dx / len;
        const off = (random() - 0.5) * 2 * (ampScale * len + 0.28);
        const fine = (random() - 0.5) * 2 * 0.22;
        out.push(
          (ax + bx) * 0.5 + nx * (off + fine),
          (ay + by) * 0.5 + ny * (off + fine)
        );
      }
    }
    if (!closedChain) out.push(src[(n - 1) * 2], src[(n - 1) * 2 + 1]);
    src = out;
    if (src.length > 16000) break;
  }
  return src;
}

/** Chaikin + seeded fractal midpoint jitter, used for coastlines, lake shores and borders. */
export function smoothOrganic(
  pts: number[],
  closed: boolean,
  random: () => number,
  jitterNorm = 0.2
): number[] {
  if (pts.length < 4) return pts;
  let out = chaikin(pts, closed, 1);
  out = fractalJitter(out, closed, random, jitterNorm, 2);
  out = chaikin(out, closed, 1);
  return out;
}

/** Catmull–Rom spline resampling for rivers and transit lines. */
export function catmullRom(pts: number[], samplesPerSegment = 5, closed = false): number[] {
  const n = pts.length >> 1;
  if (n < 3) return pts;
  const out: number[] = [];
  const get = (idx: number): [number, number] => {
    let k = idx;
    if (closed) k = ((k % n) + n) % n;
    else k = Math.max(0, Math.min(n - 1, k));
    return [pts[k * 2], pts[k * 2 + 1]];
  };

  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push(x, y);
    }
  }
  const last = closed ? get(0) : get(n - 1);
  out.push(last[0], last[1]);
  return out;
}

export function buildPolygonPath(pts: number[]): Path2D {
  const path = new Path2D();
  if (pts.length < 4) return path;
  path.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1]);
  path.closePath();
  return path;
}

export function buildStrokePath(pts: number[], closed = false): Path2D {
  const path = new Path2D();
  if (pts.length < 2) return path;
  path.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1]);
  if (closed) path.closePath();
  return path;
}

/**
 * Close open boundary chains along un-jittered map perimeter segments so that
 * border-touching landmasses and lakes form complete rings flush with [0,0,w,h].
 */
export function closeChainsAlongPerimeter(
  chains: number[][],
  closedFlags: boolean[],
  perimeterSegs: Array<[number, number, number, number]>
): number[][] {
  const closedRings: number[][] = [];
  const items: number[][] = [];

  for (let i = 0; i < chains.length; i++) {
    const pts = chains[i];
    if (pts.length < 4) continue;
    if (closedFlags[i]) {
      closedRings.push(pts);
    } else {
      items.push(pts);
    }
  }

  for (const [ax, ay, bx, by] of perimeterSegs) {
    items.push([ax, ay, bx, by]);
  }

  if (items.length === 0) return closedRings;

  const keyOf = (x: number, y: number) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  const adj = new Map<string, number[]>();
  const addAdj = (k: string, idx: number) => {
    const list = adj.get(k);
    if (list) list.push(idx);
    else adj.set(k, [idx]);
  };

  for (let i = 0; i < items.length; i++) {
    const pts = items[i];
    addAdj(keyOf(pts[0], pts[1]), i);
    addAdj(keyOf(pts[pts.length - 2], pts[pts.length - 1]), i);
  }

  const used = new Uint8Array(items.length);
  for (let i = 0; i < items.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const first = items[i];
    const ring: number[] = first.slice();
    const firstKey = keyOf(ring[0], ring[1]);
    let currKey = keyOf(ring[ring.length - 2], ring[ring.length - 1]);

    while (currKey !== firstKey) {
      const list = adj.get(currKey);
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
      const np = items[nextIdx];
      if (keyOf(np[0], np[1]) === currKey) {
        for (let k = 2; k < np.length; k += 2) {
          ring.push(np[k], np[k + 1]);
        }
        currKey = keyOf(np[np.length - 2], np[np.length - 1]);
      } else {
        for (let k = np.length - 4; k >= 0; k -= 2) {
          ring.push(np[k], np[k + 1]);
        }
        currKey = keyOf(np[0], np[1]);
      }
    }

    if (ring.length >= 6) {
      closedRings.push(ring);
    }
  }

  return closedRings;
}

/** Build a variable-width river ribbon polygon following the polyline. */
export function buildRibbonPath(pts: number[], widths: number[]): Path2D {
  const n = pts.length >> 1;
  const path = new Path2D();
  if (n < 2 || widths.length < 2) return path;

  const left: Array<[number, number]> = [];
  const right: Array<[number, number]> = [];

  for (let i = 0; i < n; i++) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(n - 1, i + 1);
    const dx = pts[next * 2] - pts[prev * 2];
    const dy = pts[next * 2 + 1] - pts[prev * 2 + 1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const w = Math.max(0.12, widths[Math.min(widths.length - 1, i)] * 0.5);
    const x = pts[i * 2];
    const y = pts[i * 2 + 1];
    left.push([x + nx * w, y + ny * w]);
    right.push([x - nx * w, y - ny * w]);
  }

  path.moveTo(left[0][0], left[0][1]);
  for (let i = 1; i < left.length; i++) path.lineTo(left[i][0], left[i][1]);
  // Rounded mouth cap
  const lastL = left[left.length - 1];
  const lastR = right[right.length - 1];
  path.quadraticCurveTo(
    (lastL[0] + lastR[0]) * 0.5,
    (lastL[1] + lastR[1]) * 0.5,
    lastR[0],
    lastR[1]
  );
  for (let i = right.length - 2; i >= 0; i--) path.lineTo(right[i][0], right[i][1]);
  path.quadraticCurveTo((right[0][0] + left[0][0]) * 0.5, (right[0][1] + left[0][1]) * 0.5, left[0][0], left[0][1]);
  path.closePath();
  return path;
}

/** Deterministic 32-bit hash → [0,1) used for stable speck placement without storage. */
export function hash01(a: number): number {
  let x = a | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
