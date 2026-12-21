import { describe, expect, it } from 'vitest';
import {
  buildPrompt,
  byRules,
  byWeights,
  INSTRUCTION,
  NEGATIVE_WORDS,
  POSITIVE_WORDS,
  score,
  SHOTS,
  strongest,
  TEST,
  train,
  TRAINING,
  words,
} from './sentiment';

const good = new Set(words(POSITIVE_WORDS));
const bad = new Set(words(NEGATIVE_WORDS));

describe('the reviews', () => {
  it('are balanced however many are used, and none is in both sets', () => {
    for (let n = 4; n <= TRAINING.length; n += 4)
      expect(TRAINING.slice(0, n).filter((r) => r.positive)).toHaveLength(n / 2);
    expect(TEST.filter((r) => r.positive).length).toBe(TEST.length / 2);
    const seen = new Set(TRAINING.map((r) => r.text));
    expect(TEST.filter((r) => seen.has(r.text))).toEqual([]);
    expect(TEST.filter((r) => r.kind === 'plain')).toHaveLength(12);
  });
});

describe('software 1.0', () => {
  it('counts words, and calls a tie positive', () => {
    expect(byRules('A great, GREAT film but boring', good, bad)).toEqual({ score: 1, positive: true });
    expect(byRules('It opened on a Tuesday', good, bad)).toEqual({ score: 0, positive: true });
    expect(byRules('Terrible', good, bad).positive).toBe(false);
  });
});

describe('software 2.0', () => {
  it('learns its examples, with the loss falling, and the same each time', () => {
    const w = train(TRAINING);
    expect(TRAINING.every((r) => byWeights(r.text, w) >= 0.5 === r.positive)).toBe(true);
    expect(w.loss.at(-1)!).toBeLessThan(w.loss[0] / 5);
    expect(train(TRAINING).words).toEqual(w.words);
    const { positive, negative } = strongest(w);
    expect(positive.map(([t]) => t)).toContain('great');
    expect(negative.map(([t]) => t)).toContain('worst');
    expect(negative[0][1]).toBeLessThanOrEqual(negative[1][1]);
  });

  it('does better on ordinary reviews with more examples, and knows nothing before any', () => {
    const plain = (n: number) => {
      const w = train(TRAINING.slice(0, n));
      return score(TEST.map((r) => byWeights(r.text, w) >= 0.5), TEST, 'plain')[0]; // prettier-ignore
    };
    expect(plain(60)).toBeGreaterThan(plain(4));
    expect(byWeights('anything', train([]))).toBe(0.5);
  });
});

describe('software 3.0', () => {
  it('is an instruction, then as many worked examples as asked for', () => {
    expect(buildPrompt(INSTRUCTION, 0)).toBe(INSTRUCTION);
    const full = buildPrompt('Label it.', 3);
    expect(full.match(/<review>/g)).toHaveLength(SHOTS.length);
    expect(full).toMatch(/^Label it\.\n\nExample 1\n<review>.*<\/review>\nPOSITIVE/);
  });
});

describe('scoring', () => {
  it('counts right answers for all or one kind, and no answer as wrong', () => {
    expect(score(TEST.map((r) => r.positive), TEST)).toEqual([TEST.length, TEST.length]); // prettier-ignore
    expect(score(TEST.map(() => null), TEST, 'mixed')).toEqual([0, 4]); // prettier-ignore
    expect(score([], TEST)[0]).toBe(0);
  });
});
