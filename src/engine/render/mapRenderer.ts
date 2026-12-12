import {frontlines,drawOrbit,drawExits} from './strategic';
import { cityById } from '../types';
import {
  BIOME_CATALOG,
  HAZARD_COLORS,
  PRESET_CATALOG,
  RESOURCE_META,
  SETTLEMENT_TIER_META,
} from '../catalogs';
import { clamp } from '../math/noise';
import { SeededRNG } from '../math/rng';
import { stitchSegments } from '../math/geometry';
import { findSharedEdge, SpatialIndex } from '../sim/mesh';
import {
  BaseLayerMode,
  HazardTypeCode,
  LayerVisibility,
  ResourceType,
  SettlementRecord,
  WorldMesh,
  WorldState,
} from '../types';
import {
  BBox,
  bboxOverlaps,
  buildPolygonPath,
  buildRibbonPath,
  buildStrokePath,
  catmullRom,
  chaikin,
  closeChainsAlongPerimeter,
  isClosed,
  polylineBBox,
  smoothOrganic,
} from './geo';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

interface AABB {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface ViewBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface RiverGeo {
  pts: number[];
  widths: number[];
  bbox: BBox;
}

interface Speck {
  x: number;
  y: number;
  size: number;
  alpha: number;
  color: string;
  cellId: number;
}

interface EcoBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
  edge: string;
}

interface GeoCache {
  world: WorldState;
  political: WorldState['factions'];
  territory: HTMLCanvasElement;
  urban: Float32Array;
  routes: WorldState['networks']['routes'];
  coastChains: number[][];
  coastBBoxes: BBox[];
  coastClosed: boolean[];
  landPath: Path2D;
  landMaskPath: Path2D;
  waterOnlyPath: Path2D;
  lakeChains: number[][];
  lakeBBoxes: BBox[];
  lakeClosed: boolean[];
  lakeRings: number[][];
  lakePaths: Path2D[];
  lakeColors: Array<[number, number, number]>;
  borderChains: number[][];
  borderBBoxes: BBox[];
  borderClosed: boolean[];
  bathyChains: Array<{ pts: number[]; band: number; bbox: BBox }>;
  elevationContours: Array<{ pts: number[]; band: number; bbox: BBox }>;
  rivers: RiverGeo[];
  routePaths: Map<number, number[]>;
  riverRecords: WorldState['geophysics']['rivers'];
  citySpecks: Speck[];
  hillshade: HTMLCanvasElement;
  urbanGlow: HTMLCanvasElement;
  specks: Speck[];
  ecoSeams: number[][];
  ecoSeamBoxes: BBox[];
  ecoBlocks: EcoBlock[];
  cellShade: Float32Array;
  settlementGlow: Map<number, number>;
  settlementRadius: Map<number, number>;
}

const RASTER_SCALE = 1.5; // 3000 × 1500 cached base raster
const URBAN_SCALE = 1.75; // 3500 × 1750 soft city-light bake

const LIGHT_MODES_ALPHA: Record<BaseLayerMode, number> = {
  biomes: 0.3,
  elevation: 0.26,
  factions: 0.24,
  hazards: 0.16,
  resources: 0.14,
  sprawl: 1.0,
};

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function bсSafe(r: number, g: number, b: number): number {
  return r * 0.3 + g * 0.56 + b * 0.14;
}

function bathyBand(elev: number): number {
  if (elev > -180) return 0;
  if (elev > -900) return 1;
  if (elev > -2200) return 2;
  if (elev > -4200) return 3;
  return 4;
}

