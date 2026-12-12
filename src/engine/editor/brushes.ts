import { cityById } from '../types';
import type { SettlementTier, WorldState } from '../types';
import { rebuildTerritories } from '../pipeline';
import { syncCapitals, terrainChange } from './commands';
import type { Command } from './editorStore';

export const modes = ['Inspect', 'Terrain', 'Factions', 'Settlements', 'Routes'] as const;
export const brushes = ['Raise', 'Lower', 'Smooth', 'Flatten', 'Carve Crater', 'Paint Lake / Water'] as const;
export interface Tools {
  mode: (typeof modes)[number];
  brush: (typeof brushes)[number];
  radius: number;
  strength: number;
  soft: boolean;
  faction: number;
  landOnly: boolean;
  settlement: 'Place' | 'Move' | 'Delete';
  tier: SettlementTier;
  technology: string;
  from: number | null;
}
export const defaults: Tools = {
  mode: 'Inspect',
  brush: 'Raise',
  radius: 3,
  strength: 1800,
  soft: true,
  faction: 0,
  landOnly: true,
  settlement: 'Place',
  tier: 'Megacity',
  technology: '',
  from: null,
};

export function radiusOf(w: WorldState, tool: Tools) {
  return tool.radius * Math.sqrt((w.mesh.width * w.mesh.height) / w.mesh.cellCount);
}

/** Live mutation; original values are retained only for touched cells.
 * Maximum influence per cell makes strength independent of pointer event rate. */
export class Stroke {
  readonly before = new Map<number, number>();
  private weights = new Map<number, number>();
  private last?: [number, number];
  private datum: number;
  constructor(
    private w: WorldState,
    readonly tool: Tools,
    start: number
  ) {
    this.datum = w.geophysics.baseElevation[start];
  }
  paint(x: number, y: number) {
    const { mesh, geophysics: g, meta, factions } = this.w;
    const t = this.tool;
    const radius = radiusOf(this.w, t);
    const [ax, ay] = this.last ?? [x, y];
    const dx = x - ax,
      dy = y - ay;
    this.last = [x, y];
    const values = t.mode === 'Terrain' ? g.baseElevation : factions.cellFaction;
    const changed: number[] = [];
    // Swept circle, not a row of stamps: fast drags cannot leave gaps.
    for (let i = 0; i < mesh.cellCount; i++) {
      const u = mesh.centroids[2 * i] - ax,
        v = mesh.centroids[2 * i + 1] - ay;
      const k = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy || 1)));
      const d2 = (u - k * dx) ** 2 + (v - k * dy) ** 2;
      if (d2 > radius * radius) continue;
      const d = Math.sqrt(d2) / radius;
      const weight = t.soft ? 1 - d * d : 1;
      if ((this.weights.get(i) ?? -1) >= weight && t.brush !== 'Carve Crater') continue;
      const initial = this.before.get(i) ?? values[i];
      let next = initial;
      if (t.mode === 'Factions') {
        if (g.isWater[i] && (t.landOnly || mesh.isCoastal[i] !== 2)) continue;
        if (t.faction >= factions.list.length) continue;
        next = t.faction;
      } else {
        const force = t.strength * weight;
        switch (t.brush) {
          case 'Raise':
            next += force;
            break;
          case 'Lower':
            next -= force;
            break;
          case 'Paint Lake / Water':
            next = Math.min(initial, -Math.max(1, force));
            break;
          case 'Carve Crater': {
            if ((this.weights.get(i) ?? -1) >= 1 - d) continue;
            next +=
              t.strength *
              (0.35 * Math.exp(-((d - 0.8) ** 2) / 0.012) - Math.max(0, 1 - (d / 0.76) ** 2)) *
              (t.soft ? Math.min(1, (1 - d) * 5) : 1);
            break;
          }
          case 'Flatten':
            next += (this.datum - initial) * weight * Math.min(1, t.strength / 1800);
            break;
          case 'Smooth': {
            const ns = mesh.neighbors[i];
            const avg = ns.reduce((sum, n) => sum + (this.before.get(n) ?? values[n]), 0) / ns.length;
            next += (avg - initial) * weight * Math.min(1, t.strength / 2000);
          }
        }
      }
      this.weights.set(i, t.brush === 'Carve Crater' ? 1 - d : weight);
      if (next === values[i]) {
        // A generated Seastead may have diplomatic affiliation without a sea claim.
        const sid = this.w.settlements.cellSettlement[i];
        if (t.mode !== 'Factions' || sid < 0 || cityById(this.w.settlements, sid)!.factionId === next) continue;
      }
      this.before.set(i, initial);
      values[i] = next;
      if (t.mode === 'Terrain') g.elevation[i] = values[i] - meta.seaLevelOffsetM;
      changed.push(i);
    }
    return changed;
  }
  cancel() {
    const g = this.w.geophysics;
    for (const [i, v] of this.before) {
      if (this.tool.mode === 'Factions') this.w.factions.cellFaction[i] = v;
      else {
        g.baseElevation[i] = v;
        g.elevation[i] = v - this.w.meta.seaLevelOffsetM;
      }
    }
  }
  finish(): Command | null {
    if (!this.before.size) return null;
    const terrain = this.tool.mode === 'Terrain';
    const ids = Int32Array.from(this.before.keys());
    const before = Float32Array.from(this.before.values());
    const values = terrain ? this.w.geophysics.baseElevation : this.w.factions.cellFaction;
    const after = Float32Array.from(ids, (i) => values[i]);
    const apply: Command = (w, fwd) => {
      const dst = terrain ? w.geophysics.baseElevation : w.factions.cellFaction;
      ids.forEach((id, j) => (dst[id] = fwd ? after[j] : before[j]));
    };
    if (terrain) return terrainChange(this.w, apply);
    const capitals = this.w.factions.list.map((f) => f.capitalSettlementId);
    const touched = this.before;
    const cities = this.w.settlements.list.filter((s) => touched.has(s.cellId)).map((s) => [s.id, s.factionId]);
    return (w, fwd) => {
      apply(w, fwd);
      for (const [id, owner] of cities) {
        const city = cityById(w.settlements, id)!;
        city.factionId = fwd ? w.factions.cellFaction[city.cellId] : owner;
      }
      if (!fwd) for (const f of w.factions.list) f.capitalSettlementId = capitals[f.id];
      syncCapitals(w);
      rebuildTerritories(w);
      w.factions = { ...w.factions };
    };
  }
}
