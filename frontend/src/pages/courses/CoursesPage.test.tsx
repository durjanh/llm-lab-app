// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import CoursesPage, { isFree, matches, providers, where } from './CoursesPage';
import { COURSES, type Course } from './courses';
import { PAGES } from '../registry';

afterEach(cleanup);

const course = (over: Partial<Course>): Course => ({
  id: 'x',
  title: 'Intro to Agents',
  provider: 'Acme',
  kind: 'company',
  url: 'https://example.com',
  level: 'beginner',
  cost: 'free',
  format: 'self-paced',
  topics: ['agents'],
  summary: 'Builds a small agent.',
  ...over,
});

const count = () => screen.getByText(/^\d+ courses?( from .+)?$/).textContent;

describe('course data', () => {
  it('has unique ids, outside links over https, and lab links to pages that exist', () => {
    expect(new Set(COURSES.map((c) => c.id)).size).toBe(COURSES.length);
    const paths = new Set(PAGES.map((p) => p.path));
    for (const c of COURSES) {
      if (c.kind === 'lab') expect(paths.has(c.url)).toBe(true);
      else expect(c.url).toMatch(/^https:\/\//);
      for (const [, href] of c.lab ?? []) expect(paths.has(href)).toBe(true);
    }
  });

  it('has the providers asked for, on both sides', () => {
    const names = new Set(COURSES.map((c) => c.provider));
    for (const n of ['Anthropic', 'Google', 'LinkedIn Learning', 'Stanford University', 'Harvard University'])
      expect(names.has(n)).toBe(true);
  });
});

describe('search and filters', () => {
  it('matches every word anywhere, in any order, ignoring case', () => {
    const c = course({});
    expect(matches(c, '')).toBe(true);
    expect(matches(c, 'AGENT acme')).toBe(true);
    expect(matches(c, 'agents stanford')).toBe(false);
  });

  it('counts free and free to audit as free, and a fee that is not public as not free', () => {
    expect(isFree(course({ cost: 'free to audit' }))).toBe(true);
    expect(isFree(course({ cost: 'paid' }))).toBe(false);
    expect(isFree(course({ cost: 'fee not public' }))).toBe(false);
    expect(isFree(course({ cost: 'varies' }))).toBe(false);
  });

  it('lists the providers of one kind alphabetically with their counts', () => {
    const list = [
      course({ provider: 'B' }),
      course({ provider: 'A' }),
      course({ provider: 'B' }),
      course({ kind: 'university', provider: 'U' }),
    ];
    expect(providers(list, 'company')).toEqual([
      ['A', 1],
      ['B', 2],
    ]);
    expect(providers(list, 'university')).toEqual([['U', 1]]);
  });
});

describe('the page', () => {
  it('groups providers on the left by company, university and the lab', () => {
    render(<CoursesPage />);
    const side = screen.getByRole('navigation', { name: 'Providers' });
    for (const h of ['Companies', 'Universities', 'Community', 'This lab'])
      expect(within(side).getByRole('heading', { name: h })).toBeTruthy();
    expect(count()).toBe(`${COURSES.length} courses`);
  });

  it('shows one provider when picked, and all again when picked twice', () => {
    render(<CoursesPage />);
    const side = screen.getByRole('navigation', { name: 'Providers' });
    const harvard = within(side).getByRole('button', { name: /Harvard University/ });
    fireEvent.click(harvard);
    const n = COURSES.filter((c) => c.provider === 'Harvard University').length;
    expect(count()).toBe(`${n} course${n === 1 ? '' : 's'} from Harvard University`);
    expect(screen.getByText("CS50's Introduction to Artificial Intelligence with Python")).toBeTruthy();
    fireEvent.click(harvard);
    expect(count()).toBe(`${COURSES.length} courses`);
  });

  it('searches, narrows the counts on the left, and a topic tag searches for that topic', () => {
    render(<CoursesPage />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search courses' }), { target: { value: 'mcp' } });
    const n = COURSES.filter((c) => matches(c, 'mcp')).length;
    expect(count()).toBe(`${n} courses`);
    const side = screen.getByRole('navigation', { name: 'Providers' });
    expect(within(side).queryByRole('button', { name: /Harvard University/ })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'agents' })[0]);
    expect((screen.getByRole('searchbox', { name: 'Search courses' }) as HTMLInputElement).value).toBe('agents');
    const agents = COURSES.filter((c) => matches(c, 'agents')).length;
    expect(count()).toBe(`${agents} courses`);
  });

  it('keeps the chosen provider on the left, at 0, when a search leaves it no courses', () => {
    render(<CoursesPage />);
    const side = screen.getByRole('navigation', { name: 'Providers' });
    fireEvent.click(within(side).getByRole('button', { name: /Harvard University/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search courses' }), { target: { value: 'mcp' } });
    const harvard = within(side).getByRole('button', { name: /Harvard University/ });
    expect(harvard.getAttribute('aria-pressed')).toBe('true');
    expect(harvard.textContent).toMatch(/0$/);
    expect(within(side).queryByRole('button', { name: /Stanford University/ })).toBeNull();
    fireEvent.click(harvard);
    expect(within(side).queryByRole('button', { name: /Harvard University/ })).toBeNull();
  });

  it('filters by level and free, says when nothing matches, and clears everything', () => {
    render(<CoursesPage />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Level' }), { target: { value: 'advanced' } });
    expect(count()).toBe(`${COURSES.filter((c) => c.level === 'advanced').length} courses`);
    fireEvent.click(screen.getByRole('checkbox', { name: /Free to learn/ }));
    const n = COURSES.filter((c) => c.level === 'advanced' && isFree(c)).length;
    expect(count()).toBe(`${n} course${n === 1 ? '' : 's'}`);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search courses' }), {
      target: { value: 'no such course zzz' },
    });
    expect(screen.getByText(/No course matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'clear the search and filters' }));
    expect(count()).toBe(`${COURSES.length} courses`);
  });

  it('opens outside courses in a new tab and the lab’s own pages in this one, with links to related lab pages', () => {
    render(<CoursesPage />);
    const outside = screen.getByRole('link', { name: 'CME 295: Transformers & Large Language Models' });
    expect(outside.getAttribute('target')).toBe('_blank');
    const own = screen.getByRole('link', { name: 'Machine Learning and AI in 25 Weeks' });
    expect(own.getAttribute('target')).toBeNull();
    const lab = screen.getAllByRole('link', { name: 'The course, lecture by lecture' });
    // the CME 295 site and its YouTube lectures, each linked to the lab's lecture-by-lecture page
    expect(lab.length).toBe(COURSES.filter((c) => c.lab?.some(([, href]) => href === '/course')).length);
    expect(lab.length).toBeGreaterThan(1);
    expect(lab.every((l) => l.getAttribute('href') === '/course')).toBe(true);
  });
});

describe('where a course opens', () => {
  it('tells YouTube, GitHub, a provider site and a lab page apart from the link', () => {
    expect(where(course({ url: 'https://www.youtube.com/watch?v=x' }))).toBe('YouTube');
    expect(where(course({ url: 'https://youtu.be/x' }))).toBe('YouTube');
    expect(where(course({ url: 'https://github.com/a/b' }))).toBe('GitHub');
    expect(where(course({ url: 'https://cs50.harvard.edu/ai/' }))).toBe('Provider site');
    expect(where(course({ url: '/ml-course' }))).toBe('This lab');
  });

  it('filters to YouTube, finds every video by searching "youtube", and badges each card', () => {
    render(<CoursesPage />);
    const videos = COURSES.filter((c) => where(c) === 'YouTube');
    expect(videos.length).toBeGreaterThan(20);
    fireEvent.change(screen.getByRole('combobox', { name: 'Where' }), { target: { value: 'YouTube' } });
    expect(count()).toBe(`${videos.length} courses`);
    expect(screen.getAllByText('YouTube', { selector: '.co-tag' })).toHaveLength(videos.length);
    fireEvent.change(screen.getByRole('combobox', { name: 'Where' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search courses' }), { target: { value: 'youtube' } });
    expect(count()).toBe(`${videos.length} courses`);
    fireEvent.change(screen.getByRole('combobox', { name: 'Where' }), { target: { value: 'GitHub' } });
    expect(screen.getByText(/No course matches/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'clear the search and filters' }));
    expect((screen.getByRole('combobox', { name: 'Where' }) as HTMLSelectElement).value).toBe('');
    expect(count()).toBe(`${COURSES.length} courses`);
  });
});
