import { describe, expect, it } from 'vitest';
import { leastSquares } from './gaze';

describe('leastSquares', () => {
  it('fits a line exactly with no ridge, and never shrinks the intercept', () => {
    const X = Array.from({ length: 10 }, (_, i) => [1, i]);
    const y = X.map(([, x]) => 4 + 0.5 * x);
    expect(leastSquares(X, y).map((w) => Number(w.toFixed(6)))).toEqual([4, 0.5]);
    const [b, w] = leastSquares(X, y, 1e6);
    expect(Math.abs(w)).toBeLessThan(0.01);
    expect(b).toBeCloseTo(y.reduce((s, v) => s + v, 0) / y.length, 1);
  });
});
