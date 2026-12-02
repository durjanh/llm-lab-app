import { describe, expect, it } from 'vitest';
import { ALGORITHMS, TIMELINES, big, measure, mosca, probabilities, searchQueries } from './quantum';

describe('the quantum arithmetic', () => {
  it('gives a qubit its measurement odds from its angle', () => {
    expect(probabilities(0)).toEqual({ p0: 1, p1: 0 });
    expect(probabilities(180).p1).toBeCloseTo(1);
    expect(probabilities(90).p1).toBeCloseTo(0.5);
    expect(probabilities(-20).p1).toBe(0); // clamped
    expect(probabilities(400).p1).toBeCloseTo(1);
  });

  it('counts the ones in a run of measurements', () => {
    let i = 0;
    const draws = [0.1, 0.6, 0.4, 0.9];
    expect(measure(0.5, 4, () => draws[i++])).toBe(2);
    expect(measure(1, 10)).toBe(10); // Math.random is always below 1
    expect(measure(0, 10)).toBe(0);
  });

  it("shows Grover's square-root speed-up", () => {
    expect(searchQueries(1_000_000)).toEqual({ classical: 500_000, grover: 786 });
  });

  it("applies Mosca's test", () => {
    expect(mosca(10, 5, 12)).toEqual({ atRisk: true, margin: -3 });
    expect(mosca(2, 3, 10)).toEqual({ atRisk: false, margin: 5 });
  });

  it('writes large numbers in words', () => {
    expect(big(786)).toBe('786');
    expect(big(500_000)).toBe('500 thousand');
    expect(big(1.5e9)).toBe('1.5 billion');
    expect(big(5e11)).toBe('500 billion');
    expect(big(2e12)).toBe('2 trillion');
    expect(big(3e6)).toBe('3 million');
  });

  it('names a replacement for everything quantum breaks', () => {
    expect(ALGORITHMS.filter((a) => a.tone === 'bad').every((a) => a.replace.includes('ML-'))).toBe(true);
    expect(TIMELINES.length).toBeGreaterThan(2);
  });
});
