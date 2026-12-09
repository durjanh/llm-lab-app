import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PAGES } from '../registry';
import LlmMathsPage from './LlmMathsPage';
import { NOT_COVERED, PARTS } from './parts';

describe('the maths of LLMs path', () => {
  it('links every topic only to lab pages that exist', () => {
    const paths = new Set(PAGES.map((p) => p.path));
    const links = PARTS.flatMap((p) => p.topics.flatMap((t) => t.labs.map(([, href]) => href)));
    expect(links.length).toBeGreaterThan(20);
    expect(links.filter((h) => !paths.has(h))).toEqual([]);
    expect(PARTS.every((p) => p.topics.every((t) => t.labs.length > 0))).toBe(true);
  });

  it('shows the six parts, the topic count, the book and the gaps', () => {
    const html = renderToString(<LlmMathsPage />);
    expect(PARTS).toHaveLength(6);
    for (const p of PARTS) expect(html).toContain(p.title);
    const n = PARTS.reduce((s, p) => s + p.topics.length, 0);
    expect(html).toMatch(new RegExp(`${n}(<!-- -->)? topics in six parts`));
    expect(html).toContain('lulu.com');
    for (const gap of NOT_COVERED) expect(html).toContain(gap);
    expect(html).toContain('href="/abstention"');
  });
});
