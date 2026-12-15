import { describe, expect, it } from 'vitest';
import { ridgeFit, solve } from './linalg';

describe('linalg', () => {
  it('solves a system for several right-hand sides at once, pivoting past a zero', () => {
    const X = solve(
      [
        [0, 1],
        [2, 1],
      ],
      [
        [1, 3],
        [5, 7],
      ],
    );
    expect(X.map((r) => r.map((v) => Number(v.toFixed(6))))).toEqual([
      [2, 2],
      [1, 3],
    ]);
  });

  it('gives a large answer, not NaN, for a singular system', () => {
    const [[x]] = solve([[0]], [[1]]);
    expect(Number.isFinite(x)).toBe(true);
    expect(Math.abs(x)).toBeGreaterThan(1e6);
  });

  it('fits exact data with no ridge, and shrinks every weight but the free ones', () => {
    const X = Array.from({ length: 40 }, (_, i) => [1, i / 10, (i % 5) / 5]);
    const Y = X.map(([, a, b]) => [3 + 2 * a - b, a]);
    const W = ridgeFit(X, Y, 0);
    expect(W.map((r) => r.map((v) => Number(v.toFixed(6))))).toEqual([
      [3, 0],
      [2, 1],
      [-1, 0],
    ]);
    // A heavy ridge flattens the slopes; the free intercept takes the mean instead of shrinking to 0.
    const [intercept, slope] = ridgeFit(X, Y, 1e6, [0]);
    expect(Math.abs(slope[0])).toBeLessThan(0.01);
    expect(intercept[0]).toBeCloseTo(Y.reduce((s, y) => s + y[0], 0) / Y.length, 1);
    expect(Math.abs(ridgeFit(X, Y, 1e6)[0][0])).toBeLessThan(0.1);
  });

  it('skips zero features without changing the fit', () => {
    const X = [
      [1, 0],
      [1, 1],
      [1, 2],
    ];
    expect(ridgeFit(X, [[1], [3], [5]], 0).map((r) => Number(r[0].toFixed(6)))).toEqual([1, 2]);
  });
});
