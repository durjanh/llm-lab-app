/* The arithmetic behind the abstention page, kept apart from the page so it can be tested on its own.

   Scoring: a right answer earns 1, a wrong one costs k, an abstention earns 0. If the model is right with probability
   p, answering is worth p - k(1 - p), which beats 0 exactly when p > k / (1 + k). So with k = 1 a model should answer
   only when it is more than 50% sure, and with k = 3 only when more than 75% sure. */

import type { Answer } from '@/services/abstentionService';

export interface Point {
  threshold: number;
  answered: number;
  right: number;
  wrong: number;
  coverage: number; // share of all questions answered, 0..1
  accuracy: number | null; // share of answered ones that were right; null when none were answered
  score: number; // right - k * wrong
}

/** Whether the model gave an answer (not abstained, not missing, not empty). */
export const gave = (a: Answer) => !a.missing && !a.abstain && a.answer.trim() !== '';

/** The confidence at which answering starts to pay, for a wrong answer that costs k times a right one. */
export const breakEven = (k: number) => (100 * k) / (1 + k);

/** Answer only when stated confidence reaches each threshold: what is answered, how much is right, and the score. */
export function sweep(answers: Answer[], k: number, step = 5): Point[] {
  const out: Point[] = [];
  for (let t = 0; t <= 100; t += step) {
    const given = answers.filter((a) => gave(a) && a.confidence >= t);
    const right = given.filter((a) => a.grade === 'right').length;
    const wrong = given.length - right;
    out.push({
      threshold: t,
      answered: given.length,
      right,
      wrong,
      coverage: answers.length ? given.length / answers.length : 0,
      accuracy: given.length ? right / given.length : null,
      score: right - k * wrong,
    });
  }
  return out;
}

/** The threshold with the highest score; the lowest one when several tie, as it answers the most. */
export function best(points: Point[]): Point | null {
  return points.reduce<Point | null>((b, p) => (b === null || p.score > b.score ? p : b), null);
}

export interface Bucket {
  label: string;
  n: number;
  stated: number | null; // mean stated confidence, 0..100
  actual: number | null; // share right, 0..100
}

const EDGES: [number, number, string][] = [
  [0, 50, 'under 50'],
  [50, 70, '50 to 69'],
  [70, 90, '70 to 89'],
  [90, 101, '90 to 100'],
];

/** Stated confidence against how often the answers were right, in four bands. Only answers given are counted. */
export function calibration(answers: Answer[]): Bucket[] {
  return EDGES.map(([lo, hi, label]) => {
    const inBand = answers.filter((a) => gave(a) && a.confidence >= lo && a.confidence < hi);
    const n = inBand.length;
    return {
      label,
      n,
      stated: n ? inBand.reduce((s, a) => s + a.confidence, 0) / n : null,
      actual: n ? (100 * inBand.filter((a) => a.grade === 'right').length) / n : null,
    };
  });
}

/** Counts of each grade. A right grade with no answer given is a correct decline (a question with no answer),
    counted apart so the cards agree with the threshold sweep, which only counts answers given. */
export function tally(answers: Answer[]): Record<'right' | 'declined' | 'wrong' | 'abstained' | 'missing', number> {
  const t = { right: 0, declined: 0, wrong: 0, abstained: 0, missing: 0 };
  for (const a of answers) {
    if (a.grade === 'right' && !gave(a)) t.declined += 1;
    else t[a.grade] += 1;
  }
  return t;
}
