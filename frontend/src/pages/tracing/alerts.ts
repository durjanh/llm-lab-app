/* A log search alert rule, evaluated as Azure Monitor does: every `frequency`, it counts the matching rows in the last
   `lookback` and fires when the count is above the threshold. With automatic resolution, a fired alert resolves after
   three evaluations in a row that are under it. */

export interface Rule {
  threshold: number;
  lookbackMs: number;
  frequencyMs: number;
}
export interface Evaluation {
  at: number;
  count: number;
  /** Over the threshold at this evaluation. */
  over: boolean;
  /** The alert's state after it: fired stays fired until it resolves. */
  state: 'quiet' | 'fired' | 'resolved';
  /** Not run yet: the next check, counting what has arrived so far. */
  next?: boolean;
}

export const CLEAN_TO_RESOLVE = 3;

/** Every evaluation from `from` to `to`, at times that are whole multiples of the frequency, as the scheduler runs.
 *  With `now`, the check after it is included too, marked as next, so what arrived since the last check shows. */
export function evaluate(times: number[], rule: Rule, from: number, to: number, now?: number): Evaluation[] {
  const sorted = [...times].sort((a, b) => a - b);
  const out: Evaluation[] = [];
  let fired = false;
  let clean = 0;
  for (let at = Math.ceil(from / rule.frequencyMs) * rule.frequencyMs; at <= to; at += rule.frequencyMs) {
    const count = sorted.filter((t) => t > at - rule.lookbackMs && t <= at).length;
    const over = count > rule.threshold;
    let state: Evaluation['state'] = fired ? 'fired' : 'quiet';
    if (over) {
      fired = true;
      clean = 0;
      state = 'fired';
    } else if (fired && ++clean >= CLEAN_TO_RESOLVE) {
      fired = false;
      clean = 0;
      state = 'resolved';
    }
    out.push({ at, count, over, state, ...(now !== undefined && at > now ? { next: true } : {}) });
  }
  return out;
}
