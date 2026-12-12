// Deterministic PRNG (FNV-1a/Murmur mix + Mulberry32)

export function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export class SeededRNG {
  private state: number;

  constructor(seed: string | number) {
    this.state = typeof seed === 'string' ? hashSeed(seed) : seed >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
  }

  fork(salt: string | number): SeededRNG {
    const s = typeof salt === 'string' ? hashSeed(salt) : salt >>> 0;
    return new SeededRNG((this.state ^ Math.imul(s + 0x9e3779b9, 0x85ebca6b)) >>> 0);
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }

  weightedPick<T>(items: readonly T[], weights: readonly number[]): T {
    let total = 0;
    for (let i = 0; i < weights.length; i++) total += Math.max(0, weights[i]);
    if (total <= 0) return items[0];
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= Math.max(0, weights[i]);
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }

  gaussian(mean = 0, stdDev = 1): number {
    const u1 = Math.max(1e-10, this.next());
    const u2 = this.next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * stdDev;
  }

  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }
}

export function generateRandomSeedString(): string {
  const prefixes = ['KEP', 'SOL', 'ARC', 'TAU', 'LYR', 'CYG', 'VEL', 'ORI', 'ERI', 'HYD', 'MER', 'VEX'];
  const p = prefixes[Math.floor(Math.random() * prefixes.length)];
  const n = Math.floor(1000 + Math.random() * 9000);
  const s = String.fromCharCode(65 + Math.floor(Math.random() * 26));
  return `${p}-${n}${s}`;
}
