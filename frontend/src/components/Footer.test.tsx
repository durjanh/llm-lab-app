// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTHOR, COPYRIGHT, REPO } from '@/lib/author';
import { Layout } from './Layout';

afterEach(cleanup);

const page = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<main>Page body</main>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

describe('the designer credit', () => {
  it('sits under the lab name in the nav and links to the LinkedIn profile in a new tab', () => {
    page();
    const nav = screen.getByRole('navigation', { name: 'Lab pages' });
    const credit = within(nav).getByRole('link', { name: `Designed by ${AUTHOR.name}` });
    expect(credit.getAttribute('href')).toBe(AUTHOR.linkedin);
    expect(credit.getAttribute('target')).toBe('_blank');
    expect(credit.getAttribute('rel')).toBe('noreferrer');
    expect(within(nav).getByRole('link', { name: 'LLM Lab' }).getAttribute('href')).toBe('/');
    expect(within(nav).getByRole('link', { name: 'GitHub' }).getAttribute('href')).toBe(REPO);
  });

  it('closes every page with a footer that links to the profile', () => {
    page();
    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent).toContain(`designed by ${AUTHOR.name}`);
    expect(footer.textContent).toContain(`© 2026 ${AUTHOR.name}`);
    const links = within(footer).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      COPYRIGHT.licence,
      AUTHOR.linkedin,
      AUTHOR.linkedin,
      REPO,
    ]);
    expect(screen.getByText('Page body')).toBeTruthy();
    expect(AUTHOR.linkedin).toMatch(/^https:\/\/www\.linkedin\.com\/in\//);
  });
});
