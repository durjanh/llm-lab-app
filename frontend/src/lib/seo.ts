/* How the site describes itself to search engines and AI crawlers: the head tags every page starts with, each page's
   own title and description once it opens, and the files the build writes beside the pages (sitemap.xml, robots.txt,
   llms.txt). Everything is worked out from the page registry and the home page cards, so a new page is described
   without editing anything here. */
import { AUTHOR, COPYRIGHT, REPO } from './author';

/** The one address search engines should list, whichever of the site's addresses a visitor used. */
export const SITE_URL = 'https://llm-lab.app';
export const SITE_NAME = 'LLM Lab';
const TAGLINE = 'see how large language models work, then build with them';

export interface SeoPage {
  path: string;
  title: string;
  group: string | null;
}
export interface SeoCard {
  path: string;
  title: string;
  text: string;
  needs: string;
}
export type SeoCards = Record<string, SeoCard[]>;

export const url = (path: string) => SITE_URL + path;

/** One line for the search result: what the lab is, with the number of pages it has today. */
export function siteDescription(pages: number): string {
  return (
    `${pages} interactive pages that show how large language models work and how to build with them: ` +
    'tokens, attention, RAG, agents, evals, safety and cost.'
  );
}

/** The fuller account, for structured data and llms.txt. */
export function siteSummary(pages: number): string {
  return (
    `${SITE_NAME} is a free, open-source set of ${pages} interactive pages for AI engineers. Each one runs real ` +
    'models or real arithmetic in the browser, explains one mechanism (from tokenisation and attention to retrieval, ' +
    'agents, evaluation, safety and cost), and ends with the engineering decisions it should change.'
  );
}

/** A page's tab title: the home page gets the tagline, every other page its own title first. */
export function pageTitle(page: SeoPage): string {
  return page.path === '/' ? `${SITE_NAME}: ${TAGLINE}` : `${page.title} · ${SITE_NAME}`;
}

/** A page's description: its home page card when it has one, otherwise what the site is. */
export function pageDescription(page: SeoPage, cards: SeoCards, pages: number): string {
  const card = Object.values(cards)
    .flat()
    .find((c) => c.path === page.path);
  return card ? card.text : page.path === '/' ? siteDescription(pages) : `${page.title}. ${siteDescription(pages)}`;
}

/** Sets the tags a crawler reads for the page now showing, creating any the document lacks. */
export function applyPageMeta(doc: Document, page: SeoPage, description: string): void {
  doc.title = pageTitle(page);
  doc.head.querySelector('meta[name="robots"]')?.remove(); // set by a not-found page shown before this one
  const set = (selector: string, make: () => HTMLElement, attr: string, value: string) => {
    let el = doc.head.querySelector<HTMLElement>(selector);
    if (!el) {
      el = make();
      doc.head.append(el);
    }
    el.setAttribute(attr, value);
  };
  const meta = (key: 'name' | 'property', name: string) => () => {
    const el = doc.createElement('meta');
    el.setAttribute(key, name);
    return el;
  };
  set('meta[name="description"]', meta('name', 'description'), 'content', description);
  set('meta[property="og:title"]', meta('property', 'og:title'), 'content', doc.title);
  set('meta[property="og:description"]', meta('property', 'og:description'), 'content', description);
  set('meta[property="og:url"]', meta('property', 'og:url'), 'content', url(page.path));
  set(
    'link[rel="canonical"]',
    () => Object.assign(doc.createElement('link'), { rel: 'canonical' }),
    'href',
    url(page.path),
  );
}

/** Keeps an address that is not a page out of search results, and drops the last page's address, which is not this. */
export function markNotFound(doc: Document): void {
  doc.head.querySelectorAll('link[rel="canonical"], meta[property="og:url"]').forEach((el) => el.remove());
  if (doc.head.querySelector('meta[name="robots"]')) return;
  const el = doc.createElement('meta');
  el.setAttribute('name', 'robots');
  el.setAttribute('content', 'noindex');
  doc.head.append(el);
}

/** What the site is, as schema.org structured data. */
export function structuredData(pages: number): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    description: siteSummary(pages),
    inLanguage: 'en-GB',
    isAccessibleForFree: true,
    license: COPYRIGHT.licence,
    codeRepository: REPO,
    author: { '@type': 'Person', name: AUTHOR.name, url: AUTHOR.linkedin, sameAs: [AUTHOR.linkedin] },
    keywords:
      'large language models, LLM, transformer, attention, tokens, RAG, AI agents, evals, AI safety, ' +
      'prompt engineering, Claude, Azure, Microsoft Foundry, AI engineering',
  };
}

/** The head tags every page starts with, before the page's own title and description replace the first three. */
export function headTags(pages: number): { tag: string; attrs?: Record<string, string>; children?: string }[] {
  const home = { path: '/', title: SITE_NAME, group: null };
  const description = siteDescription(pages);
  const meta = (attrs: Record<string, string>) => ({ tag: 'meta', attrs });
  return [
    meta({ name: 'description', content: description }),
    { tag: 'link', attrs: { rel: 'canonical', href: url('/') } },
    meta({ name: 'author', content: AUTHOR.name }),
    meta({ property: 'og:type', content: 'website' }),
    meta({ property: 'og:site_name', content: SITE_NAME }),
    meta({ property: 'og:locale', content: 'en_GB' }),
    meta({ property: 'og:title', content: pageTitle(home) }),
    meta({ property: 'og:description', content: description }),
    meta({ property: 'og:url', content: url('/') }),
    meta({ name: 'twitter:card', content: 'summary' }),
    {
      tag: 'script',
      attrs: { type: 'application/ld+json' },
      children: JSON.stringify(structuredData(pages)).replace(/</g, '\\u003c'),
    },
  ];
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Every page's address, for search engines. */
export function sitemap(pages: SeoPage[]): string {
  const urls = pages.map((p) => `  <url><loc>${xml(url(p.path))}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** Lets every crawler in, and says where the sitemap is. */
export function robots(): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${url('/sitemap.xml')}\n`;
}

/**
 * The site as plain Markdown for AI crawlers (llmstxt.org), which mostly do not run a page's script: what the lab is,
 * what works on the public site, and every page under its menu section, with its home page card where it has one.
 */
export function llmsTxt(pages: SeoPage[], cards: SeoCards): string {
  const byPath = new Map(
    Object.values(cards)
      .flat()
      .map((c) => [c.path, c]),
  );
  const groups = new Map<string, SeoPage[]>();
  for (const p of pages) {
    const group = p.group ?? 'Start here';
    groups.set(group, [...(groups.get(group) ?? []), p]);
  }
  const out = [
    `# ${SITE_NAME}`,
    '',
    `> ${siteSummary(pages.length)}`,
    '',
    'The public site is the frontend only. Pages that say they need the backend call a model, a database or Azure, and ' +
      `work when you run the lab from its source: ${REPO} (MIT licence). Made by ${AUTHOR.name}: ${AUTHOR.linkedin}`,
  ];
  for (const [group, list] of groups) {
    out.push('', `## ${group}`, '');
    for (const p of list) {
      const c = byPath.get(p.path);
      out.push(`- [${c?.title ?? p.title}](${url(p.path)})${c ? `: ${c.text} (${c.needs})` : ''}`);
    }
  }
  return out.join('\n') + '\n';
}
