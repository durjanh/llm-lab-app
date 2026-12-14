import { useMemo, useState } from 'react';
import { hasAll, queryWords } from '@/lib/search';
import { useUrlParams } from '@/lib/useUrlParams';
import { COURSES, CHECKED, type Course, type Kind, type Level } from './courses';
import './courses.css';

/* A directory of AI and machine learning courses from companies and universities, each checked on the provider's own
   site. A provider is picked from the list on the left on a wide screen, or from a dropdown above the search on a
   phone (courses.css shows one or the other; both set the same filter). The search matches title, provider, topics
   and summary. Where the lab has a page that teaches the same ground, the course links to it. */

const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'company', label: 'Companies' },
  { kind: 'university', label: 'Universities' },
  { kind: 'community', label: 'Community' },
  { kind: 'lab', label: 'This lab' },
];
const LEVELS: Level[] = ['beginner', 'intermediate', 'advanced'];
export type Where = 'YouTube' | 'GitHub' | 'Provider site' | 'This lab';
const WHERES: Where[] = ['YouTube', 'GitHub', 'Provider site', 'This lab'];

/** Where a course's link opens, from its address: YouTube, GitHub, the provider's own site, or a lab page. */
export function where(c: Course): Where {
  if (isLabPath(c.url)) return 'This lab';
  const host = new URL(c.url).hostname.replace(/^www\./, '');
  if (host === 'youtube.com' || host === 'youtu.be') return 'YouTube';
  if (host === 'github.com') return 'GitHub';
  return 'Provider site';
}

/** Every word of the query must appear somewhere in the course's text, in any order. */
export function matches(c: Course, query: string): boolean {
  const text = [c.title, c.provider, c.format, c.summary, c.level, c.cost, where(c), ...c.topics].join(' ');
  return hasAll(text.toLowerCase(), queryWords(query));
}

/** Free to learn from: free outright, or free to audit with a paid certificate. A fee that is not public is not free. */
export function isFree(c: Course): boolean {
  return c.cost === 'free' || c.cost === 'free to audit';
}

/** Whether a provider is a company, a university or the lab, from its courses. */
function kindOf(provider: string): Kind | undefined {
  return COURSES.find((c) => c.provider === provider)?.kind;
}

/** The providers of one kind, alphabetical, each with how many of the given courses it has. */
export function providers(courses: Course[], kind: Kind): [string, number][] {
  const counts = new Map<string, number>();
  for (const c of courses) if (c.kind === kind) counts.set(c.provider, (counts.get(c.provider) ?? 0) + 1);
  return [...counts].sort((a, b) => a[0].localeCompare(b[0]));
}

/** Whether a link is a page of this lab, which opens here, rather than another site, which opens in a new tab. */
const isLabPath = (url: string) => url.startsWith('/');

/** What narrows the list. `pick` shows one course alone, from a site-search result, until anything else is chosen. */
interface Filters {
  query: string;
  provider: string | null;
  level: Level | '';
  freeOnly: boolean;
  place: Where | '';
  pick: string | null;
}
/** The dropdown's value while one course from the site search is shown: not a provider, so never a filter. */
const PICKED = '(one course)'; // no provider is named this
const NONE: Filters = { query: '', provider: null, level: '', freeOnly: false, place: '', pick: null };

/** The filters a link asks for: ?course=<id> picks one course, ?q= starts a search; an unknown id picks nothing. */
function fromLink({ q, course }: { q: string; course: string }): Filters {
  return { ...NONE, query: course ? '' : q, pick: COURSES.some((c) => c.id === course) ? course : null };
}