function hypsometric(elev: number): [number, number, number] {
  const stops: Array<[number, [number, number, number]]> = [
    [0, [82, 118, 82]],
    [140, [122, 148, 96]],
    [600, [168, 162, 108]],
    [1400, [172, 132, 92]],
    [2600, [142, 110, 88]],
    [4200, [154, 150, 148]],
    [6200, [214, 220, 226]],
    [8200, [246, 250, 252]],
  ];
  if (elev <= 0) return stops[0][1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (elev <= stops[i + 1][0]) {
      const t = clamp((elev - stops[i][0]) / (stops[i + 1][0] - stops[i][0]), 0, 1);
      return [
        Math.round(mix(stops[i][1][0], stops[i + 1][1][0], t)),
        Math.round(mix(stops[i][1][1], stops[i + 1][1][1], t)),
        Math.round(mix(stops[i][1][2], stops[i + 1][1][2], t)),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

function oceanBands(mode: BaseLayerMode, preset: string): Array<[number, number, number]> {
  const alienTint = preset === 'alien_biosphere';
  const coolant = preset === 'ecumenopolis';
  if (alienTint) {
    return [
      [48, 108, 112],
      [34, 86, 96],
      [24, 66, 78],
      [15, 46, 58],
      [9, 30, 42],
    ];
  }
  if (coolant) {
    return [
      [54, 104, 112],
      [36, 78, 90],
      [24, 58, 70],
      [16, 40, 52],
      [10, 26, 36],
    ];
  }
  switch (mode) {
    case 'elevation':
      return [
        [78, 142, 156],
        [48, 110, 138],
        [30, 80, 112],
        [18, 56, 86],
        [11, 34, 55],
      ];
    case 'factions':
      return [
        [34, 66, 88],
        [24, 52, 74],
        [17, 40, 60],
        [11, 28, 44],
        [8, 20, 32],
      ];
    case 'hazards':
      return [
        [32, 50, 62],
        [24, 40, 54],
        [18, 32, 46],
        [12, 23, 35],
        [8, 16, 25],
      ];
    case 'resources':
      return [
        [20, 38, 52],
        [16, 31, 44],
        [12, 25, 36],
        [9, 19, 28],
        [7, 14, 21],
      ];
    case 'sprawl':
      return [
        [10, 18, 28],
        [8, 15, 24],
        [6, 12, 20],
        [5, 10, 16],
        [4, 8, 12],
      ];
    default:
      return [
        [46, 108, 130],
        [30, 82, 114],
        [21, 62, 94],
        [14, 44, 70],
        [9, 30, 49],
      ];
  }
}

function lakeColor(preset: string, temp: number): [number, number, number] {
  if (preset === 'ecumenopolis') return [32, 66, 74];
  if (preset === 'alien_biosphere') return temp < -30 ? [138, 166, 186] : [40, 92, 100];
  if (preset === 'exoplanet') return [52, 104, 110];
  return [58, 126, 152];
}

function seededNoise1(i: number): number {
  let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export class MapRenderer {
  private baseCanvas: HTMLCanvasElement;
  private baseCtx: CanvasRenderingContext2D;
  private fronts?: {political: WorldState["factions"]; rivers:WorldState["geophysics"]["rivers"]; paths:Path2D[]};
  private cache: GeoCache | null = null;
  private colorCache: { world: WorldState; mode: BaseLayerMode; colors: Uint8Array } | null = null;
  private bakedMode: BaseLayerMode | null = null;
  private grainCanvas: HTMLCanvasElement | null = null;
  private cellIndex: SpatialIndex | null = null;

  constructor() {
    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.width = Math.round(2000 * RASTER_SCALE);
    this.baseCanvas.height = Math.round(1000 * RASTER_SCALE);
    const ctx = this.baseCanvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to create offscreen 2D canvas context');
    this.baseCtx = ctx;
  }

  // ---------------------------------------------------------------- geometry cache

  private closeRing(pts: number[], closed: boolean): number[] {
    if (closed && pts.length >= 4) {
      if (Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 0.01) {
        return pts.slice(0, pts.length - 2);
      }
    }
    return pts;
  }

  private buildTransitCache(world: WorldState, citySpecks: Speck[]) {
    const { mesh, meta, networks } = world;
    const techs = new Map(networks.transitTechs.map(t => [t.id, t]));
    // Smoothed route splines
    const routePaths = new Map<number, number[]>();
    for (const route of world.networks.routes) {
      if (route.disrupted || route.cellPath.length < 2) continue;
      const tech = techs.get(route.techId);
      const pts: number[] = [];
      for (const cell of route.cellPath) {
        pts.push(mesh.centroids[cell * 2], mesh.centroids[cell * 2 + 1]);
      }
      if (pts.length === 4 && tech?.lineStyle === 'arc' && !['orbital_arc', 'instant_link'].includes(tech.physicsMode)) {
        pts.splice(2, 0, (pts[0] + pts[2]) / 2, (pts[1] + pts[3]) / 2);
      }
      routePaths.set(route.id, tech?.physicsMode === 'aero_corridor' ? chaikin(pts, false, 2) : catmullRom(pts, 4));
    }

    const specks = citySpecks.slice();
    const urng = new SeededRNG(`${meta.seed}::${meta.preset}::corridor`);
    // Linear corridor lights along Maglev/Hyperloop routes
    for (const route of world.networks.routes) {
      if (techs.get(route.techId)?.physicsMode !== 'surface_path') continue;
      const path = routePaths.get(route.id);
      if (!path) continue;
      const densityScale = route.capacityIndex > 0.65 ? 1 : 0.6;
      for (let i = 0; i < path.length - 2; i += 2) {
        if (urng.next() > 0.14 * densityScale) continue;
        const x = path[i] + urng.range(-1.15, 1.15);
        const y = path[i + 1] + urng.range(-1.15, 1.15);
        const a = urng.range(0.12, 0.42);
        const cellId = this.cellIndex ? this.cellIndex.findCell(x, y) : -1;
        specks.push({
          x,
          y,
          size: urng.range(0.14, 0.42),
          alpha: a,
          color: `rgba(255,218,158,${a.toFixed(2)})`,
          cellId,
        });
        if (specks.length >= 12000) break;
      }
    }

    return { routePaths, specks };
  }

  private buildBorders({mesh, factions, geophysics}: WorldState, land: Path2D) {
    // Territory color is an independent raster. Painting a claim must not
    // rebake bathymetry, shaded relief, organic coastlines or urban glow.
    const territory = document.createElement('canvas');
    territory.width = mesh.width * RASTER_SCALE;
    territory.height = mesh.height * RASTER_SCALE;
    const ctx = territory.getContext('2d')!;
    ctx.scale(RASTER_SCALE, RASTER_SCALE);
    for (const water of [true, false]) {
      ctx.save();
      if (!water) ctx.clip(land, 'evenodd');
      ctx.globalAlpha = water ? 0.42 : 0.68;
      for (const faction of factions.list) {
        const path = new Path2D();
        for (const c of faction.territoryCells) {
          if (Boolean(geophysics.isWater[c]) === water) this.addPolyToPath(path,mesh,c);
        }
        ctx.fillStyle = faction.color;
        ctx.fill(path);
      }
      ctx.restore();
    }
    const segments: Array<[number, number, number, number]> = [];
    for (let c = 0; c < mesh.cellCount; c++) {
      for (const nb of mesh.neighbors[c]) {
        if (nb <= c || factions.cellFaction[c] === factions.cellFaction[nb]) continue;
        if (geophysics.isWater[c] !== geophysics.isWater[nb]) continue;
        const edge = findSharedEdge(mesh,c,nb);
        if (edge) segments.push(edge);
      }
    }
    const borderChains = stitchSegments(segments).map(raw => chaikin(raw,isClosed(raw,0.6),2));
    return { territory, political:factions, borderChains, borderBBoxes:borderChains.map(p=>polylineBBox(p)),
      borderClosed:borderChains.map(p=>isClosed(p,0.6)) };
  }

  private buildUrban(world: WorldState, landMaskPath: Path2D) {
    const { mesh, geophysics:geo, meta } = world;
    // ---------------- Urban glow & deterministic city-light specks ----------------
    const specks: Speck[] = [];
    const settlementGlow = new Map<number, number>();
    const settlementRadius = new Map<number, number>();
    const urng = new SeededRNG(`${meta.seed}::${meta.preset}::citylights`);
    const preset = meta.preset;
    const lightRGB: [number, number, number] =
      preset === 'ecumenopolis'
        ? [255, 228, 170]
        : preset === 'exoplanet'
        ? [206, 226, 250]
        : preset === 'alien_biosphere'
        ? [176, 236, 216]
        : [255, 202, 132];

    const addCluster = (cx: number, cy: number, count: number, sigma: number, alphaBase: number) => {
      for (let k = 0; k < count && specks.length < 12000; k++) {
        const ang = urng.next() * Math.PI * 2;
        const rad = Math.sqrt(urng.next()) * sigma;
        const x = cx + Math.cos(ang) * rad;
        const y = cy + Math.sin(ang) * rad * 0.86;
        const core = 1 - Math.min(1, rad / Math.max(0.001, sigma));
        const a = clamp(alphaBase * (0.25 + urng.next() * 0.75) * (0.45 + core * 0.75), 0.06, 0.9);
        const jitter = urng.range(-16, 16);
        const col = `rgba(${clamp(Math.round(lightRGB[0] + jitter), 0, 255)},${clamp(
          Math.round(lightRGB[1] + jitter * 0.6),
          0,
          255
        )},${clamp(Math.round(lightRGB[2] + jitter * 0.3), 0, 255)},${a.toFixed(2)})`;
        const cellId = this.cellIndex ? this.cellIndex.findCell(x, y) : -1;
        specks.push({
          x,
          y,
          size: 0.16 + Math.pow(urng.next(), 1.9) * 0.5,
          alpha: a,
          color: col,
          cellId,
        });
      }
    };

    for (const s of world.settlements.list) {
      if (geo.isWater[s.cellId] !== 0) continue;
      const cx = mesh.centroids[s.cellId * 2];
      const cy = mesh.centroids[s.cellId * 2 + 1];
      const sigma = clamp(Math.sqrt(s.population) / 900 + 0.9, 0.9, 7.5);
      const count = clamp(Math.round(Math.log10(s.population + 10) * 22), 20, 150);
      const densityPeak = preset === 'ecumenopolis' ? 1 : clamp(Math.sqrt(s.population) / 5200 + 0.28, 0.28, 0.95);
      settlementGlow.set(s.id, densityPeak);
      settlementRadius.set(s.id, Math.max(2.2, sigma * (preset === 'ecumenopolis' ? 3.4 : 2.4)));
      addCluster(cx, cy, count, sigma, 0.55);
      if (SETTLEMENT_TIER_META[s.tier].rank <= 3) {
        const satellites = clamp(Math.round(Math.log10(s.population + 10) * 1.1), 1, 3);
        for (let k = 0; k < satellites; k++) {
          const ang = urng.next() * Math.PI * 2;
          const dist = sigma * urng.range(1.1, 2.6);
          addCluster(
            cx + Math.cos(ang) * dist,
            cy + Math.sin(ang) * dist * 0.8,
            Math.round(count * urng.range(0.16, 0.36)),
            sigma * 0.4,
            0.3
          );
        }
      }
    }

    // Baked soft glow at high resolution
    const uCanvas = document.createElement('canvas');
    uCanvas.width = Math.round(mesh.width * URBAN_SCALE);
    uCanvas.height = Math.round(mesh.height * URBAN_SCALE);
    const uctx = uCanvas.getContext('2d')!;
    const us = URBAN_SCALE;
    uctx.setTransform(us, 0, 0, us, 0, 0);
    uctx.save();
    uctx.clip(landMaskPath, 'evenodd');

    for (const s of world.settlements.list) {
      if (geo.isWater[s.cellId] !== 0) continue;
      const cx = mesh.centroids[s.cellId * 2];
      const cy = mesh.centroids[s.cellId * 2 + 1];
      const sigma = clamp(Math.sqrt(s.population) / 900 + 0.9, 0.9, 7.5);
      const radius = Math.max(2.0, sigma * (preset === 'ecumenopolis' ? 2.8 : 1.9));
      const grad = uctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      const strength = preset === 'ecumenopolis' ? 0.5 : 0.44;
      grad.addColorStop(0, `rgba(255, 206, 136, ${strength})`);
      grad.addColorStop(0.32, `rgba(248, 178, 96, ${strength * 0.42})`);
      grad.addColorStop(1, 'rgba(248, 168, 88, 0)');
      uctx.fillStyle = grad;
      uctx.beginPath();
      uctx.arc(cx, cy, radius, 0, Math.PI * 2);
      uctx.fill();
    }

    for (const s of specks) {
      uctx.fillStyle = s.color;
      const sz = Math.max(0.26, s.size * 0.9);
      uctx.fillRect(s.x - sz * 0.5, s.y - sz * 0.5, sz, sz);
    }
    uctx.restore();

    return { urban:world.settlements.cellUrbanDensity, citySpecks:specks, urbanGlow:uCanvas, settlementGlow, settlementRadius };
  }

  private buildGeoCache(world: WorldState): GeoCache {
    const { mesh, geophysics: geo, meta } = world;
    const rng = new SeededRNG(
      `${meta.seed}::${meta.preset}::${meta.seaLevelOffsetM}::carto`
    );

    const coastSegs: Array<[number, number, number, number]> = [];
    const lakeSegs: Array<[number, number, number, number]> = [];
    const landPerimeterSegs: Array<[number, number, number, number]> = [];
    const lakePerimeterSegs: Array<[number, number, number, number]> = [];
    const plateSegs: Array<[number, number, number, number]> = [];
    const bathySegs = new Map<number, Array<[number, number, number, number]>>();
    const contourSegs = new Map<number, Array<[number, number, number, number]>>();
    const isPerimeterEdge = (ax: number, ay: number, bx: number, by: number): boolean => {
      const eps = 0.15;
      return (
        (ax <= eps && bx <= eps) ||
        (ax >= mesh.width - eps && bx >= mesh.width - eps) ||
        (ay <= eps && by <= eps) ||
        (ay >= mesh.height - eps && by >= mesh.height - eps)
      );
    };

    for (let c = 0; c < mesh.cellCount; c++) {
      const cw = geo.isWater[c];
      const cPlate = geo.tectonicPlate[c];
      const cBand = bathyBand(geo.elevation[c]);
      const cContour = cw === 0 ? Math.floor(geo.elevation[c] / 400) : 0;
      const nbrs = mesh.neighbors[c];

      if (mesh.isBorder[c] === 1 && cw !== 1) {
        const poly = mesh.cellVertices[c];
        if (poly && poly.length >= 3) {
          for (let p = 0; p < poly.length; p++) {
            const v0 = poly[p];
            const v1 = poly[(p + 1) % poly.length];
            const ax = mesh.vertices[v0 * 2];
            const ay = mesh.vertices[v0 * 2 + 1];
            const bx = mesh.vertices[v1 * 2];
            const by = mesh.vertices[v1 * 2 + 1];
            if (isPerimeterEdge(ax, ay, bx, by)) {
              landPerimeterSegs.push([ax, ay, bx, by]);
              if (cw === 2) lakePerimeterSegs.push([ax, ay, bx, by]);
            }
          }
        }
      }

      for (let k = 0; k < nbrs.length; k++) {
        const nb = nbrs[k];
        if (nb <= c) continue;
        const nw = geo.isWater[nb];
        const isSeaBoundary = (cw === 0 && nw === 1) || (cw === 1 && nw === 0);
        const isLakeBoundary = (cw === 0 && nw === 2) || (cw === 2 && nw === 0);

        if (isSeaBoundary || isLakeBoundary) {
          const edge = findSharedEdge(mesh, c, nb);
          if (!edge) continue;
          if (isSeaBoundary) coastSegs.push(edge);
          else lakeSegs.push(edge);
        } else if (cw === 0 && nw === 0) {
          if (cPlate !== geo.tectonicPlate[nb]) {
            const edge = findSharedEdge(mesh, c, nb);
            if (edge) plateSegs.push(edge);
          }
          const nContour = Math.floor(geo.elevation[nb] / 400);
          if (cContour !== nContour) {
            const edge = findSharedEdge(mesh, c, nb);
            if (edge) {
              const band = Math.max(cContour, nContour);
              const list = contourSegs.get(band);
              if (list) list.push(edge);
              else contourSegs.set(band, [edge]);
            }
          }
        } else if (cw === 1 && nw === 1) {
          const nBand = bathyBand(geo.elevation[nb]);
          if (cBand !== nBand) {
            const edge = findSharedEdge(mesh, c, nb);
            if (edge) {
              const band = Math.max(cBand, nBand);
              const list = bathySegs.get(band);
              if (list) list.push(edge);
              else bathySegs.set(band, [edge]);
            }
          }
        }
      }
    }

    const smoothChains = (segs: Array<[number, number, number, number]>, jitter: number) => {
      const chains: number[][] = [];
      const boxes: BBox[] = [];
      const closedFlags: boolean[] = [];
      for (const raw of stitchSegments(segs)) {
        const closed = isClosed(raw, 0.6);
        let pts = smoothOrganic(this.closeRing(raw, closed), closed, () => rng.next(), jitter);
        pts = chaikin(pts, closed, 1);
        if (pts.length > 2400) {
          const dec: number[] = [];
          const step = Math.ceil(pts.length / 2400 / 2) * 2;
          for (let q = 0; q < pts.length; q += step) dec.push(pts[q], pts[q + 1]);
          if (closed) {
            if (dec.length >= 4) dec.push(pts[0], pts[1]);
          } else if (dec.length >= 2) {
            const lx = pts[pts.length - 2];
            const ly = pts[pts.length - 1];
            if (dec[dec.length - 2] !== lx || dec[dec.length - 1] !== ly) dec.push(lx, ly);
          }
          pts = dec;
        }
        if (pts.length < 4) continue;
        chains.push(pts);
        boxes.push(polylineBBox(pts));
        closedFlags.push(closed);
      }
      return { chains, boxes, closedFlags };
    };

    const coast = smoothChains(coastSegs, 0.032);
    const lakes = smoothChains(lakeSegs, 0.05);


    const landRings = closeChainsAlongPerimeter(coast.chains, coast.closedFlags, landPerimeterSegs);
    const landPath = new Path2D();
    for (const pts of landRings) {
      landPath.addPath(buildPolygonPath(pts));
    }
    const landMaskPath = new Path2D(landPath);
    const lakeRings = closeChainsAlongPerimeter(lakes.chains, lakes.closedFlags, lakePerimeterSegs);
    const lakePaths: Path2D[] = [];
    const lakeColors: Array<[number, number, number]> = [];
    for (const pts of lakeRings) {
      const p = buildPolygonPath(pts);
      lakePaths.push(p);
      landMaskPath.addPath(p);
      // Find a representative lake cell via its box centre
      const box = polylineBBox(pts);
      const targetX = (box.x0 + box.x1) * 0.5;
      const targetY = (box.y0 + box.y1) * 0.5;
      let bestCell = -1;
      let bestD = Infinity;
      for (let c = 0; c < mesh.cellCount; c++) {
        if (geo.isWater[c] !== 2) continue;
        const dx = mesh.centroids[c * 2] - targetX;
        const dy = mesh.centroids[c * 2 + 1] - targetY;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          bestCell = c;
        }
        if (d < 4) break;
      }
      const base = lakeColor(meta.preset, bestCell >= 0 ? world.environment.temperatureC[bestCell] : 14);
      const biomeColor = bestCell >= 0 ? BIOME_CATALOG[world.environment.biomeId[bestCell]]?.color : null;
      lakeColors.push(
        biomeColor && BIOME_CATALOG[world.environment.biomeId[bestCell]]?.category === 'water'
          ? [
              Math.round(mix(base[0], biomeColor[0], 0.5)),
              Math.round(mix(base[1], biomeColor[1], 0.5)),
              Math.round(mix(base[2], biomeColor[2], 0.5)),
            ]
          : base
      );
    }
    // Clip used to restrict ocean-only effects (shelf halo, bathymetry glow) to water
    const waterOnlyPath = new Path2D();
    waterOnlyPath.rect(0, 0, mesh.width, mesh.height);
    waterOnlyPath.addPath(landMaskPath);

    // Bathymetry contours (organic, stepped)
    const bathyChains: GeoCache['bathyChains'] = [];
    for (const [band, segs] of Array.from(bathySegs.entries()).sort((a, b) => b[0] - a[0])) {
      for (const raw of stitchSegments(segs)) {
        const pts = chaikin(raw, isClosed(raw, 0.4), 1);
        if (pts.length >= 4) bathyChains.push({ pts, band, bbox: polylineBBox(pts) });
      }
    }

    // Land elevation contours (drawn only when zoomed in)
    const elevationContours: GeoCache['elevationContours'] = [];
    for (const [band, segs] of Array.from(contourSegs.entries()).sort((a, b) => a[0] - b[0])) {
      if (band < 1) continue;
      for (const raw of stitchSegments(segs)) {
        const pts = chaikin(raw, isClosed(raw, 0.4), 1);
        if (pts.length >= 4) elevationContours.push({ pts, band, bbox: polylineBBox(pts) });
      }
    }

    // Split through-flow at lake shores; use the shared edge, not the last
    // inland centroid, as each mouth. Overlap the stylized coast slightly.
    const rivers: RiverGeo[] = [];
    for (const rv of geo.rivers) {
      const cells = rv.cellPath;
      for (let i = 0; i < cells.length;) {
        if (geo.isWater[cells[i]]) { i++; continue; }
        const raw: number[] = [], flux: number[] = [];
        const shore = (land: number, water: number) => {
          const edge = findSharedEdge(mesh, land, water);
          const wx = mesh.centroids[2 * water], wy = mesh.centroids[2 * water + 1];
          raw.push(edge ? (edge[0] + edge[2]) * 0.41 + wx * 0.18 : wx,
                   edge ? (edge[1] + edge[3]) * 0.41 + wy * 0.18 : wy);
          flux.push(geo.riverFlux[land]);
        };
        if (i > 0) shore(cells[i], cells[i - 1]);
        while (i < cells.length && !geo.isWater[cells[i]]) {
          const cell = cells[i++];
          raw.push(mesh.centroids[2 * cell], mesh.centroids[2 * cell + 1]);
          flux.push(Math.min(rv.maxFlux, geo.riverFlux[cell]));
        }
        if (i < cells.length) shore(cells[i - 1], cells[i]);
        if (flux.length < 2) continue;
        const samples = flux.length === 2 ? 1 : 8;
        const pts = catmullRom(raw, samples);
        const widths: number[] = [];
        for (let j = 0; j < pts.length / 2; j++) {
          const a = Math.floor(j / samples), t = j / samples - a;
          const f = flux[a] * (1 - t) + (flux[a + 1] ?? flux[a]) * t;
          widths.push(clamp(0.34 + Math.sqrt(f) * 0.24, 0.4, 3.5));
        }
        rivers.push({ pts, widths, bbox: polylineBBox(pts) });
      }
    }

    // ---------------- Hillshade (NW-lit physical relief) ----------------
    const hw = Math.ceil(mesh.width/2);
    const hh = Math.ceil(mesh.height/2);
    const hs = hw / mesh.width;
    const hCanvas = document.createElement('canvas');
    hCanvas.width = hw;
    hCanvas.height = hh;
    const hctx = hCanvas.getContext('2d')!;
    hctx.fillStyle = '#ffffff';
    hctx.fillRect(0, 0, hw, hh);
    hctx.setTransform(hs, 0, 0, hs, 0, 0);
    const verts = mesh.vertices;
    const lx = -0.56;
    const ly = -0.68;
    const lz = 0.47;

    const cellShade = new Float32Array(mesh.cellCount);
    cellShade.fill(1);
    const shadeBuckets = new Map<number, Path2D>();
    for (let i = 0; i < mesh.cellCount; i++) {
      if (geo.isWater[i] !== 0) continue;
      const poly = mesh.cellVertices[i];
      if (!poly || poly.length < 3) continue;
      const cx = mesh.centroids[i * 2];
      const cy = mesh.centroids[i * 2 + 1];
      let gx = 0;
      let gy = 0;
      let wsum = 0;
      for (const nb of mesh.neighbors[i]) {
        const dx = mesh.centroids[nb * 2] - cx;
        const dy = mesh.centroids[nb * 2 + 1] - cy;
        const d2 = dx * dx + dy * dy + 1e-3;
        const de = geo.elevation[nb] - geo.elevation[i];
        gx += (de * dx) / d2;
        gy += (de * dy) / d2;
        wsum++;
      }
      if (wsum > 0) {
        gx /= wsum;
        gy /= wsum;
      }
      const k = 0.052;
      const nx = -gx * k;
      const ny = -gy * k;
      const nz = 1;
      const nlen = Math.sqrt(nx * nx + ny * ny + nz * nz);
      let dot = (nx * lx + ny * ly + nz * lz) / nlen;
      dot = clamp(dot, 0, 1);
      let shade = 0.6 + dot * 0.66;
      shade *= 1 - geo.slope[i] * 0.2;
      shade += clamp(geo.elevation[i] / 9000, 0, 1) * 0.1;
      shade = clamp(shade, 0.42, 1.3);
      cellShade[i] = shade;
      const level = Math.round(clamp(shade, 0.4, 1) * 48);
      let path = shadeBuckets.get(level);
      if (!path) {
        path = new Path2D();
        shadeBuckets.set(level, path);
      }
      const verts = mesh.vertices;
      path.moveTo(verts[poly[0] * 2], verts[poly[0] * 2 + 1]);
      for (let p = 1; p < poly.length; p++) path.lineTo(verts[poly[p] * 2], verts[poly[p] * 2 + 1]);
      path.closePath();
    }
    for (const [level, path] of shadeBuckets) {
      const gray = Math.round((level / 48) * 235 + 20);
      hctx.fillStyle = `rgb(${gray},${gray},${gray})`;
      hctx.strokeStyle = hctx.fillStyle;
      hctx.lineWidth = 1.5;
      hctx.fill(path);
      hctx.stroke(path);
    }

    const urban = this.buildUrban(world, landMaskPath);
    const preset = meta.preset;
    // ---------------- Ecumenopolis architectural detail ----------------
    const ecoSeams: number[][] = [];
    const ecoSeamBoxes: BBox[] = [];
    const ecoBlocks: EcoBlock[] = [];
    if (preset === 'ecumenopolis') {
      for (const raw of stitchSegments(plateSegs)) {
        const pts = smoothOrganic(raw, isClosed(raw, 0.6), () => rng.next(), 0.05);
        if (pts.length >= 4) {
          ecoSeams.push(pts);
          ecoSeamBoxes.push(polylineBBox(pts));
        }
      }
      const erng = new SeededRNG(`${meta.seed}::${meta.preset}::eco-blocks`);
      const urbanBiomes = new Set([26, 27, 28, 29, 31]);
      for (let i = 0; i < mesh.cellCount && ecoBlocks.length < 2600; i++) {
        if (geo.isWater[i] !== 0) continue;
        if (!urbanBiomes.has(world.environment.biomeId[i])) continue;
        if (erng.next() > 0.24) continue;
        const poly = mesh.cellVertices[i];
        if (!poly || poly.length < 3) continue;
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (const v of poly) {
          const vx = verts[v * 2];
          const vy = verts[v * 2 + 1];
          if (vx < x0) x0 = vx;
          if (vy < y0) y0 = vy;
          if (vx > x1) x1 = vx;
          if (vy > y1) y1 = vy;
        }
        const w = clamp((x1 - x0) * erng.range(0.16, 0.42), 1.6, 7);
        const h = clamp((y1 - y0) * erng.range(0.16, 0.42), 1.2, 6);
        const x = erng.range(x0 + 1, Math.max(x0 + 1.4, x1 - w - 1));
        const y = erng.range(y0 + 1, Math.max(y0 + 1.4, y1 - h - 1));
        const industrial = world.environment.biomeId[i] === 27;
        ecoBlocks.push({
          x,
          y,
          w,
          h,
          fill: industrial ? 'rgba(46,36,30,0.5)' : 'rgba(20,26,32,0.46)',
          edge: industrial ? 'rgba(214,164,96,0.34)' : 'rgba(164,196,214,0.26)',
        });
      }
    }

    return {
      world,
      coastChains: coast.chains,
      coastBBoxes: coast.boxes,
      coastClosed: coast.closedFlags,
      landPath,
      landMaskPath,
      waterOnlyPath,
      lakeChains: lakes.chains,
      lakeBBoxes: lakes.boxes,
      lakeClosed: lakes.closedFlags,
      lakeRings,
      lakePaths,
      lakeColors,
      ...this.buildBorders(world,landMaskPath),
      bathyChains,
      elevationContours,
      rivers,
      riverRecords: geo.rivers,
      ...urban,
      ...this.buildTransitCache(world, urban.citySpecks),
      routes: world.networks.routes,
      hillshade: hCanvas,
      ecoSeams,
      ecoSeamBoxes,
      ecoBlocks,
      cellShade,
    };
  }

  private addPolyToPath(path: Path2D, mesh: WorldMesh, i: number): void {
    const poly = mesh.cellVertices[i];
    if (!poly || poly.length < 3) return;
    const verts = mesh.vertices;
    path.moveTo(verts[poly[0] * 2], verts[poly[0] * 2 + 1]);
    for (let k = 1; k < poly.length; k++) {
      path.lineTo(verts[poly[k] * 2], verts[poly[k] * 2 + 1]);
    }
    path.closePath();
  }

  /** Bucketed rasterisation: group cells by exact colour to minimise fill calls. */
  private fillCellsByColor(
    ctx: CanvasRenderingContext2D,
    mesh: WorldMesh,
    colors: Uint8Array,
    filter: (i: number) => boolean
  ): void {
    const buckets = new Map<number, Path2D>();
    for (let i = 0; i < mesh.cellCount; i++) {
      if (!filter(i)) continue;
      const key = colors[i * 3] * 65536 + colors[i * 3 + 1] * 256 + colors[i * 3 + 2];
      let path = buckets.get(key);
      if (!path) {
        path = new Path2D();
        buckets.set(key, path);
      }
      this.addPolyToPath(path, mesh, i);
    }
    for (const [key, path] of buckets) {
      const r = (key >> 16) & 255;
      const g = (key >> 8) & 255;
      const b = key & 255;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fill(path);
    }
  }

  private ensureGeo(world: WorldState): GeoCache {
    // Transit edits retain the terrain and river records. A live sea-level
    // change replaces rivers even when the mesh itself is mutated in place.
    if (this.cache?.world.mesh === world.mesh && this.cache.riverRecords === world.geophysics.rivers) {
      const cache = this.cache;
      if (cache.political !== world.factions) {
        Object.assign(cache, this.buildBorders(world, cache.landMaskPath));
      }
      const urbanChanged = cache.urban !== world.settlements.cellUrbanDensity;
      if (urbanChanged) {
        Object.assign(cache, this.buildUrban(world,cache.landMaskPath));
      }
      const routes = world.networks.routes;
      const pathsChanged = cache.routes !== routes && (routes.length !== cache.routes.length ||
        routes.some((r,i) => r.cellPath !== cache.routes[i].cellPath || r.techId !== cache.routes[i].techId));
      if (urbanChanged || pathsChanged) Object.assign(cache, this.buildTransitCache(world,cache.citySpecks));
      cache.routes = routes;
      cache.world = world;
      return this.cache;
    }
    this.cellIndex = new SpatialIndex(world.mesh);
    this.cache = this.buildGeoCache(world);
    this.bakedMode = null;
    this.colorCache = null;
    return this.cache;
  }

  // ---------------------------------------------------------------- cell palette

  private buildColors(world: WorldState, mode: BaseLayerMode): Uint8Array {
    const { mesh, geophysics: geo, environment: env, resources: res, meta } = world;
    const N = mesh.cellCount;
    const out = new Uint8Array(N * 3);
    const bands = oceanBands(mode, meta.preset);

    for (let i = 0; i < N; i++) {
      const w = geo.isWater[i];
      const elev = geo.elevation[i];
      const biome = env.biomeId[i];
      let r = 80;
      let g = 90;
      let b = 90;

      if (w === 1) {
        const band = bands[bathyBand(elev)];
        r = band[0];
        g = band[1];
        b = band[2];
        // Very low-frequency smooth variance so bands don't read as flat plastic
        const smooth =
          Math.sin((mesh.centroids[i * 2] / mesh.width) * Math.PI * 3.1) *
          Math.cos((mesh.centroids[i * 2 + 1] / mesh.height) * Math.PI * 2.3);
        const v = smooth * (mode === 'sprawl' ? 0.6 : 3.4);
        r += v;
        g += v;
        b += v * 1.2;
        if (geo.isFlooded[i]) {
          r = mix(r, mode === 'biomes' ? 70 : 30, 0.28);
          g = mix(g, mode === 'biomes' ? 132 : 48, 0.28);
          b = mix(b, mode === 'biomes' ? 140 : 60, 0.28);
        }
      } else if (w === 2) {
        const lc = lakeColor(meta.preset, env.temperatureC[i]);
        r = lc[0];
        g = lc[1];
        b = lc[2];
      } else {
        // Land base per mode
        if (mode === 'biomes') {
          const bc = BIOME_CATALOG[biome]?.color ?? [90, 100, 90];
          // Harmonise the palette: gently desaturate so adjacent biomes share value structure
          const lum = bсSafe(bc[0], bc[1], bc[2]);
          r = mix(bc[0], lum, 0.18) * 1.22 + 8;
          g = mix(bc[1], lum, 0.18) * 1.22 + 8;
          b = mix(bc[2], lum, 0.18) * 1.18 + 6;
          const lift = clamp(elev / 6500, 0, 0.26);
          r += lift * 40;
          g += lift * 36;
          b += lift * 30;
        } else if (mode === 'elevation') {
          const hc = hypsometric(elev);
          r = hc[0];
          g = hc[1];
          b = hc[2];
        } else if (mode === 'factions') {
          const base = 54 + clamp(elev / 5200, 0, 1) * 44;
          r = base * 0.72;
          g = base * 0.74;
          b = base * 0.78;
        } else if (mode === 'hazards') {
          const base = 38 + clamp(elev / 6000, 0, 1) * 34;
          r = base * 0.86;
          g = base * 0.94;
          b = base * 1.04;
          const ht = env.hazardType[i] as HazardTypeCode;
          const hi = env.hazardIntensity[i];
          if (ht !== 0 && hi > 0.05) {
            const hc = HAZARD_COLORS[ht];
            const t = clamp(hi * 0.96, 0.16, 0.94);
            r = mix(r, hc[0], t);
            g = mix(g, hc[1], t);
            b = mix(b, hc[2], t);
          }
        } else if (mode === 'resources') {
          const base = 40 + clamp(elev / 6000, 0, 1) * 18;
          r = base * 0.82;
          g = base * 0.9;
          b = base * 0.98;
          const vals: Array<[ResourceType, number]> = [
            ['rare_earths', res.rareEarths[i]],
            ['geothermal', res.geothermal[i]],
            ['water_ice', res.waterIce[i]],
            ['solar', res.solarYield[i]],
            ['helium3', res.helium3[i]],
          ];
          let best: ResourceType = 'rare_earths';
          let bv = 0;
          for (const [t, v] of vals) {
            if (v > bv) {
              bv = v;
              best = t;
            }
          }
          if (bv > 0.34) {
            const rc = RESOURCE_META[best].rgb;
            const t = clamp((bv - 0.34) * 1.28, 0, 0.82);
            r = mix(r, rc[0], t);
            g = mix(g, rc[1], t);
            b = mix(b, rc[2], t);
          }
          if (res.orbitalLaunchScore[i] > 0.82) {
            r = mix(r, 236, 0.1);
            g = mix(g, 206, 0.1);
            b = mix(b, 132, 0.1);
          }
        } else {
          // sprawl: dark, desaturated land so city lights read
          const base = 20 + clamp(elev / 6000, 0, 1) * 16;
          r = base * 0.9;
          g = base;
          b = base * 1.15;
        }

        if (geo.isSeawallProtected[i] && elev < 0) {
          const t = mode === 'sprawl' ? 0.12 : 0.3;
          r = mix(r, 152, t);
          g = mix(g, 164, t);
          b = mix(b, 138, t);
        }

        // Break flat stain-glass tiles with deterministic micro variation
        if (mode !== 'sprawl') {
          const grain = (seededNoise1(i * 104729 + 17) - 0.5) * (mode === 'biomes' ? 11 : 5);
          r += grain;
          g += grain * 0.85;
          b += grain * 0.7;
        }
      }

      if (meta.tidalLock) {
        const latRad = (mesh.lat[i] * Math.PI) / 180;
        const lonRad = (mesh.lon[i] * Math.PI) / 180;
        const sub = (meta.substellarLon * Math.PI) / 180;
        const cosAng = Math.cos(latRad) * Math.cos(lonRad - sub);
        const light = clamp(0.7 + cosAng * 0.3, 0.5, 1.16);
        r *= light;
        g *= light;
        b *= light;
        if (cosAng < -0.15) b *= 1.08;
      }

      out[i * 3] = clamp(Math.round(r), 0, 255);
      out[i * 3 + 1] = clamp(Math.round(g), 0, 255);
      out[i * 3 + 2] = clamp(Math.round(b), 0, 255);
    }
    return out;
  }

  private getColors(world: WorldState, mode: BaseLayerMode): Uint8Array {
    if (this.colorCache && this.colorCache.world === world && this.colorCache.mode === mode) {
      return this.colorCache.colors;
    }
    const colors = this.buildColors(world, mode);
    this.colorCache = { world, mode, colors };
    return colors;
  }

  // ---------------------------------------------------------------- base raster bake

  private paintBase(
    targetCtx: CanvasRenderingContext2D,
    scale: number,
    world: WorldState,
    cache: GeoCache,
    mode: BaseLayerMode
  ): void {
    const { mesh, geophysics: geo, meta } = world;
    const colors = this.getColors(world, mode);
    const target = targetCtx.canvas;
    const W = target.width;
    const H = target.height;
    const px = 1 / scale; // one device pixel expressed in world units

    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.fillStyle = '#08111c';
    targetCtx.fillRect(0, 0, W, H);
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';

    // ---- Ocean: low-resolution colour field upscaled for continuous bathymetry gradients
    const OW = 460;
    const OH = 230;
    const oceanLow = document.createElement('canvas');
    oceanLow.width = OW;
    oceanLow.height = OH;
    const octx = oceanLow.getContext('2d')!;
    octx.setTransform(OW / mesh.width, 0, 0, OH / mesh.height, 0, 0);
    octx.lineJoin = 'round';
    octx.lineWidth = 2;
    this.fillCellsByColor(octx, mesh, colors, (i) => geo.isWater[i] === 1);

    targetCtx.save();
    targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
    targetCtx.drawImage(oceanLow, 0, 0, mesh.width, mesh.height);
    targetCtx.restore();

    // ---- Stepped bathymetry contours (crisp hairlines clipped to open water)
    const bandColors = [
      'rgba(168, 218, 238, 0.34)',
      'rgba(138, 196, 226, 0.28)',
      'rgba(104, 164, 204, 0.24)',
      'rgba(76, 128, 172, 0.22)',
      'rgba(58, 100, 142, 0.2)',
    ];
    targetCtx.save();
    targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
    targetCtx.clip(cache.waterOnlyPath, 'evenodd');
    targetCtx.lineJoin = 'round';
    for (const chain of cache.bathyChains) {
      targetCtx.strokeStyle = bandColors[clamp(chain.band, 0, 4)];
      targetCtx.lineWidth = Math.max(0.9 * px, 0.6 + chain.band * 0.16);
      targetCtx.beginPath();
      targetCtx.moveTo(chain.pts[0], chain.pts[1]);
      for (let p = 2; p < chain.pts.length; p += 2) targetCtx.lineTo(chain.pts[p], chain.pts[p + 1]);
      targetCtx.stroke();
    }
    // Shelf halo — strictly on the seaward side of the coast
    targetCtx.lineJoin = 'round';
    targetCtx.lineCap = 'round';
    const shelfPaths = cache.coastChains.map((pts, idx) => buildStrokePath(pts, cache.coastClosed[idx]));
    for (const [widthPx, alpha, color] of [
      [16, 0.045, '150, 214, 240'],
      [8, 0.055, '142, 208, 238'],
      [3.0, 0.075, '176, 226, 244'],
    ] as Array<[number, number, string]>) {
      targetCtx.strokeStyle = `rgba(${color}, ${alpha})`;
      targetCtx.lineWidth = widthPx * px;
      for (const p of shelfPaths) targetCtx.stroke(p);
    }
    targetCtx.restore();

    // ---- Land: low-res biome/hypsometric field, upscaled and clipped to organic coastline
    const LW = 400;
    const LH = 200;
    const landLow = document.createElement('canvas');
    landLow.width = LW;
    landLow.height = LH;
    const lctx = landLow.getContext('2d')!;
    lctx.setTransform(LW / mesh.width, 0, 0, LH / mesh.height, 0, 0);
    lctx.lineJoin = 'round';
    lctx.lineWidth = 2;
    this.fillCellsByColor(lctx, mesh, colors, (i) => geo.isWater[i] === 0);

    targetCtx.save();
    targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
    targetCtx.clip(cache.landPath, 'evenodd');
    // Soften hard biome tiles further with a two-step upsample
    const landSoft = document.createElement('canvas');
    landSoft.width = Math.round(LW * 1.6);
    landSoft.height = Math.round(LH * 1.6);
    const bctx = landSoft.getContext('2d')!;
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(landLow, 0, 0, landSoft.width, landSoft.height);
    targetCtx.globalAlpha = 0.95;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';
    targetCtx.drawImage(landSoft, 0, 0, mesh.width, mesh.height);
    targetCtx.globalAlpha = 1;

        // Fine deterministic grain restores physical texture without reinstating tile edges
    if (!this.grainCanvas) {
      const g = document.createElement('canvas');
      g.width = 512;
      g.height = 256;
      const gc = g.getContext('2d')!;
      const img = gc.createImageData(512, 256);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.floor(Math.random() * 255);
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 26;
      }
      gc.putImageData(img, 0, 0);
      this.grainCanvas = g;
    }
    const pattern = targetCtx.createPattern(this.grainCanvas, 'repeat');
    if (pattern) {
      targetCtx.globalCompositeOperation = 'overlay';
      targetCtx.globalAlpha = 0.5;
      targetCtx.fillStyle = pattern;
      targetCtx.fillRect(0, 0, mesh.width, mesh.height);
      targetCtx.globalCompositeOperation = 'source-over';
      targetCtx.globalAlpha = 1;
    }
    targetCtx.restore();

    // ---- Urban footprints: single clipped composite of the baked warm glow ----
    if (mode !== 'sprawl') {
      targetCtx.save();
      targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
      targetCtx.clip(cache.landPath, 'evenodd');
      targetCtx.globalAlpha = 0.5;
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.drawImage(cache.urbanGlow, 0, 0, mesh.width, mesh.height);
      targetCtx.globalAlpha = 1;
      targetCtx.restore();
    }

    // ---- Lakes: organic shores, bank shadow, subtle inner-depth gradient
    targetCtx.save();
    targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
    for (let li = 0; li < cache.lakeRings.length; li++) {
      const pts = cache.lakeRings[li];
      if (pts.length < 6) continue;
      let sx = 0;
      let sy = 0;
      for (let p = 0; p < pts.length; p += 2) {
        sx += pts[p];
        sy += pts[p + 1];
      }
      const count = pts.length >> 1;
      const cx = sx / count;
      const cy = sy / count;
      let radius = 4;
      for (let p = 0; p < pts.length; p += 2) {
        radius = Math.max(radius, Math.hypot(pts[p] - cx, pts[p + 1] - cy));
      }
      const lc = cache.lakeColors[li] ?? lakeColor(meta.preset, 14);
      const path = cache.lakePaths[li];

      targetCtx.save();
      targetCtx.clip(path, 'evenodd');
      targetCtx.fillStyle = `rgb(${lc[0]},${lc[1]},${lc[2]})`;
      targetCtx.fill(path);
      const grad = targetCtx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      grad.addColorStop(0, 'rgba(16, 44, 60, 0.16)');
      grad.addColorStop(0.5, 'rgba(20, 50, 64, 0)');
      grad.addColorStop(0.87, 'rgba(186, 228, 240, 0.14)');
      grad.addColorStop(1, 'rgba(8, 26, 38, 0.2)');
      targetCtx.fillStyle = grad;
      targetCtx.fill(path);
      targetCtx.restore();
    }
    targetCtx.strokeStyle = 'rgba(5, 18, 28, 0.66)';
    targetCtx.lineWidth = Math.max(0.85 * px, 0.5);
    for (let li = 0; li < cache.lakeChains.length; li++) {
      targetCtx.stroke(buildStrokePath(cache.lakeChains[li], cache.lakeClosed[li]));
    }
    targetCtx.restore();

    // ---- Coastline ink: pixel-constant weight, crisp at every zoom
    targetCtx.save();
    targetCtx.setTransform(scale, 0, 0, scale, 0, 0);
    targetCtx.lineJoin = 'round';
    targetCtx.lineCap = 'round';
    targetCtx.strokeStyle = 'rgba(4, 12, 20, 0.86)';
    targetCtx.lineWidth = Math.max(1.5 * px, 0.3);
    for (const p of shelfPaths) targetCtx.stroke(p);
    targetCtx.strokeStyle = 'rgba(7, 22, 32, 0.45)';
    targetCtx.lineWidth = Math.max(1.0 * px, 0.22);
    for (const p of cache.lakePaths) targetCtx.stroke(p);
    targetCtx.restore();

    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  }

  private bakeBase(world: WorldState, cache: GeoCache, mode: BaseLayerMode): void {
    this.baseCanvas.width=Math.ceil(world.mesh.width*RASTER_SCALE);
    this.baseCanvas.height=Math.ceil(world.mesh.height*RASTER_SCALE);
    this.paintBase(this.baseCtx, RASTER_SCALE, world, cache, mode);
    this.bakedMode = mode;
  }

  // ---------------------------------------------------------------- frame rendering

  renderFrame(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    dpr: number,
    world: WorldState,
    camera: CameraState,
    layers: LayerVisibility,
    hoveredCellId: number,
    selectedCellId: number,
    selectedSettlementId: number | null
  ): void {
    const cache = this.ensureGeo(world);
    if (this.bakedMode !== layers.baseMode) this.bakeBase(world, cache, layers.baseMode);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05090e';
    ctx.fillRect(0, 0, viewW, viewH);

    // Deep orbital vignette
    const grad = ctx.createRadialGradient(
      viewW * 0.5,
      viewH * 0.5,
      Math.min(viewW, viewH) * 0.12,
      viewW * 0.5,
      viewH * 0.5,
      Math.max(viewW, viewH) * 0.74
    );
    grad.addColorStop(0, 'rgba(19, 32, 45, 0.5)');
    grad.addColorStop(1, 'rgba(5, 9, 14, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.save();
    ctx.translate(viewW * 0.5, viewH * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.baseCanvas, 0, 0, world.mesh.width, world.mesh.height);

    if (layers.baseMode === 'factions') ctx.drawImage(cache.territory,0,0,world.mesh.width,world.mesh.height);

    // Physical relief composite
    if (layers.hillshade) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = layers.baseMode === 'sprawl' ? 0.55 : 0.95;
      ctx.drawImage(cache.hillshade, 0, 0, world.mesh.width, world.mesh.height);
      ctx.restore();
    }

    // Organic, land-clipped urban light wash
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const bakedFade = clamp(1 - (camera.zoom - 2.2) / 1.4, 0, 1);
    ctx.globalAlpha = clamp(LIGHT_MODES_ALPHA[layers.baseMode] * (layers.sprawl ? 1.2 : 0.55), 0, 1) * bakedFade;
    ctx.drawImage(cache.urbanGlow, 0, 0, world.mesh.width, world.mesh.height);
    ctx.restore();

    // Relief emphasis at close range (second multiply keeps mountains physical)
    if (layers.hillshade && camera.zoom > 1.5) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = clamp((camera.zoom - 1.5) / 2.5, 0, 1) * 0.55;
      ctx.drawImage(cache.hillshade, 0, 0, world.mesh.width, world.mesh.height);
      ctx.restore();
    }

    const view: ViewBounds = {
      x0: camera.x - viewW / (2 * camera.zoom) - 20,
      y0: camera.y - viewH / (2 * camera.zoom) - 20,
      x1: camera.x + viewW / (2 * camera.zoom) + 20,
      y1: camera.y + viewH / (2 * camera.zoom) + 20,
    };
    const invZ = 1 / Math.max(0.25, camera.zoom);

    this.drawCartography(ctx, world, cache, layers, invZ, camera.zoom, view, selectedSettlementId);

    if (hoveredCellId >= 0 && hoveredCellId !== selectedCellId) {
      this.drawCellOutline(ctx, world, hoveredCellId, 'rgba(226, 238, 248, 0.55)', 1.15 * invZ);
    }
    if (selectedCellId >= 0) {
      this.drawCellOutline(ctx, world, selectedCellId, '#7cd1e0', 2.0 * invZ);
    }

    if (selectedSettlementId !== null) {
      const s = cityById(world.settlements, selectedSettlementId)!;
      if (s) {
        const sx = world.mesh.centroids[s.cellId * 2];
        const sy = world.mesh.centroids[s.cellId * 2 + 1];
        const r1 = 11 * invZ;
        const r2 = 17 * invZ;
        ctx.strokeStyle = '#7cd1e0';
        ctx.lineWidth = 1.6 * invZ;
        ctx.beginPath();
        ctx.arc(sx, sy, r1, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(124, 209, 224, 0.5)';
        ctx.lineWidth = 1.1 * invZ;
        ctx.setLineDash([4 * invZ, 4 * invZ]);
        ctx.beginPath();
        ctx.arc(sx, sy, r2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        const tLen = 5 * invZ;
        ctx.strokeStyle = '#7cd1e0';
        ctx.lineWidth = 1.3 * invZ;
        ctx.beginPath();
        ctx.moveTo(sx - r2 - tLen, sy);
        ctx.lineTo(sx - r1, sy);
        ctx.moveTo(sx + r1, sy);
        ctx.lineTo(sx + r2 + tLen, sy);
        ctx.moveTo(sx, sy - r2 - tLen);
        ctx.lineTo(sx, sy - r1);
        ctx.moveTo(sx, sy + r1);
        ctx.lineTo(sx, sy + r2 + tLen);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
    ctx.lineWidth = 1.2 * invZ;
    ctx.strokeRect(0, 0, world.mesh.width, world.mesh.height);

    ctx.restore();

    if (layers.labels) {
      this.drawLabels(ctx, viewW, viewH, world, camera, layers, selectedSettlementId, 1);
    }

    ctx.restore();
  }

  private strokeChain(ctx: CanvasRenderingContext2D, pts: number[], closed: boolean): void {
    if (pts.length < 4) return;
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    if (closed) ctx.closePath();
    ctx.stroke();
  }

  private drawCartography(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    cache: GeoCache,
    layers: LayerVisibility,
    invZ: number,
    zoom: number,
    view: ViewBounds,
    selectedSettlementId: number | null
  ): void {
    const { mesh, geophysics: geo, settlements, networks, resources, meta } = world;

    // 1. Graticule + equatorial launch corridor + tidal-lock markers
    if (layers.graticule) {
      ctx.save();
      ctx.beginPath();ctx.rect(0,0,mesh.width,mesh.height);ctx.clip();
      const dx=((meta.regionBounds?.minLon??-180)+180)*mesh.projectionWidth/360;
      const eqY = (meta.regionBounds?.maxLat??90)*mesh.projectionWidth/360;
      const bandH = mesh.projectionWidth/30;
      ctx.fillStyle = 'rgba(242, 193, 102, 0.035)';
      ctx.fillRect(0, eqY - bandH, mesh.width, bandH * 2);
      ctx.strokeStyle = 'rgba(180, 202, 224, 0.075)';
      ctx.lineWidth = 0.7 * invZ;
      for (let lon = -150; lon <= 150; lon += 30) {
        const x = ((lon + 180) / 360) * mesh.projectionWidth-dx;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, mesh.height);
        ctx.stroke();
      }
      for (let lat = -60; lat <= 60; lat += 30) {
        const y = eqY-lat*mesh.projectionWidth/360;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(mesh.width, y);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(242, 193, 102, 0.22)';
      ctx.setLineDash([6 * invZ, 5 * invZ]);
      ctx.beginPath();
      ctx.moveTo(0, eqY);
      ctx.lineTo(mesh.width, eqY);
      ctx.stroke();
      ctx.setLineDash([]);
      if (meta.tidalLock) {
        const subX = ((meta.substellarLon + 180) / 360) * mesh.projectionWidth-dx;
        const termW = ((((meta.substellarLon - 90) % 360) + 540) % 360 / 360) * mesh.projectionWidth-dx;
        const termE = ((((meta.substellarLon + 90) % 360) + 540) % 360 / 360) * mesh.projectionWidth-dx;
        ctx.strokeStyle = 'rgba(124, 209, 224, 0.3)';
        ctx.lineWidth = 1.2 * invZ;
        ctx.setLineDash([8 * invZ, 6 * invZ]);
        for (const tx of [termW, termE]) {
          ctx.beginPath();
          ctx.moveTo(tx, 0);
          ctx.lineTo(tx, mesh.height);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(242, 168, 86, 0.5)';
        ctx.beginPath();
        ctx.arc(subX, eqY, 16 * invZ, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Ecumenopolis multi-scale architectural LOD
    if (meta.preset === 'ecumenopolis') {
      const detail = clamp((zoom - 0.8) / 1.5, 0, 1);
      if (detail > 0.02) {
        ctx.save();
        ctx.clip(cache.landMaskPath, 'evenodd');

        // Structural plate seams (tectonic sector divisions)
        ctx.lineJoin = 'round';
        ctx.strokeStyle = `rgba(6, 10, 16, ${0.5 * detail})`;
        ctx.lineWidth = 2.6 * invZ;
        for (let i = 0; i < cache.ecoSeams.length; i++) {
          if (!bboxOverlaps(cache.ecoSeamBoxes[i], view, 2)) continue;
          this.strokeChain(ctx, cache.ecoSeams[i], true);
        }
        ctx.strokeStyle = `rgba(150, 186, 206, ${0.28 * detail})`;
        ctx.lineWidth = Math.max(0.55, 0.85 * invZ);
        for (let i = 0; i < cache.ecoSeams.length; i++) {
          if (!bboxOverlaps(cache.ecoSeamBoxes[i], view, 2)) continue;
          this.strokeChain(ctx, cache.ecoSeams[i], true);
        }

        // Macro plating grid
        const coarseX = mesh.width / 14;
        const coarseY = mesh.height / 7;
        const drawGrid = (stepX: number, stepY: number, alpha: number, widthPx: number, offset = 0) => {
          ctx.strokeStyle = `rgba(8, 14, 20, ${alpha})`;
          ctx.lineWidth = widthPx * invZ;
          ctx.beginPath();
          const startX = Math.floor(view.x0 / stepX) * stepX + offset;
          for (let x = startX; x <= view.x1; x += stepX) {
            ctx.moveTo(x, Math.max(0, view.y0));
            ctx.lineTo(x, Math.min(mesh.height, view.y1));
          }
          const startY = Math.floor(view.y0 / stepY) * stepY + offset;
          for (let y = startY; y <= view.y1; y += stepY) {
            ctx.moveTo(Math.max(0, view.x0), y);
            ctx.lineTo(Math.min(mesh.width, view.x1), y);
          }
          ctx.stroke();
          ctx.strokeStyle = `rgba(178, 206, 220, ${alpha * 0.5})`;
          ctx.lineWidth = Math.max(0.4, (widthPx - 1.1)) * invZ;
          ctx.stroke();
        };
        drawGrid(coarseX, coarseY, 0.34 * detail, 2.4);
        if (zoom > 1.45) drawGrid(coarseX / 2, coarseY / 2, 0.2 * detail, 1.5);
        if (zoom > 2.5) drawGrid(coarseX / 4, coarseY / 4, 0.13 * detail, 1.0);

        // Industrial sector blocks
        if (zoom > 1.55) {
          const blockAlpha = clamp((zoom - 1.55) / 1.3, 0, 1) * detail;
          ctx.globalAlpha = blockAlpha;
          for (const b of cache.ecoBlocks) {
            if (b.x + b.w < view.x0 || b.x > view.x1 || b.y + b.h < view.y0 || b.y > view.y1) continue;
            ctx.fillStyle = b.fill;
            ctx.fillRect(b.x, b.y, b.w, b.h);
            ctx.strokeStyle = b.edge;
            ctx.lineWidth = 0.55 * invZ;
            ctx.strokeRect(b.x, b.y, b.w, b.h);
          }
          ctx.globalAlpha = 1;
        }
        ctx.restore();
      }
    }

    // 3. Elevation contours (topographic atlas detail at close range)
    if (zoom > 1.1 && cache.elevationContours.length > 0) {
      const alpha = clamp((zoom - 1.0) / 1.2, 0, 0.38);
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = `rgba(14, 22, 20, ${alpha})`;
      ctx.lineWidth = Math.max(0.55 * invZ, 0.12);
      const stride = zoom > 2.2 ? 1 : zoom > 1.6 ? 2 : 3;
      for (let i = 0; i < cache.elevationContours.length; i++) {
        const c = cache.elevationContours[i];
        if (c.band % stride !== 0) continue;
        if (!bboxOverlaps(c.bbox, view)) continue;
        this.strokeChain(ctx, c.pts, false);
      }
      ctx.restore();
    }

    // 3b. Crisp per-cell relief at close range (batched, clip-free)
    if (zoom > 1.55) {
      const strength = clamp((zoom - 1.55) / 1.5, 0, 1) * 0.5;
      const lit = new Path2D();
      const shadow = new Path2D();
      const verts = mesh.vertices;
      let cellCount = 0;
      for (let i = 0; i < mesh.cellCount; i++) {
        const cx = mesh.centroids[i * 2];
        const cy = mesh.centroids[i * 2 + 1];
        if (cx < view.x0 - 8 || cx > view.x1 + 8 || cy < view.y0 - 8 || cy > view.y1 + 8) continue;
        if (geo.isWater[i] !== 0) continue;
        const delta = cache.cellShade[i] - 1;
        if (Math.abs(delta) < 0.02) continue;
        const poly = mesh.cellVertices[i];
        if (!poly || poly.length < 3) continue;
        const target = delta > 0 ? lit : shadow;
        target.moveTo(verts[poly[0] * 2], verts[poly[0] * 2 + 1]);
        for (let k = 1; k < poly.length; k++) {
          target.lineTo(verts[poly[k] * 2], verts[poly[k] * 2 + 1]);
        }
        target.closePath();
        cellCount++;
      }
      if (cellCount > 0) {
        ctx.save();
        ctx.globalAlpha = clamp(strength * 0.5, 0, 0.3);
        ctx.fillStyle = '#fff6dc';
        ctx.fill(lit);
        ctx.fillStyle = '#04101c';
        ctx.fill(shadow);
        ctx.restore();
      }
    }

    // 4. High-zoom crisp coastline (keeps 6x views razor-sharp over the cached raster)
    if (zoom > 1.55) {
      const crisp = clamp((zoom - 1.55) / 1.2, 0, 1);
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(146, 216, 240, ${0.16 * crisp})`;
      ctx.lineWidth = 3.4 * invZ;
      for (let i = 0; i < cache.coastChains.length; i++) {
        if (!bboxOverlaps(cache.coastBBoxes[i], view)) continue;
        this.strokeChain(ctx, cache.coastChains[i], cache.coastClosed[i]);
      }
      ctx.strokeStyle = `rgba(4, 12, 20, ${0.72 * crisp})`;
      ctx.lineWidth = Math.max(1.05 * invZ, 0.16);
      for (let i = 0; i < cache.coastChains.length; i++) {
        if (!bboxOverlaps(cache.coastBBoxes[i], view)) continue;
        this.strokeChain(ctx, cache.coastChains[i], cache.coastClosed[i]);
      }
      ctx.strokeStyle = `rgba(8, 24, 34, ${0.45 * crisp})`;
      ctx.lineWidth = Math.max(0.8 * invZ, 0.14);
      for (let i = 0; i < cache.lakeChains.length; i++) {
        if (!bboxOverlaps(cache.lakeBBoxes[i], view)) continue;
        this.strokeChain(ctx, cache.lakeChains[i], cache.lakeClosed[i]);
      }
      ctx.restore();
    }

    // 5. City-light footprints: land-verified, screen-sized, strictly dry cells
    if (layers.settlementLights && zoom > 0.85) {
      const lightAlpha =
        clamp((zoom - 0.85) / 0.7, 0, 1) *
        clamp(LIGHT_MODES_ALPHA[layers.baseMode] * (layers.sprawl ? 2.0 : 1.5), 0.16, 1);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      for (const st of settlements.list) {
        if (geo.isWater[st.cellId] !== 0) continue;
        const x = mesh.centroids[st.cellId * 2];
        const y = mesh.centroids[st.cellId * 2 + 1];
        if (x < view.x0 - 20 || x > view.x1 + 20 || y < view.y0 - 20 || y > view.y1 + 20) continue;
        const peak = cache.settlementGlow.get(st.id) ?? 0.2;
        const radius = cache.settlementRadius.get(st.id) ?? 2;
        const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
        g.addColorStop(0, `rgba(255, 216, 156, ${0.62 * peak * lightAlpha})`);
        g.addColorStop(0.42, `rgba(248, 178, 98, ${0.28 * peak * lightAlpha})`);
        g.addColorStop(1, 'rgba(248, 168, 88, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = Math.min(1, lightAlpha * 1.15);
      const stride = zoom > 2.4 ? 1 : 2;
      let drawn = 0;
      for (let si = 0; si < cache.specks.length; si += stride) {
        const sp = cache.specks[si];
        if (sp.x < view.x0 || sp.x > view.x1 || sp.y < view.y0 || sp.y > view.y1) continue;
        if (sp.cellId >= 0 && geo.isWater[sp.cellId] !== 0) continue;
        ctx.fillStyle = sp.color;
        const screenSize = 1.15 + sp.size * 2.1;
        const worldSize = screenSize * invZ;
        ctx.fillRect(sp.x, sp.y, worldSize, worldSize);
        if (++drawn > 6000) break;
      }
      ctx.restore();

      // Re-assert the shoreline ink above the light wash so coastlines stay crisp
      if (zoom > 1.55) {
        ctx.save();
        ctx.strokeStyle = 'rgba(4, 12, 20, 0.6)';
        ctx.lineWidth = Math.max(1.0 * invZ, 0.16);
        ctx.lineJoin = 'round';
        for (let i = 0; i < cache.coastChains.length; i++) {
          if (!bboxOverlaps(cache.coastBBoxes[i], view)) continue;
          this.strokeChain(ctx, cache.coastChains[i], cache.coastClosed[i]);
        }
        ctx.restore();
      }
    }

    // 6. Faction borders (organic, dark casing + dashed ink)
    if (layers.borders && cache.borderChains.length > 0) {
      const borderAlpha = clamp((3.6 - zoom) / 1.2, 0.12, 1);
      ctx.save();
      ctx.globalAlpha = borderAlpha;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(7, 11, 17, 0.6)';
      ctx.lineWidth = Math.max(2.1 * invZ, 0.3);
      for (let i = 0; i < cache.borderChains.length; i++) {
        if (!bboxOverlaps(cache.borderBBoxes[i], view)) continue;
        this.strokeChain(ctx, cache.borderChains[i], cache.borderClosed[i]);
      }
      ctx.strokeStyle = layers.baseMode === 'factions' ? 'rgba(242, 247, 252, 0.56)' : 'rgba(232, 212, 168, 0.42)';
      ctx.lineWidth = Math.max(0.95 * invZ, 0.18);
      ctx.setLineDash([5.2 * invZ, 3.4 * invZ]);
      for (let i = 0; i < cache.borderChains.length; i++) {
        if (!bboxOverlaps(cache.borderBBoxes[i], view)) continue;
        this.strokeChain(ctx, cache.borderChains[i], cache.borderClosed[i]);
      }
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 7. Rivers — Catmull-Rom splines, tapered headwater→mouth, clean lake cut-offs
    if (layers.rivers && cache.rivers.length > 0) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const riverColor =
        meta.preset === 'alien_biosphere'
          ? [84, 178, 186]
          : meta.preset === 'ecumenopolis'
          ? [66, 192, 208]
          : [55, 174, 224];
      // Stroke all banks before filling so confluences have no dark seam.
      const visible: { ribbon: Path2D; inner: Path2D }[] = [];
      ctx.strokeStyle = 'rgba(5, 18, 30, 0.58)';
      ctx.lineWidth = Math.max(0.72 * invZ, 0.28);
      for (const rv of cache.rivers) {
        if (!bboxOverlaps(rv.bbox, view)) continue;
        const widthsWorld = rv.widths.map(
          (w) => w * invZ * clamp(1.08 + zoom * 0.29, 1.2, 3.2)
        );
        const ribbon = buildRibbonPath(rv.pts, widthsWorld);
        ctx.stroke(ribbon);
        visible.push({ ribbon, inner: buildRibbonPath(rv.pts, widthsWorld.map(w => w * 0.38)) });
      }
      for (const { ribbon, inner } of visible) {
        ctx.fillStyle = `rgba(${riverColor[0] + 18}, ${riverColor[1] + 18}, ${riverColor[2] + 14}, 0.95)`;
        ctx.fill(ribbon);
        ctx.fillStyle = 'rgba(178, 226, 244, 0.28)';
        ctx.fill(inner);
      }
      ctx.restore();
    }

    if(layers.frontlines){
      if(this.fronts?.political!==world.factions||this.fronts.rivers!==geo.rivers){
        const paths=[new Path2D(),new Path2D()];
        for(const {relation,edge:[a,b,c,d]} of frontlines(world)){
          const path=paths[relation==='Rival'?0:1];path.moveTo(a,b);path.lineTo(c,d);
        }
        this.fronts={political:world.factions,rivers:geo.rivers,paths};
      }
      ctx.save();
      this.fronts.paths.forEach((path,i)=>{
        const color=i?'#ffbb45':'#ff414c';
        ctx.setLineDash([]);ctx.strokeStyle=color+'48';ctx.lineWidth=8*invZ;ctx.stroke(path);
        ctx.strokeStyle=color;ctx.setLineDash([4*invZ,2*invZ]);ctx.lineWidth=5*invZ;ctx.stroke(path);
        ctx.strokeStyle='#291019';ctx.lineWidth=1.6*invZ;ctx.stroke(path);
      });ctx.restore();
    }
    // 8. Transit networks
    if (layers.transit) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const selectedRoutes = new Set<number>();
      if (selectedSettlementId !== null) {
        const sel = cityById(settlements, selectedSettlementId)!;
        if (sel) for (const rid of sel.connectedRouteIds) selectedRoutes.add(rid);
      }

      const active = networks.transitTechs.filter(t => t.enabled);
      const laneCounts = new Map<string, number>();
      for (const tech of active) {
        const mode = tech.physicsMode;
        const portal = mode === 'instant_link';
        const orbital = mode === 'orbital_arc';
        const lane = laneCounts.get(mode) ?? 0;
        laneCounts.set(mode, lane + 1);
        const gates = new Set<number>();
        for (const route of networks.routes) {
          if (route.techId !== tech.id) continue;
          const isSel = selectedRoutes.has(route.id);
          const pts = cache.routePaths.get(route.id);
          if (!pts) continue;
          if (portal) {
            for (const c of route.cellPath) gates.add(c);
            if (layers.portalTethers === false) continue;
          }
          ctx.beginPath();
          ctx.moveTo(pts[0], pts[1]);
          if (orbital || portal) {
            const [ax, ay, bx, by] = pts;
            const distance = Math.hypot(bx - ax, by - ay) || 1;
            const lift = Math.min(0.18, 140 / distance) * (1 + lane * 0.55) * (portal ? -1 : 1);
            const bend = ax <= bx ? lift : -lift;
            ctx.quadraticCurveTo((ax + bx) / 2 + (by - ay) * bend, (ay + by) / 2 - (bx - ax) * bend, bx, by);
          } else {
            if (!bboxOverlaps(polylineBBox(pts), view, 8 * invZ)) continue;
            // Fan out coincident technologies while keeping terminals anchored.
            const arc = tech.lineStyle === 'arc';
            const offset = (lane * 2.6 + (arc ? 2 : 0)) * invZ;
            for (let p = 2; p < pts.length; p += 2) {
              const next = Math.min(pts.length - 2, p + 2);
              const dx = pts[next] - pts[p - 2], dy = pts[next + 1] - pts[p - 1];
              const shift = offset * Math.sin(Math.PI * p / (pts.length - 2)) / (Math.hypot(dx, dy) || 1);
              ctx.lineTo(pts[p] + shift * dy, pts[p + 1] - shift * dx);
            }
          }
          ctx.globalAlpha = isSel ? 1 : selectedRoutes.size ? 0.23 : portal ? 0.38 :
            mode === 'surface_path' ? 0.85 : zoom < 0.6 ? 0.46 : 0.68;
          ctx.lineWidth = (isSel ? 2.3 : mode === 'surface_path' ? 1.35 : 1.15) * invZ;
          if (mode === 'surface_path' || isSel) {
            ctx.strokeStyle = 'rgba(6,12,21,0.62)';
            ctx.lineWidth += 1.4 * invZ;
            ctx.stroke();
            ctx.lineWidth -= 1.4 * invZ;
          }
          ctx.strokeStyle = tech.color;
          ctx.setLineDash(tech.lineStyle === 'dotted' ? [0.6 * invZ, 3.5 * invZ] :
            tech.lineStyle === 'dashed' ? [5 * invZ, 4 * invZ] : []);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (portal) {
          ctx.save();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = ctx.shadowColor = tech.color;
          ctx.shadowBlur = 6;
          ctx.lineWidth = 1.8 * invZ;
          for (const cell of gates) {
            ctx.beginPath();
            ctx.arc(mesh.centroids[2 * cell], mesh.centroids[2 * cell + 1], (10 + lane * 3) * invZ, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
      ctx.restore();
    }

    // 9. Mega-Seawalls
    if (layers.seawalls && networks.seawalls.length > 0) {
      ctx.save();
      ctx.lineCap = 'square';
      const visible = networks.seawalls.filter(
        (sw) =>
          Math.max(sw.ax, sw.bx) >= view.x0 &&
          Math.min(sw.ax, sw.bx) <= view.x1 &&
          Math.max(sw.ay, sw.by) >= view.y0 &&
          Math.min(sw.ay, sw.by) <= view.y1
      );
      ctx.strokeStyle = 'rgba(5, 9, 15, 0.94)';
      ctx.lineWidth = 5.0 * invZ;
      ctx.beginPath();
      for (const sw of visible) {
        ctx.moveTo(sw.ax, sw.ay);
        ctx.lineTo(sw.bx, sw.by);
      }
      ctx.stroke();
      ctx.strokeStyle = '#6ad4e6';
      ctx.lineWidth = 2.6 * invZ;
      ctx.stroke();
      ctx.strokeStyle = '#f2c166';
      ctx.lineWidth = 1.1 * invZ;
      ctx.setLineDash([2.6 * invZ, 3 * invZ]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 10. Strategic deposits
    if (layers.resourceNodes) {
      ctx.save();
      const r = clamp(3.6 * invZ, 1.8, 7);
      for (const dep of resources.deposits) {
        const x = mesh.centroids[dep.cellId * 2];
        const y = mesh.centroids[dep.cellId * 2 + 1];
        if (x < view.x0 || x > view.x1 || y < view.y0 || y > view.y1) continue;
        const col = RESOURCE_META[dep.type].color;
        ctx.fillStyle = 'rgba(8, 12, 18, 0.82)';
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2 * invZ;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (zoom > 1.35) {
          ctx.fillStyle = col;
          ctx.font = `600 ${Math.round(8.5 * invZ)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.fillText(RESOURCE_META[dep.type].short, x, y + r + 8 * invZ);
        }
      }
      ctx.restore();
    }

    // 11. Settlement glyphs
    if (layers.settlements) {
      ctx.save();
      const sorted = [...settlements.list].sort(
        (a, b) => SETTLEMENT_TIER_META[b.tier].rank - SETTLEMENT_TIER_META[a.tier].rank
      );
      for (const s of sorted) {
        const x = mesh.centroids[s.cellId * 2];
        const y = mesh.centroids[s.cellId * 2 + 1];
        if (x < view.x0 - 12 || x > view.x1 + 12 || y < view.y0 - 12 || y > view.y1 + 12) continue;
        this.drawSettlementGlyph(ctx, s, x, y, invZ, s.id === selectedSettlementId, geo.isWater[s.cellId] !== 0);
      }
      ctx.restore();
    }
    if(layers.orbital)drawOrbit(ctx,world,invZ);
    if(layers.transit && networks.boundaryExits.length)drawExits(ctx,world,invZ,selectedSettlementId);
  }

  private drawSettlementGlyph(
    ctx: CanvasRenderingContext2D,
    s: SettlementRecord,
    x: number,
    y: number,
    invZ: number,
    selected: boolean,
    offshore: boolean
  ): void {
    const meta = SETTLEMENT_TIER_META[s.tier];
    const scale = selected ? 1.25 : s.isRegionalDetail ? 0.72 : 1.0;
    const base =
      (s.tier === 'Orbital Elevator'
        ? 6.2
        : s.tier === 'Megacity'
        ? 5.0
        : s.tier === 'Arcology' || s.tier === 'Spaceport' || s.tier === 'Terraforming Hub'
        ? 3.8
        : 2.9) *
      invZ *
      scale;

    ctx.lineWidth = 1.35 * invZ;

    if (s.tier === 'Orbital Elevator') {
      ctx.fillStyle = 'rgba(10, 14, 20, 0.9)';
      ctx.strokeStyle = meta.color;
      ctx.beginPath();
      ctx.arc(x, y, base * 1.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = meta.color;
      ctx.beginPath();
      ctx.moveTo(x, y - base * 0.8);
      ctx.lineTo(x + base * 0.8, y);
      ctx.lineTo(x, y + base * 0.8);
      ctx.lineTo(x - base * 0.8, y);
      ctx.closePath();
      ctx.fill();
    } else if (s.tier === 'Megacity') {
      ctx.fillStyle = 'rgba(10, 14, 20, 0.9)';
      ctx.strokeStyle = s.seawallProtected ? '#6ad4e6' : meta.color;
      ctx.beginPath();
      ctx.arc(x, y, base, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = s.isCapital ? '#f2c166' : meta.color;
      ctx.beginPath();
      ctx.arc(x, y, base * 0.48, 0, Math.PI * 2);
      ctx.fill();
    } else if (s.tier === 'Arcology') {
      ctx.fillStyle = 'rgba(10, 14, 20, 0.88)';
      ctx.strokeStyle = meta.color;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 6;
        const px = x + Math.cos(a) * base;
        const py = y + Math.sin(a) * base;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (s.tier === 'Spaceport') {
      ctx.fillStyle = 'rgba(10, 14, 20, 0.88)';
      ctx.strokeStyle = meta.color;
      ctx.beginPath();
      ctx.moveTo(x, y - base * 1.1);
      ctx.lineTo(x + base, y + base * 0.8);
      ctx.lineTo(x - base, y + base * 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (s.tier === 'Seastead' || offshore) {
      ctx.fillStyle = 'rgba(10, 22, 34, 0.88)';
      ctx.strokeStyle = meta.color;
      ctx.beginPath();
      ctx.arc(x, y, base, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - base * 0.6, y);
      ctx.lineTo(x + base * 0.6, y);
      ctx.stroke();
    } else if (s.tier === 'Terraforming Hub') {
      ctx.fillStyle = 'rgba(10, 20, 16, 0.88)';
      ctx.strokeStyle = meta.color;
      ctx.beginPath();
      ctx.arc(x, y, base, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = meta.color;
      ctx.fillRect(x - base * 0.32, y - base * 0.32, base * 0.64, base * 0.64);
    } else if (s.tier === 'Mining Outpost') {
      ctx.fillStyle = s.isFlooded ? 'rgba(60, 90, 110, 0.7)' : 'rgba(12, 14, 18, 0.86)';
      ctx.strokeStyle = s.isFlooded ? '#6c8ea4' : meta.color;
      ctx.fillRect(x - base * 0.78, y - base * 0.78, base * 1.56, base * 1.56);
      ctx.strokeRect(x - base * 0.78, y - base * 0.78, base * 1.56, base * 1.56);
    } else {
      ctx.fillStyle = meta.color;
      ctx.strokeStyle = 'rgba(8, 12, 18, 0.9)';
      ctx.beginPath();
      ctx.arc(x, y, base * 0.72, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  private drawCellOutline(
    ctx: CanvasRenderingContext2D,
    world: WorldState,
    cellId: number,
    color: string,
    lineWidth: number
  ): void {
    const poly = world.mesh.cellVertices[cellId];
    if (!poly || poly.length < 3) return;
    const verts = world.mesh.vertices;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(verts[poly[0] * 2], verts[poly[0] * 2 + 1]);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(verts[poly[i] * 2], verts[poly[i] * 2 + 1]);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------- labels

  private drawLabels(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    world: WorldState,
    camera: CameraState,
    layers: LayerVisibility,
    selectedSettlementId: number | null,
    labelScale = 1
  ): void {
    const toScreen = (wx: number, wy: number): [number, number] => [
      (wx - camera.x) * camera.zoom + viewW * 0.5,
      (wy - camera.y) * camera.zoom + viewH * 0.5,
    ];
    const placed: AABB[] = [];
    const collides = (box: AABB): boolean => {
      for (const b of placed) {
        if (box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0) return true;
      }
      return false;
    };

    const tryDraw = (
      text: string,
      sx: number,
      sy: number,
      font: string,
      fill: string,
      haloColor: string,
      haloW: number,
      align: CanvasTextAlign = 'center',
      padX = 4,
      padY = 2,
      force = false,
      uppercase = false
    ): boolean => {
      const label = uppercase ? text.toUpperCase() : text;
      if (sx < -180 || sx > viewW + 180 || sy < -50 || sy > viewH + 50) return false;
      ctx.font = font;
      const w = ctx.measureText(label).width;
      const h = parseInt(font.match(/(\d+)px/)?.[1] ?? '11', 10) * 1.18;
      const x0 = align === 'center' ? sx - w * 0.5 - padX : align === 'left' ? sx - padX : sx - w - padX;
      const y0 = sy - h * 0.76 - padY;
      const box: AABB = { x0, y0, x1: x0 + w + padX * 2, y1: y0 + h + padY * 2 };
      if (!force && collides(box)) return false;
      placed.push(box);

      ctx.textAlign = align;
      ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round';
      if (haloW > 0) {
        ctx.strokeStyle = haloColor;
        ctx.lineWidth = haloW;
        ctx.strokeText(label, sx, sy);
      }
      ctx.fillStyle = fill;
      ctx.fillText(label, sx, sy);
      return true;
    };

    const z = camera.zoom;
    // Macro cartography fades away as the viewer moves into a local city view
    const macroAlpha = clamp((2.75 - z) / 0.65, 0, 1);
    const spaced = (s: string) => s.toUpperCase().split('').join(' ');

    // Selected settlement
    if (selectedSettlementId !== null && layers.settlements) {
      const s = cityById(world.settlements, selectedSettlementId)!;
      if (s) {
        const [sx, sy] = toScreen(world.mesh.centroids[s.cellId * 2], world.mesh.centroids[s.cellId * 2 + 1]);
        tryDraw(
          s.name,
          sx,
          sy - 14,
          `700 ${Math.round(12.5 * labelScale)}px "Inter", system-ui, sans-serif`,
          '#ffffff',
          'rgba(5, 10, 16, 0.94)',
          4.2 * labelScale,
          'center',
          6 * labelScale,
          3 * labelScale,
          true
        );
      }
    }

    // Settlements: strict tier priority + bounding-box collision culling
    if (layers.settlements) {
      const sorted = [...world.settlements.list].sort((a, b) => {
        const ra = SETTLEMENT_TIER_META[a.tier].rank - (a.isCapital ? 0.6 : 0) - (a.seawallProtected ? 0.1 : 0);
        const rb = SETTLEMENT_TIER_META[b.tier].rank - (b.isCapital ? 0.6 : 0) - (b.seawallProtected ? 0.1 : 0);
        return ra - rb || b.population - a.population;
      });
      for (const s of sorted) {
        if (s.id === selectedSettlementId) continue;
        const m = SETTLEMENT_TIER_META[s.tier];
        if (z < m.minZoomLabel && !s.isCapital) continue;
        const [sx, sy] = toScreen(world.mesh.centroids[s.cellId * 2], world.mesh.centroids[s.cellId * 2 + 1]);
        const isMajor = m.rank <= 2 || s.isCapital;
        const baseSize = z > 3 ? (s.tier === 'Orbital Elevator' ? 13 : isMajor ? 12 : 10.8) : s.tier === 'Orbital Elevator' ? 11.5 : isMajor ? 10.5 : 9.2;
        const fontSize = Math.round(baseSize * labelScale);
        const font = `${isMajor ? 700 : 600} ${fontSize}px "Inter", system-ui, sans-serif`;
        const fill =
          s.tier === 'Orbital Elevator'
            ? '#f6d389'
            : s.seawallProtected
            ? '#bdf0f7'
            : s.isCapital
            ? '#f2e7cf'
            : isMajor
            ? '#f0f5f9'
            : '#c9d5e1';
        tryDraw(
          s.name,
          sx,
          sy - (isMajor ? 11 : 8) * labelScale,
          font,
          fill,
          'rgba(5, 10, 16, 0.9)',
          3.4 * labelScale,
          'center',
          4.5 * labelScale,
          2 * labelScale
        );
      }
    }

    // Megaregion corridors
    if (layers.sprawl && z >= 0.72 && z <= 2.6) {
      const a = clamp((2.6 - z) / 0.4, 0, 1) * clamp((z - 0.72) / 0.3, 0, 1);
      ctx.globalAlpha = a;
      const topRegions = [...world.settlements.megaregions]
        .sort((a, b) => b.totalPopulation - a.totalPopulation)
        .slice(0, 4);
      for (const mr of topRegions) {
        const [sx, sy] = toScreen(mr.centroidX, mr.centroidY + 13);
        tryDraw(
          spaced(mr.name),
          sx,
          sy,
          `600 ${Math.round(9.2 * labelScale)}px "JetBrains Mono", monospace`,
          'rgba(244, 208, 134, 0.82)',
          'rgba(5, 10, 16, 0.85)',
          2.8 * labelScale,
          'center',
          6 * labelScale,
          3 * labelScale
        );
      }
      ctx.globalAlpha = 1;
    }

    // Polity labels (macro cartography)
    if ((layers.borders || layers.baseMode === 'factions') && macroAlpha > 0.02 && z >= 0.4) {
      ctx.globalAlpha = macroAlpha;
      for (const f of world.factions.list) {
        if (f.territoryCells.length < 35) continue;
        const [sx, sy] = toScreen(f.centroidX, f.centroidY);
        tryDraw(
          spaced(f.name),
          sx,
          sy,
          `700 ${Math.round(13 * labelScale)}px "Inter", system-ui, sans-serif`,
          layers.baseMode === 'factions' ? 'rgba(248, 251, 254, 0.94)' : 'rgba(255, 255, 255, 0.92)',
          'rgba(4, 8, 13, 0.9)',
          4.2 * labelScale,
          'center',
          11 * labelScale,
          5 * labelScale
        );
      }
      ctx.globalAlpha = 1;
    }

    // Continents & oceans (macro cartography)
    if (macroAlpha > 0.02) {
      ctx.globalAlpha = macroAlpha;
      const N = world.mesh.cellCount;
      const major = world.mesh.landmasses
        .filter((l) => {
          if (l.isManual) return true;
          if (!l.isMajor) return false;
          if (l.kind === 'continent' || l.kind === 'ocean') return true;
          if (l.kind === 'sea') return l.cellCount > N * 0.028 && z > 1.0;
          return false;
        })
        .sort((a, b) => Number(b.isManual) - Number(a.isManual) || b.cellCount - a.cellCount)
        .slice(0, 14);
      for (const lm of major) {
        const [sx, sy] = toScreen(lm.centroidX, lm.centroidY);
        const isWater = lm.kind === 'ocean' || lm.kind === 'sea';
        const size = Math.round((lm.kind === 'continent' ? 14.5 : lm.kind === 'ocean' ? 14 : 10.5) * labelScale);
        tryDraw(
          spaced(lm.name),
          sx,
          sy,
          `${isWater ? 'italic 500' : '700'} ${size}px "Inter", system-ui, sans-serif`,
          isWater ? 'rgba(150, 202, 228, 0.56)' : 'rgba(242, 238, 226, 0.5)',
          'rgba(4, 8, 13, 0.6)',
          2.8 * labelScale,
          'center',
          12 * labelScale,
          6 * labelScale
        );
      }
      ctx.globalAlpha = 1;
    }
  }

  // ---------------------------------------------------------------- export

  async exportHighResPNG(world: WorldState, layers: LayerVisibility): Promise<Blob> {
    const cache = this.ensureGeo(world);
    const longest=Math.max(world.mesh.width,world.mesh.height);
    const mapW=Math.round(3200*world.mesh.width/longest);
    const mapH=Math.round(3200*world.mesh.height/longest);
    const footerH = 100;
    const canvas = document.createElement('canvas');
    canvas.width = mapW;
    canvas.height = mapH + footerH;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Unable to create export canvas');

    const scale = mapW / world.mesh.width;
    this.paintBase(ctx, scale, world, cache, layers.baseMode);

    // Relief + urban glow
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (layers.baseMode === 'factions') ctx.drawImage(cache.territory,0,0,world.mesh.width,world.mesh.height);
    if (layers.hillshade) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = layers.baseMode === 'sprawl' ? 0.55 : 0.95;
      ctx.drawImage(cache.hillshade, 0, 0, world.mesh.width, world.mesh.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(LIGHT_MODES_ALPHA[layers.baseMode] * 1.25, 0, 1);
    ctx.drawImage(cache.urbanGlow, 0, 0, world.mesh.width, world.mesh.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    // Relief emphasis at close range (second multiply keeps mountains physical)
    if (layers.hillshade && scale > 1.5) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = clamp((scale - 1.5) / 2.5, 0, 1) * 0.55;
      ctx.drawImage(cache.hillshade, 0, 0, world.mesh.width, world.mesh.height);
      ctx.restore();
    }

    const view: ViewBounds = { x0: 0, y0: 0, x1: world.mesh.width, y1: world.mesh.height };
    const invZ = 1.35 / scale;
    this.drawCartography(ctx, world, cache, layers, invZ, scale, view, null);
    ctx.restore();

    // High-resolution vector specks for the poster
    if (layers.sprawl) {
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clip(cache.landMaskPath, 'evenodd');
      ctx.globalCompositeOperation = 'screen';
      for (const s of cache.specks) {
        ctx.fillStyle = s.color;
        const sz = Math.max(0.32, s.size * 1.1);
        ctx.fillRect(s.x, s.y, sz, sz);
      }
      ctx.restore();
    }

    if (layers.labels) {
      const cam: CameraState = { x: world.mesh.width / 2, y: world.mesh.height / 2, zoom: scale };
      this.drawLabels(ctx, mapW, mapH, world, cam, layers, null, 1.35);
    }

    // Footer cartouche
    ctx.fillStyle = '#070c12';
    ctx.fillRect(0, mapH, mapW, footerH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, mapH + 1);
    ctx.lineTo(mapW, mapH + 1);
    ctx.stroke();

    const preset = PRESET_CATALOG[world.meta.preset];
    ctx.fillStyle = '#e9f0f6';
    ctx.font = '700 30px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(world.meta.name.toUpperCase(), 38, mapH + 48);
    ctx.fillStyle = '#8b9bb0';
    ctx.font = '400 16px "JetBrains Mono", monospace';
    ctx.fillText(
      `${preset.name.toUpperCase()}  ·  SEED ${world.meta.seed}  ·  EPOCH ${world.meta.year}  ·  R=${world.meta.planetRadiusKm.toLocaleString()} KM  ·  SEA +${world.meta.seaLevelOffsetM}M  ·  LAYER: ${layers.baseMode.toUpperCase()}`,
      38,
      mapH + 76
    );
    ctx.textAlign = 'right';
    ctx.fillStyle = '#6ad4e6';
    ctx.font = '700 16px "JetBrains Mono", monospace';
    ctx.fillText('MERIDIAN // PLANETARY CARTOGRAPHY ENGINE', mapW - 38, mapH + 48);
    ctx.fillStyle = '#64748b';
    ctx.font = '400 13px "JetBrains Mono", monospace';
    ctx.fillText(
      `${world.mesh.cellCount.toLocaleString()} VORONOI CELLS  ·  ${world.meta.stats.settlementCount} SETTLEMENTS  ·  ${world.meta.stats.factionCount} POLITIES  ·  ${world.meta.stats.seawallLengthKm.toLocaleString()} KM SEAWALL`,
      mapW - 38,
      mapH + 74
    );

    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG encoding failed.'));
      }, 'image/png');
    });
  }
}
