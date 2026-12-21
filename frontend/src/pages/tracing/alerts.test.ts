import { describe, expect, it } from 'vitest';
import { CLEAN_TO_RESOLVE, evaluate } from './alerts';

const MIN = 60_000;
const at = (m: number) => m * MIN;
const rule = { threshold: 5, lookbackMs: 5 * MIN, frequencyMs: 5 * MIN };

describe('a log search alert rule', () => {
  it('misses six failures split three and three across two windows, and catches them checked every minute', () => {
    const six = [2.5, 3, 4, 5.5, 6, 6.5].map(at);
    const every5 = evaluate(six, rule, 0, at(10));
    expect(every5.map((e) => e.count)).toEqual([0, 3, 3]);
    expect(every5.some((e) => e.over)).toBe(false);
    const every1 = evaluate(six, { ...rule, frequencyMs: MIN }, 0, at(10));
    expect(every1.find((e) => e.over)?.at).toBe(at(7));
  });

  it('stays fired until enough quiet checks in a row, then resolves', () => {
    const burst = Array.from({ length: 8 }, (_, i) => at(1) + i * 1000);
    const states = evaluate(burst, { ...rule, frequencyMs: MIN, lookbackMs: MIN }, 0, at(6)).map((e) => e.state);
    expect(states).toEqual(['quiet', 'quiet', 'fired', 'fired', 'fired', 'resolved', 'quiet']);
    expect(CLEAN_TO_RESOLVE).toBe(3);
  });

  it('starts on the scheduler’s own times, and marks checks not run yet', () => {
    const e = evaluate([at(12)], rule, at(3), at(20), at(13));
    expect(e.map((x) => x.at)).toEqual([at(5), at(10), at(15), at(20)]);
    expect(e.map((x) => Boolean(x.next))).toEqual([false, false, true, true]);
    expect(evaluate([], rule, 0, at(5))[0]).toEqual({ at: 0, count: 0, over: false, state: 'quiet' });
  });
});
