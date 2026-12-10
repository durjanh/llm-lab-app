// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTHOR, COPYRIGHT, REPO } from '@/lib/author';
import { statusService } from '@/services/statusService';
import { Layout } from './Layout';

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({ available: true }); // the layout's backend note asks
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

  it('keeps search and the theme button apart, so a phone can lay them out in two rows', () => {
    page();
    const nav = screen.getByRole('navigation', { name: 'Lab pages' });
    const search = within(nav).getByRole('search');
    expect(search.parentElement).toBe(nav); // its own grid cell, not inside the tools
    const theme = within(nav).getByRole('button', { name: /^Colour theme:/ });
    expect(theme.querySelector('.theme-name')?.textContent?.trim()).toMatch(/^(Auto|Light|Dark)$/); // hidden on a phone
    fireEvent.click(theme);
    expect(theme.querySelector('.theme-name')?.textContent?.trim()).toMatch(/^(Auto|Light|Dark)$/);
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

describe('plain links', () => {
  it('open lab pages in the app, but leave the backend’s own addresses to the browser', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<Layout />}>
            <Route
              path="/"
              element={
                <main>
                  <a href="/bible">The Bible page</a> <a href="/sites/abc/">A built site</a>{' '}
                  <a href="/site-versions/abc/2/">Version 2</a>
                </main>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const click = (name: string) => {
      let routed = false;
      const seen = (e: Event) => {
        routed = e.defaultPrevented; // after the layout's handler on the document
        e.preventDefault(); // the test's browser would really follow the link
      };
      window.addEventListener('click', seen);
      screen.getByRole('link', { name }).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      window.removeEventListener('click', seen);
      return routed;
    };
    expect(click('A built site')).toBe(false); // served by the backend, not a page of the app
    expect(click('Version 2')).toBe(false);
    expect(click('The Bible page')).toBe(true);
  });
});
