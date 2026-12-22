import { describe, expect, it } from 'vitest';
import { auc, aucByDensity, aucWithin, calibrate, calibrationBins, cohort, policy, type Woman } from './cohort';
import { mulberry32 as rng } from '@/lib/random';

describe('the invented cohort', () => {
  it('is the same for the same seed, and near published rates', () => {
    expect(cohort({ size: 50 })).toEqual(cohort({ size: 50 }));
    expect(rng(1)()).not.toBe(rng(2)());
    const women = cohort();
    const share = women.filter((w) => w.year > 0).length / women.length;
    expect(share).toBeGreaterThan(0.01);
    expect(share).toBeLessThan(0.02); // about 1.5% within five years of a normal screen
    expect(new Set(women.map((w) => w.density))).toEqual(new Set([0, 1, 2, 3]));
    expect(women.every((w) => w.age >= 40 && w.age < 75 && w.year >= 0 && w.year <= 5)).toBe(true);
    expect(women.some((w) => w.family) && women.some((w) => !w.family)).toBe(true);
  });

  it('puts missed cancers only in the first year, and only when asked', () => {
    expect(cohort({ missedShare: 0 }).some((w) => w.missed)).toBe(false);
    const women = cohort({ missedShare: 0.6 });
    expect(women.some((w) => w.missed)).toBe(true);
    expect(women.filter((w) => w.missed).every((w) => w.year === 1)).toBe(true);
  });

  it('shows the trap: missed cancers lift the one-year score far more than the five-year one', () => {
    const honest = cohort({ missedShare: 0 });
    const leaky = cohort({ missedShare: 0.6 });
    const lift = (years: number) => aucWithin(leaky, 'image', years) - aucWithin(honest, 'image', years);
    expect(lift(1)).toBeGreaterThan(0.1);
    expect(lift(5)).toBeLessThan(lift(1) / 2);
    expect(aucWithin(leaky, 'questionnaire', 1)).toBe(aucWithin(honest, 'questionnaire', 1)); // it never sees images
    expect(aucWithin(honest, 'image', 5)).toBeGreaterThan(aucWithin(honest, 'questionnaire', 5));
  });
});

describe('the measures', () => {
  it('computes AUC as the chance a case outranks a non-case, ties counting half', () => {
    expect(auc([1, 2, 3, 4], [false, false, true, true])).toBe(1);
    expect(auc([4, 3, 2, 1], [false, false, true, true])).toBe(0);
    expect(auc([1, 1, 1, 1], [false, true, false, true])).toBe(0.5);
    expect(auc([1, 2, 2, 3], [false, true, false, true])).toBe(0.875);
    expect(auc([1, 2], [false, false])).toBeNaN();
    expect(auc([1, 2], [true, true])).toBeNaN();
  });

  it('calibrates the average predicted risk to what was observed, and bins by predicted risk', () => {
    const women = cohort();
    const risk = calibrate(women, 'image');
    const bins = calibrationBins(women, 'image', risk);
    const mean = (k: 'predicted' | 'observed') => bins.reduce((s, b) => s + b[k], 0) / bins.length;
    expect(mean('predicted')).toBeCloseTo(mean('observed'), 3);
    expect(bins).toHaveLength(10);
    expect(bins[9].predicted).toBeGreaterThan(bins[0].predicted);
    expect(bins.reduce((s, b) => s + b.women, 0)).toBe(women.length);
  });

  it('under-predicts at a hospital with more cancers until it is recalibrated there', () => {
    const home = cohort();
    const other = cohort({ seed: 99, site: { incidence: 1.6, scannerNoise: 0.6 } });
    const average = (bins: { predicted: number; observed: number }[], k: 'predicted' | 'observed') =>
      bins.reduce((s, b) => s + b[k], 0) / bins.length;
    const before = calibrationBins(other, 'image', calibrate(home, 'image'));
    expect(average(before, 'observed')).toBeGreaterThan(average(before, 'predicted') * 1.1);
    const after = calibrationBins(other, 'image', calibrate(other, 'image'));
    expect(average(after, 'predicted')).toBeCloseTo(average(after, 'observed'), 3);
    expect(aucWithin(other, 'image', 5)).toBeLessThan(aucWithin(home, 'image', 5)); // a worse scanner ranks worse
  });

  it('finds more of the coming cancers in the top group with the better model', () => {
    const women = cohort();
    const image = policy(women, 'image', 0.1);
    const questionnaire = policy(women, 'questionnaire', 0.1);
    expect(image.offered).toBe(2000);
    expect(image.share).toBeGreaterThan(questionnaire.share);
    expect(image.share).toBeGreaterThan(0.1); // better than offering it at random
    expect(image.screenedPerCancer).toBeLessThan(questionnaire.screenedPerCancer);
    expect(image.perThousand).toBeCloseTo((1000 * image.cancersInGroup) / image.offered);
  });

  it('copes with groups that have no women or no cancers', () => {
    const none: Woman[] = cohort({ size: 30 }).map((w) => ({ ...w, year: 0 }));
    expect(policy(none, 'image', 0.1)).toMatchObject({ share: 0, cancersInGroup: 0, screenedPerCancer: Infinity });
    expect(policy(none, 'image', 0).perThousand).toBe(0);
  });

  it('reports AUC, women and cancers for each density group', () => {
    const rows = aucByDensity(cohort(), 'image');
    expect(rows.map((r) => r.density)).toEqual(['A', 'B', 'C', 'D']);
    expect(rows.reduce((s, r) => s + r.women, 0)).toBe(20000);
    expect(rows.every((r) => r.cancers > 0 && r.auc > 0.5)).toBe(true);
  });
});
