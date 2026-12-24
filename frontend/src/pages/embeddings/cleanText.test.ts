import { describe, expect, it } from 'vitest';
import { FILTERS, PAGES, chunkWords, clean, mentions, taggedChunks, wordCount, type Filter } from './cleanText';

const ALL = new Set<Filter>(FILTERS.map((f) => f.id));

describe('cleaning extracted text', () => {
  it('removes nothing with every filter off', () => {
    const r = clean(PAGES, new Set());
    expect(r.removed).toEqual([]);
    expect(r.text.split('\n')).toEqual(PAGES.flat());
  });

  it('gives each removed line its reason', () => {
    const why = (on: Filter[]) => [...new Set(clean(PAGES, new Set(on)).removed.map((r) => r.why))];
    expect(why(['repeated'])).toEqual(['repeated']);
    expect(clean(PAGES, new Set(['repeated'])).removed.map((r) => r.line)).toContain(
      'Northwind Ltd | Customer policies',
    );
    expect(clean(PAGES, new Set(['pageNumbers'])).removed.map((r) => r.line)).toEqual([
      'Page 1 of 3',
      'Page 2 of 3',
      'Page 3 of 3',
    ]);
    expect(clean(PAGES, new Set(['furniture'])).removed).toHaveLength(4);
  });

  it('keeps sentences that only mention cookies or sharing, and numbers that are not page numbers', () => {
    const page = [
      'Analytics cookies are stored for 12 months.',
      'Share your feedback with the team.',
      '30',
      'Page 4',
      '4 of 9',
      'We use cookies to improve your experience.',
    ];
    const r = clean([page], new Set(['pageNumbers', 'furniture']));
    expect(r.removed.map((x) => x.line)).toEqual(['Page 4', '4 of 9', 'We use cookies to improve your experience.']);
  });

  it('joins a real hyphenated word that breaks at a line end too, as the filter says', () => {
    expect(clean([['Order by 8pm for next-', 'day delivery.']], new Set(['hyphens'])).text).toBe(
      'Order by 8pm for nextday delivery.',
    );
    expect(FILTERS.find((f) => f.id === 'hyphens')!.why).toContain('next-day');
  });

  it('does not call a line repeated in a one-page document', () => {
    expect(clean([['Same', 'Same']], new Set(['repeated'])).removed).toEqual([]);
  });

  it('joins words broken across lines, but not words that end a line with a dash before a capital', () => {
    const t = clean(PAGES, new Set(['hyphens'])).text;
    expect(t).toContain('we pay the refund within 14 days');
    expect(t).toContain('a repair or a replacement');
    expect(clean([['well-', 'Known']], new Set(['hyphens'])).text).toBe('well-\nKnown');
  });

  it('keeps every sentence of the policy when all filters are on', () => {
    const t = clean(PAGES, ALL).text;
    expect(t).not.toMatch(/Northwind Ltd|Page \d|cookies|Share:|helpful/);
    expect(t).toContain('Once the warehouse has checked a returned item, we pay the refund within 14 days.');
  });
});

describe('chunks and counts', () => {
  it('cuts by words and counts the noise words in each raw chunk', () => {
    expect(chunkWords('a b c d e', 2)).toEqual(['a b', 'c d', 'e']);
    const noise = new Set(['x y']);
    expect(taggedChunks([['x y', 'a b'], ['c']], 3, noise)).toEqual([
      { text: 'x y a', noise: 2 },
      { text: 'b c', noise: 0 },
    ]);
    expect(wordCount('  one  two ')).toBe(2);
  });

  it('counts a word where it starts, so a split word is missed', () => {
    expect(mentions('Refunds and a refund, but re- fund', 'refund')).toBe(2);
    expect(mentions('c++ and C++ but not c', 'c++')).toBe(2);
    expect(() => mentions('text', '(refund')).not.toThrow();
    expect(mentions(clean(PAGES, new Set()).text, 'refund')).toBeLessThan(mentions(clean(PAGES, ALL).text, 'refund'));
  });
});
