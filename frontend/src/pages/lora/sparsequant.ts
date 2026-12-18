/* Four ways to store a run of activations in 4-bit floats, as the VR-SparseQuant slides describe them: dense FP4,
   Blackwell's paired 4:8 sparsity, Rubin's elementwise 2:4 sparsity, and VR-SparseQuant's two 2:4 streams on two
   grids. The same arithmetic as examples/lora/serve_lora.py, small enough to show eight values at a time. */

/** Every magnitude an E2M1 4-bit float can hold. */
export const FP4_GRID = [0, 0.5, 1, 1.5, 2, 3, 4, 6];

/** Rounds a positive scale to an 8-bit float with three mantissa bits (E4M3), as NVFP4 stores its scales. */
export function e4m3(s: number): number {
  if (s <= 0) return 0;
  const e = Math.floor(Math.log2(s)) + 1; // s = m · 2^e with m in [0.5, 1)
  const m = s / 2 ** e;
  return (Math.round(m * 16) / 16) * 2 ** e;
}

/** The nearest value on the FP4 grid at this scale. */
export function fp4(x: number, scale: number): number {
  const z = Math.abs(x) / scale;
  const nearest = FP4_GRID.reduce((best, g) => (Math.abs(g - z) < Math.abs(best - z) ? g : best), 0);
  return Math.sign(x) * nearest * scale;
}

/** The coarse grid's scale: the largest value lands on 6, the top of the grid. */
export const coarseScale = (u: number[]) => e4m3(Math.max(...u.map(Math.abs)) / 6) || 1;

/** Which positions a mask keeps, and the values stored there (zero where nothing is kept). */
export interface Encoding {
  name: string;
  /** Per position: kept by the first stream, by the second, by both, or by neither. */
  kept: ('a1' | 'a2' | 'both' | null)[];
  values: number[];
  error: number; // relative error, |u − û| / |u|
}

const relError = (u: number[], v: number[]) =>
  Math.sqrt(u.reduce((s, x, i) => s + (x - v[i]) ** 2, 0)) / (Math.sqrt(u.reduce((s, x) => s + x * x, 0)) || 1);

/** The two positions in each run of four with the largest `gain`. */
function topTwoPerQuartet(gain: number[]): boolean[] {
  const keep = gain.map(() => false);
  for (let q = 0; q < gain.length; q += 4) {
    const order = [0, 1, 2, 3].sort((a, b) => gain[q + b] - gain[q + a]);
    keep[q + order[0]] = keep[q + order[1]] = true;
  }
  return keep;
}

/** All eight values in FP4 on one grid: no sparsity. */
export function dense(u: number[]): Encoding {
  const s = coarseScale(u);
  const values = u.map((x) => fp4(x, s));
  return { name: 'Dense FP4', kept: u.map(() => 'a1'), values, error: relError(u, values) };
}

/** Blackwell's paired 4:8: the two strongest of the four adjacent pairs (6 masks per 8 values). */
export function paired(u: number[]): Encoding {
  const s = coarseScale(u);
  const energy = [0, 2, 4, 6].map((i) => u[i] ** 2 + u[i + 1] ** 2);
  const best = [0, 1, 2, 3].sort((a, b) => energy[b] - energy[a]).slice(0, 2);
  const keep = u.map((_, i) => best.includes(Math.floor(i / 2)));
  const values = u.map((x, i) => (keep[i] ? fp4(x, s) : 0));
  return {
    name: 'Paired 4:8 (Blackwell)',
    kept: keep.map((k) => (k ? 'a1' : null)),
    values,
    error: relError(u, values),
  };
}

/** Rubin's elementwise 2:4: each quartet keeps its own two largest (36 masks per 8 values). */
export function elementwise(u: number[]): Encoding {
  const s = coarseScale(u);
  const keep = topTwoPerQuartet(u.map(Math.abs));
  const values = u.map((x, i) => (keep[i] ? fp4(x, s) : 0));
  return {
    name: 'Elementwise 2:4 (Rubin)',
    kept: keep.map((k) => (k ? 'a1' : null)),
    values,
    error: relError(u, values),
  };
}

/**
 * VR-SparseQuant's joint encoder, as its slide gives it: a coarse scale s1 = Q(max|u| / 6) and a fine one
 * s2 = Q(p · s1); the first stream keeps, per quartet, the two values that lose most on the fine grid, in FP4 at
 * s1; the second takes what is left, r = u − a1, and keeps the two whose error the fine grid removes most, in FP4
 * at s2. Four FP4 values per quartet, and one position may get both. p is chosen per layer (the slides show 0.85
 * and 0.40); `scales` fixes s1 and s2 instead, as the slides' worked example does.
 */
export function vrSparseQuant(u: number[], p = 0.25, scales?: [number, number]): Encoding {
  const s1 = scales?.[0] ?? coarseScale(u);
  const s2 = scales?.[1] ?? (e4m3(p * s1) || s1);
  const gain1 = u.map((x) => (x - fp4(x, s2)) ** 2 - (x - fp4(x, s1)) ** 2);
  const k1 = topTwoPerQuartet(gain1);
  const a1 = u.map((x, i) => (k1[i] ? fp4(x, s1) : 0));
  const r = u.map((x, i) => x - a1[i]);
  const gain2 = r.map((x) => x ** 2 - (x - fp4(x, s2)) ** 2);
  const k2 = topTwoPerQuartet(gain2);
  const values = u.map((_, i) => a1[i] + (k2[i] ? fp4(r[i], s2) : 0));
  const kept = u.map((_, i) => (k1[i] && k2[i] ? 'both' : k1[i] ? 'a1' : k2[i] ? 'a2' : null));
  return { name: 'VR-SparseQuant, two streams', kept, values, error: relError(u, values) };
}

/** How many masks each pattern allows over eight values: pairs choose 2 of 4; each quartet chooses 2 of 4. */
export function maskCounts(): { paired: number; elementwise: number } {
  const choose = (n: number, k: number): number => (k === 0 ? 1 : (n * choose(n - 1, k - 1)) / k);
  return { paired: choose(4, 2), elementwise: choose(4, 2) ** 2 };
}

/** Eight activation-like values: mostly small, now and then a large one, as real activations are. */
export function sampleActivations(random: () => number): number[] {
  return Array.from({ length: 8 }, () => {
    const big = random() < 0.2;
    const v = (random() * 2 - 1) * (big ? 4 : 0.8);
    return Math.round(v * 100) / 100;
  });
}
