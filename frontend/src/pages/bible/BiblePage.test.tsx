import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import BiblePage from './BiblePage';
import { PARTS, slug } from './sections';

describe('the Bible', () => {
  it('splits each file into sections, reading the page route from the heading', () => {
    const all = PARTS.flatMap((p) => p.sections);
    expect(PARTS.map((p) => p.id)).toEqual([
      'essentials',
      'foundations',
      'building',
      'azure',
      'quality',
      'certification',
    ]);
    const honey = all.find((s) => s.route === '/honeytokens');
    expect(honey).toMatchObject({ id: 'quality-honeytokens', title: 'Honeytokens' });
    expect(all.some((s) => s.route === null)).toBe(true); // general sections have no page
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length); // ids are anchors, so each is unique
    expect(slug('A. Temperature, top-p!')).toBe('a-temperature-top-p');
  });

  it('renders every part with its sections as anchors', () => {
    const html = renderToString(<BiblePage />);
    for (const p of PARTS) expect(html).toContain(p.title);
    expect(html).toContain('id="quality-honeytokens"');
  });
});
