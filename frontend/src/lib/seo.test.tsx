// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { lazy } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { NotFound, PageView } from '@/components/Layout';
import { CARDS } from '@/pages/index/cards';
import { PAGES, type PageDef } from '@/pages/registry';
import { AUTHOR, REPO } from './author';
import {
  SITE_URL,
  applyPageMeta,
  headTags,
  llmsTxt,
  markNotFound,
  pageDescription,
  pageTitle,
  robots,
  sitemap,
  siteDescription,
  structuredData,
} from './seo';

const head = (selector: string, attr = 'content') => document.head.querySelector(selector)?.getAttribute(attr);

afterEach(() => {
  cleanup();
  document.head.innerHTML = '';
});

describe('what the site tells search engines', () => {
  it('describes the site with its real page count, in a search result’s length', () => {
    const line = siteDescription(PAGES.length);
    expect(line.startsWith(`${PAGES.length} interactive pages`)).toBe(true);
    expect(line.length).toBeLessThanOrEqual(160);
    const data = structuredData(PAGES.length);
    expect(data).toMatchObject({ '@type': 'WebSite', url: `${SITE_URL}/`, inLanguage: 'en-GB', codeRepository: REPO });
    expect(data.author).toMatchObject({ name: AUTHOR.name, url: AUTHOR.linkedin });
  });

  it('starts every page with the tags crawlers read, and structured data that cannot close its script', () => {
    const tags = headTags(PAGES.length);
    const find = (key: string, value: string) => tags.find((t) => t.attrs?.[key] === value)?.attrs;
    expect(find('name', 'description')?.content).toBe(siteDescription(PAGES.length));
    expect(find('rel', 'canonical')?.href).toBe(`${SITE_URL}/`);
    expect(find('property', 'og:locale')?.content).toBe('en_GB');
    const ld = tags.find((t) => t.tag === 'script')!;
    expect(JSON.parse(ld.children!)).toEqual(structuredData(PAGES.length));
    expect(ld.children).not.toContain('<');
  });

  it('titles and describes a page from its card, or from the site when it has none', () => {
    const home = { path: '/', title: 'LLM Lab', group: null };
    const courses = PAGES.find((p) => p.path === '/courses')!;
    const bible = PAGES.find((p) => p.path === '/bible')!;
    expect(pageTitle(home)).toBe('LLM Lab: see how large language models work, then build with them');
    expect(pageTitle(courses)).toBe(`${courses.title} · LLM Lab`);
    expect(pageDescription(courses, CARDS, 10)).toMatch(/^Courses on AI and machine learning/);
    expect(pageDescription(home, CARDS, 10)).toBe(siteDescription(10));
    expect(pageDescription(bible, CARDS, 10)).toBe(`${bible.title}. ${siteDescription(10)}`);
  });

  it('lists every page in the sitemap, escaped, and points robots.txt at it', () => {
    const xml = sitemap([...PAGES, { path: '/a&b', title: 'x', group: null }]);
    expect(xml.match(/<loc>/g)).toHaveLength(PAGES.length + 1);
    expect(xml).toContain(`<loc>${SITE_URL}/courses</loc>`);
    expect(xml).toContain('/a&amp;b');
    expect(robots()).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  });

  it('gives AI crawlers every page under its menu section, with its card where it has one', () => {
    const text = llmsTxt(PAGES, CARDS);
    expect(text.startsWith('# LLM Lab\n\n> LLM Lab is a free, open-source set of')).toBe(true);
    expect(text).toContain(REPO);
    expect(text.match(/^- \[/gm)).toHaveLength(PAGES.length);
    expect(text.indexOf('## Start here')).toBeLessThan(text.indexOf('## Foundations'));
    expect(text).toContain(`- [CI for coding agents](${SITE_URL}/ci-agent): CI an agent can run`);
    expect(text).toContain(`- [Bible](${SITE_URL}/bible)\n`); // no card: just the link
  });
});

describe('each page as it opens', () => {
  const page: PageDef = {
    id: 'courses',
    path: '/courses',
    title: 'AI Courses',
    label: 'Courses',
    group: null,
    bodyClass: 'lab',
    Component: lazy(async () => ({ default: () => <main>The page</main> })),
  };

  it('sets its own title, description and canonical address, then the card’s description once it loads', async () => {
    render(<PageView page={page} />);
    expect(await screen.findByText('The page')).toBeTruthy();
    expect(document.title).toBe('AI Courses · LLM Lab');
    expect(head('link[rel="canonical"]', 'href')).toBe(`${SITE_URL}/courses`);
    expect(head('meta[property="og:url"]')).toBe(`${SITE_URL}/courses`);
    await waitFor(() => expect(head('meta[name="description"]')).toMatch(/^Courses on AI and machine learning/));
    expect(head('meta[property="og:description"]')).toBe(head('meta[name="description"]'));
    expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1); // updated, not added again
  });

  it('keeps an address that is not a page out of search results, until a real page opens', async () => {
    applyPageMeta(document, page, 'The page before.');
    render(<NotFound />);
    expect(document.title).toBe('Page not found');
    expect(document.head.querySelector('link[rel="canonical"], meta[property="og:url"]')).toBeNull(); // not its address
    markNotFound(document); // twice is still one tag
    expect(document.head.querySelectorAll('meta[name="robots"]')).toHaveLength(1);
    expect(head('meta[name="robots"]')).toBe('noindex');
    applyPageMeta(document, page, 'A page.');
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('does not let a page left quickly overwrite the next one’s description', async () => {
    const { unmount } = render(<PageView page={page} />);
    unmount(); // before the cards arrive
    applyPageMeta(document, { path: '/next', title: 'Next', group: null }, 'The next page.');
    await new Promise((r) => setTimeout(r, 20));
    expect(head('meta[name="description"]')).toBe('The next page.');
  });
});
