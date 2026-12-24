// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { ExamMap } from '../claude-architect/examMap';
import { PAGES } from '../registry';
import { GUIDES, databricksExam } from './exams';
import { Practice } from './Practice';
import practice from './practice.json';

afterEach(cleanup);

const SETS: Record<string, (typeof practice)['db-genai']> = practice;
const source = (id: string) => {
  const folder = `src/pages/${id}`;
  return readdirSync(folder)
    .filter((f) => /\.(tsx?|js)$/.test(f) && !f.includes('.test.'))
    .map((f) => readFileSync(`${folder}/${f}`, 'utf8'))
    .join('\n');
};

describe('the practice questions', () => {
  it('belong to a guide, test one of its objectives, and have four options with one answer', () => {
    for (const [id, questions] of Object.entries(SETS)) {
      const guide = GUIDES.find((g) => g.id === id)!;
      expect(guide).toBeTruthy();
      expect(new Set(questions.map((q) => q.question)).size).toBe(questions.length);
      for (const q of questions) {
        const [s, o] = q.objective.split('.').map(Number);
        expect(s).toBe(q.section);
        expect(guide.sections[s - 1].objectives.length).toBeGreaterThanOrEqual(o);
        expect(q.options).toHaveLength(4);
        expect(new Set(q.options).size).toBe(4);
        expect(q.answer).toBeGreaterThanOrEqual(0);
        expect(q.answer).toBeLessThan(4);
        expect(q.why.length).toBeGreaterThan(40);
      }
    }
  });

  it('link only to pages and sections that exist', () => {
    for (const q of Object.values(SETS).flat()) {
      for (const [, href] of q.links) {
        const [path, section] = href.split('#');
        const page = PAGES.find((p) => p.path === path);
        expect(page, href).toBeTruthy();
        if (section) expect(source(page!.id), href).toMatch(new RegExp(`id(="|: ')${section}['"]`));
      }
    }
  });

  it('spread the right answers across the letters, so always guessing one scores little', () => {
    for (const questions of Object.values(SETS)) {
      for (const letter of [0, 1, 2, 3])
        expect(questions.filter((q) => q.answer === letter).length).toBeLessThanOrEqual(questions.length * 0.3);
    }
  });

  it('cover every section of the GenAI guide, ordered by section', () => {
    const sections = SETS['db-genai'].map((q) => q.section);
    expect(new Set(sections).size).toBe(GUIDES.find((g) => g.id === 'db-genai')!.sections.length);
    expect(sections).toEqual([...sections].sort((a, b) => a - b));
  });
});

describe('answering', () => {
  const genai = () => render(<ExamMap exam={databricksExam('db-genai')} />);
  const first = () => screen.getAllByRole('listitem').find((li) => li.querySelector('.dbx-q'))!;

  it('marks a right answer, explains it and keeps the score', () => {
    genai();
    const q = SETS['db-genai'][0];
    expect(screen.getByRole('status').textContent).toBe(`Answered 0 of ${SETS['db-genai'].length}`);
    fireEvent.click(within(first()).getByRole('button', { name: new RegExp(q.options[q.answer].slice(0, 20)) }));
    expect(within(first()).getByText('Right.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Answered 1 of 30, 1 right');
    expect(
      within(first())
        .getAllByRole('button')
        .every((b) => (b as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(within(first()).getByRole('link', { name: q.links[0][0] }).getAttribute('href')).toBe(q.links[0][1]);
  });

  it('marks a wrong answer with the right letter, and starts again', () => {
    genai();
    const q = SETS['db-genai'][0];
    const wrong = q.answer === 0 ? 1 : 0;
    fireEvent.click(within(first()).getByRole('button', { name: new RegExp(q.options[wrong].slice(0, 20)) }));
    expect(within(first()).getByText(`Not quite: the answer is ${'ABCD'[q.answer]}.`)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('0 right');
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByRole('status').textContent).toBe('Answered 0 of 30');
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
  });

  it('keeps two answers given before the page redraws, and only the first click on one question', () => {
    genai();
    const [one, two] = [...document.querySelectorAll('.dbx-questions > li')];
    const b1 = one.querySelectorAll('button'),
      b2 = two.querySelectorAll('button');
    // One act: React draws once after all three clicks, as when they land in the same moment in a browser.
    act(() => {
      (b1[0] as HTMLButtonElement).click();
      (b1[1] as HTMLButtonElement).click();
      (b2[0] as HTMLButtonElement).click();
    });
    expect(screen.getByRole('status').textContent).toMatch(/^Answered 2 of 30/);
    expect(one.querySelector('.wrong, .right')).toBeTruthy();
  });

  it('shows one section at a time', () => {
    genai();
    const chips = screen.getByRole('group', { name: 'Show questions from' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Governance' }));
    const shown = document.querySelectorAll('.dbx-q');
    expect(shown).toHaveLength(SETS['db-genai'].filter((q) => q.section === 5).length);
    fireEvent.click(within(chips).getByRole('button', { name: 'All' }));
    expect(document.querySelectorAll('.dbx-q')).toHaveLength(30);
  });

  it('shows nothing for an exam with no questions, and no chip for a section with none', () => {
    const { container } = render(<ExamMap exam={databricksExam('db-analyst')} />);
    expect(container.querySelector('#practice')).toBeNull();
    cleanup();
    const names = GUIDES.find((g) => g.id === 'db-genai')!.sections.map((x) => x.name);
    render(<Practice examId="db-genai" sections={[...names, 'A section with no questions']} />);
    expect(screen.queryByRole('button', { name: 'A section with no questions' })).toBeNull();
  });
});