export default function CoursesPage() {
  // A site-search result opens the page on one course (?course=) or a search (?q=). The parameters are applied, then
  // cleared from the address, so a reload or a shared link shows the whole directory rather than an old search.
  const asked = useUrlParams(['q', 'course'], (p) => setF(fromLink(p)), { clear: true });
  const [f, setF] = useState<Filters>(() => fromLink(asked));
  // Searching, filtering or choosing a provider goes back to browsing the whole directory.
  const set = (patch: Partial<Filters>) => setF((x) => ({ ...x, pick: null, ...patch }));
  const { query, provider, level, freeOnly, place } = f;

  // The search and filters narrow the list first, so the left-hand counts say what each provider has that matches.
  const filtered = useMemo(
    () =>
      COURSES.filter(
        (c) =>
          matches(c, query) &&
          (!level || c.level === level) &&
          (!freeOnly || isFree(c)) &&
          (!place || where(c) === place),
      ),
    [query, level, freeOnly, place],
  );
  // Each kind's providers with their counts, for the list on a wide screen and the dropdown on a phone. The chosen
  // provider stays listed, at 0, when a search leaves it nothing: it is still what is applied.
  const groups = KINDS.map(({ kind, label }) => {
    const list = providers(filtered, kind);
    if (provider && !list.some(([name]) => name === provider) && kindOf(provider) === kind) {
      list.push([provider, 0]);
      list.sort((x, y) => x[0].localeCompare(y[0]));
    }
    return { kind, label, list };
  }).filter((g) => g.list.length);
  const picked = f.pick ? COURSES.find((c) => c.id === f.pick) : undefined;
  const shown = picked ? [picked] : provider ? filtered.filter((c) => c.provider === provider) : filtered;

  return (
    <main className="page-courses">
      <div className="kicker">Learn · Courses</div>
      <h1>AI courses</h1>
      <p className="lede">
        {COURSES.length} courses on AI and machine learning from companies and universities, and the lab&apos;s own.
        Titles, links and costs are as the providers&apos; own sites showed them on {CHECKED}; pages and prices change,
        so check before you sign up. Levels and summaries are our reading. Where a lab page covers the same ground, the
        course links to it.
      </p>
      <div className="co-layout">
        <nav className="co-side" aria-label="Providers">
          <button
            type="button"
            className={`co-pick${provider === null ? ' on' : ''}`}
            aria-pressed={provider === null}
            onClick={() => set({ provider: null })}
          >
            All courses <span className="co-n">{filtered.length}</span>
          </button>
          {groups.map(({ kind, label, list }) => (
            <section key={kind}>
              <h2>{label}</h2>
              {list.map(([name, n]) => (
                <button
                  key={name}
                  type="button"
                  className={`co-pick${provider === name ? ' on' : ''}`}
                  aria-pressed={provider === name}
                  onClick={() => set({ provider: provider === name ? null : name })}
                >
                  {name} <span className="co-n">{n}</span>
                </button>
              ))}
            </section>
          ))}
        </nav>
        <div className="co-main">
          <div className="co-tools">
            <label className="co-provider">
              <span className="small muted">Provider</span>
              <select
                value={picked ? PICKED : (provider ?? '')}
                onChange={(e) => set({ provider: e.target.value || null })}
              >
                {/* A course opened from the site search shows alone: the dropdown says so rather than "All". */}
                {picked && (
                  <option value={PICKED} disabled>
                    One course, from the site search
                  </option>
                )}
                <option value="">All courses ({filtered.length})</option>
                {groups.map(({ kind, label, list }) => (
                  <optgroup key={kind} label={label}>
                    {list.map(([name, n]) => (
                      <option key={name} value={name}>
                        {name} ({n})
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <input
              type="search"
              className="co-search"
              placeholder="Search courses: agents, transformers, Claude, free…"
              aria-label="Search courses"
              value={query}
              onChange={(e) => set({ query: e.target.value })}
            />
            <select aria-label="Level" value={level} onChange={(e) => set({ level: e.target.value as Level | '' })}>
              <option value="">Any level</option>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l[0].toUpperCase() + l.slice(1)}
                </option>
              ))}
            </select>
            <select aria-label="Where" value={place} onChange={(e) => set({ place: e.target.value as Where | '' })}>
              <option value="">Anywhere</option>
              {WHERES.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
            <label className="co-free">
              <input type="checkbox" checked={freeOnly} onChange={(e) => set({ freeOnly: e.target.checked })} /> Free to
              learn
            </label>
          </div>
          <p className="small muted" aria-live="polite">
            {picked ? (
              <>
                The course you picked from the search.{' '}
                <button type="button" className="btn small" onClick={() => set({})}>
                  Show all courses
                </button>
              </>
            ) : (
              <>
                {shown.length === 1 ? '1 course' : `${shown.length} courses`}
                {provider ? ` from ${provider}` : ''}
              </>
            )}
          </p>
          {shown.length === 0 ? (
            <p className="co-empty">
              No course matches. Try fewer words, or{' '}
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setF(NONE);
                }}
              >
                clear the search and filters
              </button>
            </p>
          ) : (
            <ul className="co-list">
              {shown.map((c) => (
                <li key={c.id} className="co-card">
                  <div className="co-head">
                    <a href={c.url} {...(isLabPath(c.url) ? {} : { target: '_blank', rel: 'noreferrer' })}>
                      {c.title}
                    </a>
                    <span className="small muted">{c.provider}</span>
                  </div>
                  <p>{c.summary}</p>
                  <div className="co-tags small">
                    <span className={`co-tag where w-${where(c).replace(' ', '-').toLowerCase()}`}>{where(c)}</span>
                    <span className={`co-tag lvl-${c.level}`}>{c.level}</span>
                    <span className={`co-tag cost${isFree(c) ? '' : ' paid'}`}>{c.cost}</span>
                    <span className="co-tag">{c.format}</span>
                    {c.topics.map((t) => (
                      <button key={t} type="button" className="co-topic" onClick={() => set({ query: t })}>
                        {t}
                      </button>
                    ))}
                  </div>
                  {c.lab && (
                    <div className="small co-lab">
                      In the lab:{' '}
                      {c.lab.map(({ label, path: href }, i) => (
                        <span key={href}>
                          {i > 0 && ' · '}
                          <a href={href}>{label}</a>
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}
