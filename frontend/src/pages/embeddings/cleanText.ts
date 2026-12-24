/* Cleaning text extracted from a PDF before it is chunked: the lines a page repeats, page numbers, web-page furniture
   and words broken across lines. Pure functions, so tests run them without a model. */

import { wordsOf } from './chunking';

export type Filter = 'repeated' | 'pageNumbers' | 'furniture' | 'hyphens';
export type Removed = { line: string; why: Filter };

export const FILTERS: { id: Filter; name: string; why: string }[] = [
  {
    id: 'repeated',
    name: 'Lines repeated on most pages',
    why: 'Headers and footers: the same company name and copyright on every page, which would match every question a little.',
  },
  { id: 'pageNumbers', name: 'Page numbers', why: '“Page 2 of 3” carries no knowledge.' },
  {
    id: 'furniture',
    name: 'Web-page furniture',
    why: 'Breadcrumbs, cookie banners and share buttons, kept when a page is saved or printed to PDF.',
  },
  {
    id: 'hyphens',
    name: 'Words broken across lines',
    why: '“re-” and “fund” on two lines are neither the word refund nor a match for it. The rule joins a lower-case word broken at a line end, so a real hyphenated word that happens to break there (next-day) is joined too: check a sample.',
  },
];

/** The three pages of a returns policy saved from a website as a PDF, as a text extractor returns them, line by line. */
export const PAGES: string[][] = [
  [
    'Northwind Ltd | Customer policies',
    'Home > Help > Policies > Returns and repairs',
    'We use cookies to improve your experience. Accept all | Manage cookies',
    'Returning an item',
    'You can return most items within 30 days of delivery for any reason. The item must be unused and in its',
    'original packaging, with all accessories and manuals. Take the parcel and the returns code to any Post',
    'Office counter. We email you when the parcel reaches our warehouse.',
    'Page 1 of 3',
    '© 2026 Northwind Ltd. All rights reserved. Registered in England.',
  ],
  [
    'Northwind Ltd | Customer policies',
    'Refunds',
    'Refunds go back to the card or account you paid with. Once the warehouse has checked a returned item, we pay the re-',
    'fund within 14 days. We refund the original delivery charge only when the whole order is returned.',
    'Page 2 of 3',
    '© 2026 Northwind Ltd. All rights reserved. Registered in England.',
  ],
  [
    'Northwind Ltd | Customer policies',
    'Faulty goods',
    'After 30 days and up to six months, we first offer a repair or a re-',
    'placement. We pay the cost of returning faulty goods, including collection of large items.',
    'Was this page helpful? Yes | No',
    'Share: Facebook | X | Email',
    'Page 3 of 3',
    '© 2026 Northwind Ltd. All rights reserved. Registered in England.',
  ],
];

// Only "Page 2", "Page 2 of 3" or "2 of 3": a number alone on a line may be a table cell or an amount.
const PAGE_NUMBER = /^(page\s+\d+(\s+of\s+\d+)?|\d+\s+of\s+\d+)$/i;
// Furniture by how such lines start, so a sentence that mentions cookies or sharing is kept.
const FURNITURE = /^(home\s*>|we use cookies|accept all cookies|was this page helpful|share:|print this page)/i;

/** Applies the chosen filters; returns the text, one line per paragraph, and every line removed with the reason. */
export function clean(pages: string[][], on: Set<Filter>): { text: string; removed: Removed[] } {
  const counts = new Map<string, number>();
  pages.forEach((p) => new Set(p).forEach((l) => counts.set(l, (counts.get(l) ?? 0) + 1)));
  const removed: Removed[] = [];
  const kept: string[] = [];
  for (const page of pages) {
    for (const line of page) {
      const why: Filter | null =
        on.has('repeated') && pages.length > 1 && (counts.get(line) ?? 0) > pages.length / 2
          ? 'repeated'
          : on.has('pageNumbers') && PAGE_NUMBER.test(line.trim())
            ? 'pageNumbers'
            : on.has('furniture') && FURNITURE.test(line)
              ? 'furniture'
              : null;
      if (why) removed.push({ line, why });
      else kept.push(line);
    }
  }
  const joined = kept.join('\n');
  const text = on.has('hyphens') ? joined.replace(/([a-z])-\n([a-z])/g, '$1$2') : joined;
  return { text, removed };
}

/** Fixed chunks of `size` words, so raw and cleaned text are cut the same way. */
export const chunkWords = (text: string, size: number): string[] => {
  const w = wordsOf(text);
  const out: string[] = [];
  for (let i = 0; i < w.length; i += size) out.push(w.slice(i, i + size).join(' '));
  return out;
};

export const wordCount = (s: string) => wordsOf(s).length;

/** Raw chunks of `size` words, each with how many of its words come from the lines in `noise`. */
export function taggedChunks(pages: string[][], size: number, noise: Set<string>): { text: string; noise: number }[] {
  const all = pages.flat().flatMap((line) => wordsOf(line).map((w) => ({ w, noise: noise.has(line) })));
  const out: { text: string; noise: number }[] = [];
  for (let i = 0; i < all.length; i += size) {
    const part = all.slice(i, i + size);
    out.push({ text: part.map((p) => p.w).join(' '), noise: part.filter((p) => p.noise).length });
  }
  return out;
}

/** How many times a word starts in the text, ignoring case: "refund" in "Refunds" counts, "re- fund" does not. */
export const mentions = (text: string, word: string): number =>
  (text.match(new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi')) ?? []).length;
