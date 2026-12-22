import { describe, expect, it } from 'vitest';
import { gaussian, mulberry32 } from './random';

describe('seeded random numbers', () => {
  it('gives the sequence every page was drawn with, so a change here would change every seeded demo', () => {
    const r = mulberry32(42);
    expect([r(), r(), r()]).toEqual([0.6011037519201636, 0.44829055899754167, 0.8524657934904099]);
    expect(mulberry32()()).toBe(0.6270739405881613); // the default seed is 1
  });

  it('matches the |0 spelling some pages used, for negative, large and fractional seeds', () => {
    const old = (x: number) => () => {
      x |= 0;
      x = (x + 0x6d2b79f5) | 0;
      let t = Math.imul(x ^ (x >>> 15), 1 | x);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (const seed of [0, 7, -12345, 2 ** 31, 2 ** 32 + 5, 1.5]) {
      const a = mulberry32(seed);
      const b = old(seed);
      for (let i = 0; i < 50; i++) expect(a()).toBe(b());
    }
  });

  it('draws standard normals that never take the log of zero', () => {
    expect(Number.isFinite(gaussian(() => 0))).toBe(true);
    const r = mulberry32(3);
    const xs = Array.from({ length: 4000 }, () => gaussian(r));
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
    expect(Math.abs(mean)).toBeLessThan(0.05);
    expect(Math.abs(sd - 1)).toBeLessThan(0.05);
  });
});

describe('the names pages used for their own copies', () => {
  it('are the shared generator and normal sampler, so their seeded output is unchanged', async () => {
    const kit = await import('@/pages/deep-learning/kit');
    const tiny = await import('@/pages/training/tinyTransformer');
    expect(kit.rng).toBe(mulberry32);
    expect(kit.gauss).toBe(gaussian);
    expect(tiny.seeded).toBe(mulberry32);
  });
});
