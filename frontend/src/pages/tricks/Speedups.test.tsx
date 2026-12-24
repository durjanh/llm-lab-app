// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { PAGES } from '../registry';
import Speedups from './Speedups';

afterEach(cleanup);
const source = (folder: string) =>
  readdirSync(folder)
    .filter((f) => /\.(tsx?|js)$/.test(f) && !f.includes('.test.'))
    .map((f) => readFileSync(`${folder}/${f}`, 'utf8'))
    .join('\n');

describe('the ways to make a model faster', () => {
  it('gives every technique a source, and links only to labs that exist', () => {
    const { container } = render(<Speedups />);
    const rows = [...container.querySelectorAll('table')[0].querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(16);
    const tricks = source('src/pages/tricks');
    for (const row of rows) {
      expect(row.querySelector('a[target=_blank]')?.getAttribute('href')).toMatch(/^https:/);
      const lab = row.querySelector('td')!.querySelector('a');
      const section = row.querySelector('td')!.textContent!.match(/Section (\d) above/);
      if (section) expect(tricks, row.textContent!).toContain(`<h2>${section[1]}. `);
      if (!lab) continue;
      const [path, anchor] = lab.getAttribute('href')!.split('#');
      const page = PAGES.find((p) => p.path === path);
      expect(page, path).toBeTruthy();
      if (anchor) expect(source(`src/pages/${page!.id}`)).toContain(`id="${anchor}"`);
    }
  });

  it('covers all fourteen techniques on the “15 tricks” poster, each with a lab', () => {
    const { container } = render(<Speedups />);
    const labbed = [...container.querySelectorAll('table')[0].querySelectorAll('tbody tr')].filter((r) =>
      r.querySelector('td div'),
    );
    expect(labbed).toHaveLength(14);
  });

  it('checks both posters', () => {
    render(<Speedups />);
    const claim = screen.getByText('Combined: “same answer, far faster”').closest('tr')!;
    expect(within(claim).getByText('Wrong')).toBeTruthy();
    expect(screen.getByText('Speculative decoding: ✓ ✓ ✓ ✗ ✓')).toBeTruthy();
    expect(screen.getByText('Continuous batching: 4 → 8+ users')).toBeTruthy(); // the first poster is still there
  });
});
