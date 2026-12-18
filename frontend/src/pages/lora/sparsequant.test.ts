import { describe, expect, it } from 'vitest';
import {
  coarseScale,
  dense,
  e4m3,
  elementwise,
  fp4,
  maskCounts,
  paired,
  sampleActivations,
  vrSparseQuant,
} from './sparsequant';

const U = [0.31, -2.9, 0.12, 0.64, -0.45, 0.08, 3.6, -0.27];

describe('storing activations in four bits', () => {
  it('rounds scales to three mantissa bits and values to the FP4 grid', () => {
    expect(e4m3(1)).toBe(1);
    expect(e4m3(0.6)).toBe(0.625); // between 0.5 and 1 the steps are 1/16: 0.5625, 0.625, ...
    expect(e4m3(0)).toBe(0);
    expect(fp4(2.6, 1)).toBe(3);
    expect(fp4(-0.7, 1)).toBe(-0.5);
    expect(fp4(100, 1)).toBe(6); // the grid stops at 6
    expect(coarseScale([0, 0])).toBe(1);
    expect(coarseScale(U)).toBeCloseTo(0.6, 1);
  });

  it('counts the masks on the slide: 6 paired, 36 elementwise', () => {
    expect(maskCounts()).toEqual({ paired: 6, elementwise: 36 });
  });

  it('keeps two of every four, in pairs or each quartet its own', () => {
    const p = paired(U);
    expect(p.kept.filter(Boolean)).toHaveLength(4);
    expect([0, 2, 4, 6].every((i) => Boolean(p.kept[i]) === Boolean(p.kept[i + 1]))).toBe(true); // whole pairs
    const e = elementwise(U);
    expect(e.kept.slice(0, 4).filter(Boolean)).toHaveLength(2);
    expect(e.kept.slice(4).filter(Boolean)).toHaveLength(2);
    expect(e.kept[1] && e.kept[6]).toBeTruthy(); // the two largest values are always kept
    expect(e.error).toBeLessThanOrEqual(p.error);
    expect(dense(U).kept.every(Boolean)).toBe(true);
  });

  it('two streams on two grids leave less error than dense FP4', () => {
    const v = vrSparseQuant(U);
    expect(v.error).toBeLessThan(dense(U).error);
    expect(v.kept).toContain('a2');
    for (let q = 0; q < 8; q += 4) {
      const slots = v.kept.slice(q, q + 4).reduce((n, k) => n + (k === 'both' ? 2 : k ? 1 : 0), 0);
      expect(slots).toBe(4); // four FP4 values per quartet
    }
    expect(vrSparseQuant([0, 0, 0, 0, 0, 0, 0, 0]).error).toBe(0);
  });

  it('reproduces the slides’ worked quartet: overlapping masks cut the error ninefold', () => {
    // Input 4.6, 1.0, 0.8, 0.2 with scales 1 and 0.4: the second stream corrects 4.6 − 4 = 0.6 rather than keep 0.2.
    const v = vrSparseQuant([4.6, 1.0, 0.8, 0.2], 0.4, [1, 0.4]);
    expect(v.values.map((x) => Number(x.toFixed(4)))).toEqual([4.6, 1, 0.8, 0]);
    expect(v.kept).toEqual(['both', 'a1', 'a2', null]);
    const mse = (xs: number[]) => xs.reduce((s, x, i) => s + (x - [4.6, 1.0, 0.8, 0.2][i]) ** 2, 0) / 4;
    expect(mse(v.values)).toBeCloseTo(0.01, 6);
    expect(mse([4, 1, 0.8, 0.2])).toBeCloseTo(0.09, 6); // the complementary masks' reconstruction
  });

  it('makes activation-like values: mostly small, now and then large', () => {
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const values = Array.from({ length: 50 }, () => sampleActivations(random)).flat();
    expect(values).toHaveLength(400);
    expect(values.some((v) => Math.abs(v) > 1)).toBe(true);
    expect(values.filter((v) => Math.abs(v) <= 0.8).length).toBeGreaterThan(values.length / 2);
  });
});
