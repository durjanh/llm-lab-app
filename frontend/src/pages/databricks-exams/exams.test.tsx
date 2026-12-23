// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ExamMap } from '../claude-architect/examMap';
import directory from '../courses/courses.json';
import { COURSES, GUIDES, LINKS, courseOf, databricksExam } from './exams';

/* The Databricks exam maps: the guides' data, where each objective is placed, and what a map shows. Every map's links
   are checked against the lab's pages with the other exam maps, in claude-architect/examMap.test.tsx. */

afterEach(cleanup);

const rows = (root: HTMLElement) => root.querySelectorAll('.ca-table tbody tr:not(.ca-group)');

describe('the guides', () => {
  it('has all eight certifications, each with weights that add up to 100 and every objective once', () => {
    expect(GUIDES.map((g) => g.id)).toEqual([
      'db-analyst',
      'db-engineer',
      'db-engineer-pro',
      'db-ml',
      'db-ml-pro',
      'db-genai',
      'db-context',
      'db-spark',
    ]);
    for (const g of GUIDES) {
      expect(
        g.sections.reduce((n, s) => n + s.weight, 0),
        g.id,
      ).toBe(100);
      const texts = g.sections.flatMap((s) => s.objectives.map((o) => o.text));
      expect(new Set(texts).size, g.id).toBe(texts.length);
      for (const t of texts) expect(t, g.id).not.toMatch(/Total:|\[Author|\.$/);
      for (const url of [g.url, g.guideUrl]) expect(url, g.id).toMatch(/^https:\/\/www\.databricks\.com\//);
    }
  });

  it('finds every course a guide recommends, by the guide’s own title, and links only Databricks’ sites', () => {
    for (const g of GUIDES)
      for (const title of g.courses)
        expect(
          COURSES.find((c) => c.guideTitle === title),
          title,
        ).toBeTruthy();
    for (const c of COURSES) if (c.url) expect(c.url, c.title).toMatch(/^https:\/\/[a-z-]+\.databricks\.com\//);
    for (const l of LINKS) expect(l.url, l.label).toMatch(/^https:\/\/www\.databricks\.com\//);
  });
});

it('shows a course missing from the course data as unlinked, rather than breaking the page', () => {
  expect(courseOf('A course nobody has heard of')).toMatchObject({ title: 'A course nobody has heard of', url: null });
});

it('links the same course pages from the exam maps and from the course directory', () => {
  // the course directory repeats the Databricks courses, so a link changed in one file must change in the other
  const listed = new Map(directory.courses.filter((c) => c.provider === 'Databricks').map((c) => [c.url, c.title]));
  for (const c of COURSES) if (c.url && c.format) expect(listed.get(c.url), c.title).toBe(c.title);
  for (const g of GUIDES) expect(listed.get(g.url), g.name).toBe(g.name);
});

describe('a Databricks exam map', () => {
  it('lists every objective in the guide, numbered by section, with the guide’s weights', () => {
    const { container } = render(<ExamMap exam={databricksExam('db-genai')} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Databricks Certified Generative AI Engineer Associate',
    );
    expect(rows(container)).toHaveLength(56);
    expect(container.querySelector('.lede')!.textContent).toContain('ideas the lab runs or explains');
    expect([...container.querySelectorAll('.ca-weight .num')].map((n) => n.textContent)).toEqual([
      '14%',
      '14%',
      '30%',
      '22%',
      '8%',
      '12%',
    ]);
    expect(container.querySelector('#domain-2 .ca-id')!.textContent).toBe('2.1');
    expect(container.querySelector('.ca-stack')!.textContent).toContain('45 scored questions');
  });

  it('filters to what needs a Databricks workspace', () => {
    const { container } = render(<ExamMap exam={databricksExam('db-analyst')} />);
    expect(container.querySelector('.lede')!.textContent).toContain('about the Databricks platform itself');
    const chip = screen.getByRole('button', { name: /^in Databricks \(\d+\)$/ });
    fireEvent.click(chip);
    for (const row of rows(container)) expect(row.querySelector('.ca-tag')!.textContent).toBe('in Databricks');
  });

  it('links the recommended courses by their own names, and says when one was renamed, missing or unreadable', () => {
    render(<ExamMap exam={databricksExam('db-genai')} />);
    expect(screen.getByRole('link', { name: 'AI Engineering with Databricks' }).getAttribute('href')).toMatch(
      /ai-engineering-with-databricks/,
    );
    expect(screen.getByText(/the guide calls it “Generative AI Engineering with Databricks”/)).toBeTruthy();
    cleanup();
    render(<ExamMap exam={databricksExam('db-engineer')} />);
    expect(screen.getByText(/no page with this title on Databricks’ site/).parentElement!.textContent).toContain(
      'Getting started with Governance',
    );
    cleanup();
    render(<ExamMap exam={databricksExam('db-analyst')} />);
    expect(screen.getByRole('link', { name: 'SQL Analytics on Databricks' })).toBeTruthy();
    expect(screen.getByText(/its details could not be read/)).toBeTruthy();
  });

  it('names its source, where the certification page differs, and the Machine Learning Professional guide’s own sub-headings', () => {
    const { container } = render(<ExamMap exam={databricksExam('db-ml-pro')} />);
    expect(screen.getByRole('link', { name: 'exam guide' }).getAttribute('href')).toMatch(/\.pdf$/);
    expect(container.textContent).toContain('The certification page also lists Japanese and Korean');
    expect(container.textContent).toContain('up to 10 unscored questions');
    const groups = [...container.querySelectorAll('.ca-group th')].map((th) => th.textContent);
    expect(groups).toContain('Advanced Feature Store Concepts');
    expect(groups).toContain('Drift Detection and Lakehouse Monitoring');
    cleanup();
    // found in review: every map said "up to 10", which the Data Engineer Professional guide does not
    const pro = render(<ExamMap exam={databricksExam('db-engineer-pro')} />).container;
    expect(pro.textContent).toContain('there may be some unscored questions');
    expect(pro.querySelector('.ca-stack')!.textContent).toContain('$200 plus tax');
  });
});
