import { describe, expect, it } from 'vitest';
import { mulberry32 } from '@/lib/random';
import { create, gradCheck } from './tinyTransformer';

describe('tiny transformer', () => {
  it('starts from the same weights for the same seed', () => {
    const cfg = { V: 5, T: 4, d: 4, layers: 1, heads: 2, F: 8 };
    const a = create(cfg, mulberry32(3)).p;
    expect(Array.from(create(cfg, mulberry32(3)).p)).toEqual(Array.from(a));
    expect(a.some((x) => x !== 0)).toBe(true);
  });

  it('has hand-written gradients that match numerical ones', () => {
    const r = gradCheck();
    expect(r.params).toBeGreaterThan(0);
    expect(r.ok).toBe(true);
  });
});
