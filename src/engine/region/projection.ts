import { clamp } from "../math/noise";
import type { RegionBounds, WorldMesh, WorldState } from "../types";

export type Box = [number, number, number, number];
export type Point = [number, number];
export const point = (m: WorldMesh, c: number): Point => [
  m.centroids[c * 2],
  m.centroids[c * 2 + 1],
];
const DEFAULT_ASPECT = 1.8,
  MIN_SPAN = 520,
  MAX_SPAN = 1300;
const mathmax = Math.max;
/** Fit borders around a landmass without stretching its detail into a strip.
 * The crop keeps the parent's pixels-per-degree in both axes and expands the
 * shorter side over neighbouring ocean. A continent hugging the map seam is
 * slid inward rather than squashed. */
export function landmassBounds({ mesh }: WorldState, id: number): Box {
  let left = mesh.width,
    top = mesh.height,
    right = 0,
    bottom = 0;
  for (let c = 0; c < mesh.cellCount; c++)
    if (mesh.landmassId[c] === id) {
      for (const v of mesh.cellVertices[c]) {
        const x = mesh.vertices[2 * v],
          y = mesh.vertices[2 * v + 1];
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  if (right <= left) throw Error("Landmass not found.");
  const coarse = Math.max(right - left, bottom - top) * 0.075;
  let w = right - left + coarse * 2,
    h = bottom - top + coarse * 2;
  if (w / h < DEFAULT_ASPECT) w = h * DEFAULT_ASPECT;
  else h = w / DEFAULT_ASPECT;
  // A supercontinent can cover most of the map; detail focus must stay regional,
  // so cap the crop and let the mainland fill it.
  const fit = Math.min(1, MAX_SPAN / mathmax(w, h));
  w *= fit;
  h *= fit;
  w = Math.min(mesh.width, Math.max(MIN_SPAN, w));
  h = Math.min(mesh.height, Math.max(MIN_SPAN, h));
  const x0 = clamp((left + right) * 0.5 - w * 0.5, 0, mesh.width - w),
    y0 = clamp((top + bottom) * 0.5 - h * 0.5, 0, mesh.height - h);
  return [x0, y0, x0 + w, y0 + h];
}

export function describeBounds(
  parent: WorldState,
  box: Box,
  parentLandmassName: string | null = null,
): RegionBounds {
  if (parent.meta.scope !== "planet")
    throw Error("Return to the planet before selecting another region.");
  const { width, height } = parent.mesh;
  const minX = clamp(Math.min(box[0], box[2]), 0, width),
    maxX = clamp(Math.max(box[0], box[2]), 0, width);
  const minY = clamp(Math.min(box[1], box[3]), 0, height),
    maxY = clamp(Math.max(box[1], box[3]), 0, height);
  if (!(minX < maxX && minY < maxY))
    throw Error("Select a rectangle on the map.");
  return {
    minX,
    maxX,
    minY,
    maxY,
    minLat: 90 - (maxY / height) * 180,
    maxLat: 90 - (minY / height) * 180,
    minLon: (minX / width) * 360 - 180,
    maxLon: (maxX / width) * 360 - 180,
    parentLandmassName,
    parentWorldSeed: parent.meta.seed,
    parentWorldName: parent.meta.name,
    parentSettlementCount: parent.settlements.list.length,
  };
}
export function inside(b: RegionBounds, [x, y]: Point) {
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}
export function local(m: WorldMesh, b: RegionBounds, [x, y]: Point): Point {
  return [
    clamp(((x - b.minX) / (b.maxX - b.minX)) * m.width, 0, m.width),
    clamp(((y - b.minY) / (b.maxY - b.minY)) * m.height, 0, m.height),
  ];
}
// Slab intersection retains crossings even when both vertices lie outside.
export function clip(
  b: RegionBounds,
  a: Point,
  z: Point,
): [Point, Point] | null {
  let lo = 0,
    hi = 1;
  for (const i of [0, 1] as const) {
    const min = i ? b.minY : b.minX,
      max = i ? b.maxY : b.maxX,
      d = z[i] - a[i];
    if (d === 0) {
      if (a[i] < min || a[i] > max) return null;
      continue;
    }
    const p = (min - a[i]) / d,
      q = (max - a[i]) / d;
    lo = Math.max(lo, Math.min(p, q));
    hi = Math.min(hi, Math.max(p, q));
    if (hi < lo) return null;
  }
  const at = (t: number): Point => [
    a[0] + (z[0] - a[0]) * t,
    a[1] + (z[1] - a[1]) * t,
  ];
  return [at(lo), at(hi)];
}
