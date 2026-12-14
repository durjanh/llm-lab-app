// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { Suspense } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { MENU_COLUMNS, PAGES } from '../registry';

/* Every page in the Certification menu: its links reach pages and sections the lab has, and each exam map sits in the
   one wrapper the shared styles are scoped to, with the switcher built from the registry. Vitest runs in frontend/. */

afterEach(cleanup);

const CERTIFICATION = Object.values(MENU_COLUMNS.Certification!).flat();
const pageOf = (id: string) => PAGES.find((p) => p.id === id)!;
const sourceCache = new Map<string, string>();
/** A page's own source, every file in its folder but the tests, read once. */
const sourceOf = (id: string) => {
  if (!sourceCache.has(id)) {
    const folder = `src/pages/${id}`;
    const files = readdirSync(folder).filter((f) => /\.(tsx?|js)$/.test(f) && !f.includes('.test.'));
    sourceCache.set(id, files.map((f) => readFileSync(`${folder}/${f}`, 'utf8')).join('\n'));
  }
  return sourceCache.get(id)!;
};

async function renderPage(id: string) {
  const { Component } = pageOf(id);
  const { container } = render(
    <Suspense fallback={null}>
      <Component />
    </Suspense>,
  );
  await screen.findByRole('heading', { level: 1 });
  return container;
}

describe('the certification pages', () => {
  it.each(CERTIFICATION)('%s links only to pages and sections the lab has', async (id) => {
    const container = await renderPage(id);
    const paths = new Set(PAGES.map((p) => p.path));
    const local = [...container.querySelectorAll('a')]
      .map((a) => a.getAttribute('href')!)
      .filter((href) => href.startsWith('/'));
    expect(local.length).toBeGreaterThan(0);
    for (const href of local) {
      const [path, section] = href.split('#');
      expect(paths, href).toContain(path);
      if (section) {
        const target = PAGES.find((p) => p.path === path)!;
        expect(sourceOf(target.id), href).toMatch(new RegExp(`id(="|: ')${section}['"]`));
      }
    }
  });

  it.each(CERTIFICATION.filter((id) => sourceOf(id).includes('<ExamMap')))(
    '%s sits in the exam-map wrapper, named in its family’s switcher',
    async (id) => {
      const container = await renderPage(id);
      expect(container.querySelector('.exam-map h1')).toBeTruthy();
      const short = pageOf(id)
        .label.replace(/^Claude Certified /, '')
        .split(':')[0];
      expect(container.querySelector('.ca-switch b')!.textContent).toBe(short);
    },
  );

  it('scopes the shared styles by the wrapper, so a new map needs no change to them', () => {
    const css = readFileSync('src/pages/claude-architect/claude-architect.css', 'utf8');
    expect(css).toContain('.exam-map .ca-table');
    expect(css).not.toMatch(/\.page-/);
  });
});
