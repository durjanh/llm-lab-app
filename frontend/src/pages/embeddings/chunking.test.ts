import { describe, expect, it } from 'vitest';
import {
  allSentences,
  fixedUnits,
  leads,
  parentUnits,
  parseDoc,
  rankPassages,
  score,
  sectionUnits,
  semanticUnits,
  sentences,
  windowUnits,
} from './chunking';
import { POLICY, QUESTIONS } from './chunkingData';

const DOC = `# Title
## One
First sentence here. Second one costs £4.95 today. Third!
## Two
Fourth sentence? Fifth sentence.`;

describe('parsing', () => {
  it('splits sections under ## headings into sentences, keeping amounts whole', () => {
    expect(parseDoc(DOC)).toEqual([
      { title: 'One', sentences: ['First sentence here.', 'Second one costs £4.95 today.', 'Third!'] },
      { title: 'Two', sentences: ['Fourth sentence?', 'Fifth sentence.'] },
    ]);
    expect(sentences('  ')).toEqual([]);
  });

  it('holds every answer sentence whole in the policy', () => {
    const all = allSentences(parseDoc(POLICY)).map((s) => s.text);
    for (const q of QUESTIONS) expect(all).toContain(q.answer);
  });
});

describe('strategies', () => {
  const secs = parseDoc(DOC);

  it('cuts fixed chunks with overlap and stops at the end', () => {
    const units = fixedUnits(secs, 6, 2);
    expect(units[0].match.split(' ')).toHaveLength(6);
    expect(units[1].match.split(' ').slice(0, 2)).toEqual(units[0].match.split(' ').slice(4));
    expect(units.at(-1)!.match.endsWith('Fifth sentence.')).toBe(true);
    expect(units.every((u) => u.match === u.context)).toBe(true);
    // An overlap as big as the chunk still moves on one word at a time.
    expect(fixedUnits(secs, 3, 3).length).toBeGreaterThan(fixedUnits(secs, 3, 0).length);
  });

  it('keeps the heading on each section', () => {
    expect(sectionUnits(secs)[1]).toEqual({
      match: 'Two. Fourth sentence? Fifth sentence.',
      context: 'Two. Fourth sentence? Fifth sentence.',
      group: 's1',
    });
  });

  it('cuts semantic chunks where neighbours are least alike, and at the size limit', () => {
    // Similarities of sentences 1-2, 2-3, 3-4 and 4-5: only 3-4 is in the lowest third, so the cut follows Third!
    const units = semanticUnits(secs, [0.9, 0.8, 0.2, 0.7]);
    expect(units.map((u) => u.match)).toEqual([
      'First sentence here. Second one costs £4.95 today. Third!',
      'Fourth sentence? Fifth sentence.',
    ]);
    expect(semanticUnits(secs, [0.9, 0.9, 0.9, 0.9], 2).map((u) => u.match.split(/[.?!] /).length)).toEqual([2, 2, 1]);
    expect(semanticUnits([], [])).toEqual([]);
  });

  it('matches one sentence and sends its neighbours from the same section', () => {
    const units = windowUnits(secs);
    expect(units[0]).toEqual({
      match: 'First sentence here.',
      context: 'First sentence here. Second one costs £4.95 today.',
      group: 'w0.0',
    });
    expect(units[3].context).toBe('Fourth sentence? Fifth sentence.');
  });

  it('matches each sentence and sends the whole section, one group per section', () => {
    const units = parentUnits(secs);
    expect(units).toHaveLength(5);
    expect(units[4]).toEqual({
      match: 'Fifth sentence.',
      context: 'Two. Fourth sentence? Fifth sentence.',
      group: 's1',
    });
  });
});

describe('ranking and scoring', () => {
  it('ranks by score and sends a parent once, however many of its children match', () => {
    const units = parentUnits(parseDoc(DOC));
    expect(rankPassages(units, [0.1, 0.9, 0.2, 0.8, 0.3])).toEqual([
      'One. First sentence here. Second one costs £4.95 today. Third!',
      'Two. Fourth sentence? Fifth sentence.',
    ]);
  });

  it('counts hits within k, the reciprocal rank and the words sent', () => {
    const qs = [
      { q: 'a', answer: 'yes' },
      { q: 'b', answer: 'found' },
      { q: 'c', answer: 'missing' },
    ];
    const s = score(qs, [['yes here', 'no'], ['no', 'found it'], ['nothing']], 1);
    expect(s.ranks).toEqual([1, 2, null]);
    expect(s.hits).toBe(1);
    expect(s.mrr).toBeCloseTo((1 + 0.5) / 3);
    expect(s.words).toBeCloseTo(4 / 3);
    expect(score(qs, [['yes'], ['no', 'found'], []], 2).hits).toBe(2);
    expect(score([], [], 1).mrr).toBe(0);
  });

  it('marks the strategies with the most hits, and none when all answered nothing', () => {
    expect([3, 5, 5].map((h) => leads(h, [3, 5, 5]))).toEqual([false, true, true]);
    expect([0, 0].map((h) => leads(h, [0, 0]))).toEqual([false, false]);
  });
});
