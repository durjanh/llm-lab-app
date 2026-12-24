import type { Domain, Exam } from '../claude-architect/examMap';
import { place } from './placement';
import { Practice } from './Practice';
import { PAGES } from '../registry';
import data from './exams.json';
import courseData from './courses.json';

/* The exam maps for Databricks' eight certifications. Every objective comes from the exam guide each certification page
   links (exams.json, read on databricks.com on the date in `checked`), and the courses it recommends (courses.json).
   placement.ts decides where the lab practises each objective; this file builds the map ExamMap draws. */

type Guide = (typeof data.exams)[number];
type Course = (typeof courseData.courses)[number]; // guideTitle as the exam guide names it, title as its own page does

export const CHECKED: string = data.checked;
export const GUIDES: Guide[] = data.exams;
export const COURSES: Course[] = courseData.courses;
export const LINKS = courseData.links;

/** A recommended course by the guide's title; one missing from courses.json shows as unlinked, not as a broken page. */
export const courseOf = (title: string): Course =>
  COURSES.find((c) => c.guideTitle === title) ?? { guideTitle: title, title, url: null, format: null };

/** One guide as an exam map. */
export function databricksExam(id: string): Exam {
  const g = GUIDES.find((x) => x.id === id)!;
  const domains: Domain[] = g.sections.map((s, i) => ({
    n: i + 1,
    name: s.name,
    weight: s.weight,
    tasks: s.objectives.map((o, j) => ({
      id: `${i + 1}.${j + 1}`,
      title: o.text,
      group: o.group,
      ...place(o.text, s.name),
    })),
  }));
  const all = domains.flatMap((d) => d.tasks);
  const platformMostly = all.filter((t) => t.status === 'product').length * 2 > all.length;
  return {
    id: g.id,
    name: g.name,
    code: PAGES.find((p) => p.id === g.id)!.label,
    pageUrl: g.url,
    item: ['objective', 'objectives'],
    domainWord: ['section', 'sections'],
    product: {
      label: 'in Databricks',
      means:
        'practise it in a Databricks workspace (Free Edition covers most); the linked pages show the idea underneath',
      count: 'are practised in a Databricks workspace',
    },
    intro: (
      <>
        Every objective in Databricks’ exam guide for the {g.name}, with where to practise it in this lab.{' '}
        {platformMostly
          ? 'Most of this exam is about the Databricks platform itself, so most objectives are practised there; the map links each one to the lab pages that show the idea underneath.'
          : 'Most of this exam is about ideas the lab runs or explains; objectives about the platform itself are marked as practised in Databricks.'}
      </>
    ),
    facts: [
      <>
        <b>{g.questions}</b> scored questions
      </>,
      <>
        <b>{g.minutes}</b> minutes
      </>,
      <>
        <b>${g.fee}</b> plus tax
      </>,
      <>Valid {g.validity}</>,
      <>{g.level} level</>,
      <>{g.languages}</>,
    ],
    source: (
      <p className="small muted">
        Source: the <a href={g.guideUrl}>exam guide</a> ({g.guideVersion}) linked from the{' '}
        <a href={g.url}>certification page</a>, read on {CHECKED}. {g.differs} Exams are delivered by Kryterion, online
        with a proctor or at a test centre; there may be {g.unscored}, and no test aids are allowed.
      </p>
    ),
    audience: (
      <p>
        <b>For</b> {g.audience} Databricks recommends {g.experience}.
      </p>
    ),
    domains,
    prepare: (
      <>
        <p>The courses the guide recommends, from Databricks Academy:</p>
        <ul>
          {g.courses.map((title) => {
            const c = courseOf(title);
            return (
              <li key={title}>
                {c.url ? <a href={c.url}>{c.title}</a> : title}
                {c.format && <span className="muted"> ({c.format})</span>}
                {c.url && c.title !== title && <span className="muted"> (the guide calls it “{title}”)</span>}
                {!c.url && <span className="muted"> (no page with this title on Databricks’ site)</span>}
                {c.url && !c.format && <span className="muted"> (its details could not be read)</span>}
              </li>
            );
          })}
        </ul>
        <p>Then:</p>
        <ul>
          {LINKS.map((l) => (
            <li key={l.url}>
              <a href={l.url}>{l.label}</a>: {l.note}
            </li>
          ))}
        </ul>
        <p className="small muted">
          The other Databricks exam maps are in the switcher at the top. Courses from Databricks and others, where their
          pages could be checked, are in the <a href="/courses">course directory</a>.
        </p>
        <Practice key={g.id} examId={g.id} sections={g.sections.map((s) => s.name)} />
      </>
    ),
  };
}
