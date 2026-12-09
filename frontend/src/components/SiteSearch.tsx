import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { hasAll, queryWords } from '@/lib/search';
import type { Concept } from '@/pages/ai-engineering/concepts';
import type { Section } from '@/pages/bible/sections';
import type { Course } from '@/pages/courses/courses';
import type { LabCard } from '@/pages/index/cards';
import type { Topic } from '@/pages/llm-maths/parts';
import { PAGES, type PageDef } from '@/pages/registry';

/* Search for the whole lab from the nav bar. It covers every page (its name, its home-page card and its Bible
   section, so any term the Bible explains finds the page that teaches it), the 20 engineering concepts, the Bible's
   general sections, the maths path's topics and every course. Every result opens a page of the lab: a course opens
   the course directory on that one course, and you follow its link out from there. The content loads the first time
   the box is used, so the nav stays light on every page. Press "/" anywhere to jump to the box. */

export type HitKind = 'page' | 'concept' | 'bible' | 'course';

export interface Hit {
  kind: HitKind;
  title: string;
  detail: string;
  href: string; // always a lab path
  text: string; // everything searched, lower case
  titleLc: string; // the title, lower case, for ranking
}

export interface Sources {
  pages: Pick<PageDef, 'path' | 'label' | 'title' | 'group'>[];
  cards: Pick<LabCard, 'path' | 'title' | 'text'>[];
  bible: Pick<Section, 'id' | 'title' | 'route' | 'body'>[];
  concepts: Pick<Concept, 'n' | 'name' | 'gist' | 'watch' | 'steps'>[];
  maths: { title: string; topics: Pick<Topic, 'name' | 'what'>[] }[];
  courses: Pick<Course, 'id' | 'title' | 'provider' | 'format' | 'topics' | 'summary'>[];
}

const KIND_LABEL: Record<HitKind, string> = {
  page: 'Page',
  concept: 'Concept',
  bible: 'Bible',
  course: 'Course',
};
const KIND_RANK: Record<HitKind, number> = { page: 0, concept: 1, bible: 2, course: 3 };
const MAX_HITS = 8;

/** Markdown as plain words: links keep their text, and emphasis, code marks and headings go. */
export function plain(md: string): string {
  return md
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#+|>)\s*/gm, '') // heading and quote marks at the start of a line only, so "C#" stays C#
    .replace(/[*`]/g, '') // inline marks go without a gap; underscores stay, so snake_case names still match
    .replace(/\|/g, ' ') // table cell borders
    .replace(/\s+/g, ' ')
    .trim();
}

/** A Bible section's one-line summary ("**In one line:** ..."), or its first sentence. */
function oneLine(body: string, flat: string): string {
  const m = body.match(/\*\*In one line:\*\*\s*(.+)/);
  const text = m ? plain(m[1]) : flat;
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

const lc = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ').toLowerCase();

/** The index: pages (with their card, Bible section and, for the maths path, its topics), then concepts, the Bible's
    general sections, and courses. */
export function buildIndex(s: Sources): Hit[] {
  const card = new Map(s.cards.map((c) => [c.path, c]));
  const flat = new Map(s.bible.map((b) => [b, plain(b.body)])); // each section cleaned once, shared below
  const section = new Map(s.bible.filter((b) => b.route).map((b) => [b.route as string, b]));
  const mathsText = s.maths.flatMap((m) => [m.title, ...m.topics.flatMap((t) => [t.name, t.what])]).join(' ');
  const out: Hit[] = s.pages.map((p) => {
    const c = card.get(p.path);
    const b = section.get(p.path);
    return {
      kind: 'page',
      title: p.label,
      detail: c?.text ?? (b ? oneLine(b.body, flat.get(b)!) : (p.group ?? 'The lab')),
      href: p.path,
      text: lc(
        p.label,
        p.title,
        p.group,
        c?.title,
        c?.text,
        b && flat.get(b),
        p.path === '/llm-maths' ? mathsText : '',
      ),
      titleLc: p.label.toLowerCase(),
    };
  });
  for (const k of s.concepts)
    out.push({
      kind: 'concept',
      title: k.name,
      detail: k.gist,
      href: `/ai-engineering?concept=${k.n}`,
      text: lc(k.name, k.gist, k.watch, ...k.steps.map((st) => st.caption)),
      titleLc: k.name.toLowerCase(),
    });
  for (const b of s.bible)
    if (!b.route)
      out.push({
        kind: 'bible',
        title: b.title,
        detail: oneLine(b.body, flat.get(b)!),
        href: `/bible#${b.id}`,
        text: lc(b.title, flat.get(b)),
        titleLc: b.title.toLowerCase(),
      });
  for (const c of s.courses)
    out.push({
      kind: 'course',
      title: c.title,
      detail: `${c.provider} · ${c.format}`,
      href: `/courses?course=${encodeURIComponent(c.id)}`, // by id: several courses share a title
      text: lc(c.title, c.provider, c.format, c.summary, ...c.topics),
      titleLc: c.title.toLowerCase(),
    });
  return out;
}

