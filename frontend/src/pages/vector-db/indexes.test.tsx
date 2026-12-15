// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LEARN, VectorIndexes } from './indexes';

afterEach(cleanup);

describe('the vector index section', () => {
  it('compares the four ways to find neighbours, with the figures Microsoft Learn gives', () => {
    const { container } = render(<VectorIndexes />);
    expect(container.querySelector('section#diskann h2')!.textContent).toBe('HNSW, IVFFlat or DiskANN');
    const rows = [...container.querySelectorAll('tbody tr')].map((r) => r.querySelector('td')!.textContent);
    expect(rows).toEqual(['No index (Cosmos DB: flat)', 'IVFFlat', 'HNSW (this page)', 'DiskANN']);
    const text = container.textContent!;
    for (const fact of [
      'up to 505 dimensions',
      'up to 50,000 vectors',
      'at least 1,000 vectors',
      '16,000 dimensions',
      'stop at 2,000',
      'Match the operator class to the query',
      'Always use TOP N',
      'cannot be turned off',
    ])
      expect(text).toContain(fact);
  });

  it('shows Cosmos DB and PostgreSQL in their own words: the policies, VectorDistance and pg_diskann', () => {
    const { container } = render(<VectorIndexes />);
    const code = [...container.querySelectorAll('pre.code')].map((p) => p.textContent).join('\n');
    expect(code).toContain('"distanceFunction": "cosine"');
    expect(code).toContain('"type": "diskANN"');
    expect(code).toContain('ORDER BY VectorDistance(c.contentVector, @question)');
    expect(code).toContain('USING diskann (embedding vector_cosine_ops)');
    expect(code).toContain('SET diskann.l_value_is = 100;');
    expect(container.querySelector('pre.code .c')!.textContent).toBe('-- needs vector, which CASCADE adds');
  });

  it('gives the HNSW and IVFFlat settings with their defaults, and when each fits', () => {
    const { container } = render(<VectorIndexes />);
    const code = [...container.querySelectorAll('pre.code')].map((p) => p.textContent).join('\n');
    expect(code).toContain('USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)');
    expect(code).toContain('USING ivfflat (embedding vector_cosine_ops) WITH (lists = 1000)');
    const text = container.textContent!;
    expect(text).toContain('rows ÷ 1,000 up to a million rows');
    expect(text).toContain('it can be built before the data arrives');
    expect(text).toContain('benchmark recall and speed on your own data');
  });

  it('names the two defaults Microsoft gives for l_value_ib rather than picking one', () => {
    render(<VectorIndexes />);
    expect(screen.getByText(/gives its default as 100, its pgvector tuning page as 50/)).toBeTruthy();
  });

  it('cites the Microsoft Learn pages it is drawn from', () => {
    const { container } = render(<VectorIndexes />);
    const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([LEARN.cosmos, LEARN.diskann, LEARN.pgvector]);
    for (const href of links) expect(href).toMatch(/^https:\/\/learn\.microsoft\.com\//);
  });

  it('puts the two products side by side on wide screens and one under the other on phones', () => {
    const css = readFileSync('src/pages/vector-db/vector-db.css', 'utf8');
    expect(css).toMatch(/\.vd-index-grid \{[^}]*grid-template-columns: repeat\(auto-fit/);
    expect(css).toMatch(
      /@media \(max-width: 760px\) \{\s*\.page-vector-db \.vd-index-grid \{\s*grid-template-columns: 1fr;/,
    );
  });
});