/** Every word must appear. Title matches come first; then pages, concepts, Bible sections and courses, in that order. */
export function search(index: Hit[], query: string): Hit[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const score = (h: Hit) =>
    (hasAll(h.titleLc, words) ? 0 : 10) + 2 * KIND_RANK[h.kind] + (h.titleLc.startsWith(words[0]) ? 0 : 1);
  return index
    .filter((h) => hasAll(h.text, words))
    .map((h, i) => ({ h, s: score(h), i }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, MAX_HITS)
    .map((x) => x.h);
}

export async function loadIndex(): Promise<Hit[]> {
  const [{ CARDS }, { PARTS: bible }, { CONCEPTS }, { PARTS: maths }, { COURSES }] = await Promise.all([
    import('@/pages/index/cards'),
    import('@/pages/bible/sections'),
    import('@/pages/ai-engineering/concepts'),
    import('@/pages/llm-maths/parts'),
    import('@/pages/courses/courses'),
  ]);
  return buildIndex({
    pages: PAGES,
    cards: Object.values(CARDS).flat(),
    bible: bible.flatMap((part) => part.sections),
    concepts: CONCEPTS,
    maths,
    courses: COURSES,
  });
}

/** The box and its results. `load` builds the index; tests pass their own. */
export function SiteSearch({ load: loadFrom = loadIndex }: { load?: () => Promise<Hit[]> } = {}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const box = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState<Hit[] | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const loading = useRef(false);
  const [failed, setFailed] = useState(false);

  const load = () => {
    if (index || loading.current) return;
    loading.current = true;
    setFailed(false);
    loadFrom()
      .then(setIndex)
      .catch(() => setFailed(true)) // shown in the list; focusing the box again tries again
      .finally(() => (loading.current = false));
  };

  // "/" jumps to the box, unless you are already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      box.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // only when the words or the index change, not on every hover or arrow key
  const hits = useMemo(() => (index ? search(index, query) : []), [index, query]);

  const go = (h: Hit) => {
    setOpen(false);
    setQuery('');
    box.current?.blur();
    navigate(h.href); // every result is a page of the lab
    // The layout scrolls to a #section only on a new page; already on that page, scroll to it here.
    const [path, hash] = h.href.split('#');
    if (hash && path === pathname) document.getElementById(decodeURIComponent(hash))?.scrollIntoView();
  };

  return (
    <div className="site-search" role="search">
      <input
        ref={box}
        type="search"
        aria-label="Search the lab"
        placeholder="Search the lab  /"
        value={query}
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls="site-search-results"
        aria-activedescendant={open && hits[active] ? `site-search-${active}` : undefined}
        onFocus={() => {
          load();
          setOpen(true);
        }}
        onBlur={() => setOpen(false)} // a click on a result keeps focus (onMouseDown), so it lands first
        onChange={(e) => {
          setQuery(e.target.value);
          if (failed) load(); // typing tries again after a failed load, as focusing does
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.max(0, Math.min(a + 1, hits.length - 1)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && hits[active]) {
            e.preventDefault();
            go(hits[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
            box.current?.blur();
          }
        }}
      />
      {open && query.trim() && (
        <ul className="site-search-results" id="site-search-results" role="listbox">
          {!index && <li className="site-search-note">{failed ? 'Search could not load. Try again.' : 'Loading…'}</li>}
          {index && hits.length === 0 && <li className="site-search-note">Nothing found for “{query.trim()}”.</li>}
          {hits.map((h, i) => (
            <li
              key={`${h.kind}:${h.href}`}
              id={`site-search-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'on' : undefined}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus, so the blur does not close the list before the click lands
                go(h);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="site-search-kind">{KIND_LABEL[h.kind]}</span>
              <span className="site-search-title">{h.title}</span>
              <span className="site-search-detail">{h.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
