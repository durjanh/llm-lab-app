// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Go, Router } from '@/testing/router';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import CoursesPage, { isFree, matches, providers, where } from './CoursesPage';
import { COSTS, COURSES, KINDS, LEVELS, type Course } from './courses';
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
      for (const { path } of c.lab ?? []) expect(paths.has(path)).toBe(true);
    }
  });

  it('has the providers asked for, on both sides', () => {
    const names = new Set(COURSES.map((c) => c.provider));
    for (const n of ['Anthropic', 'Google', 'LinkedIn Learning', 'Stanford University', 'Harvard University'])
      expect(names.has(n)).toBe(true);
  });
});

describe('the well-known AI channels on YouTube', () => {
  it.each([
    'Khan Academy',
    'freeCodeCamp',
    'StatQuest with Josh Starmer',
    'Data School',
    'codebasics',
    'sentdex',
    'Krish Naik',
    'Yannic Kilcher',
    'deeplizard',
    'Aladdin Persson',
    'AssemblyAI',
    'Sam Witteveen',
    'Prompt Engineering',
    'LangChain',
    'LlamaIndex',
    'Weights & Biases',
    'Arize AI',
    'Hugging Face',
    'DeepLearning.AI',
  ])('has a playlist from %s', (provider) => {
    expect(COURSES.some((c) => c.provider === provider && c.url.includes('youtube.com/playlist?list='))).toBe(true);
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
    render(<CoursesPage />, { wrapper: Router });
    const side = screen.getByRole('navigation', { name: 'Providers' });
    for (const h of ['Companies', 'Universities', 'Community', 'This lab'])
      expect(within(side).getByRole('heading', { name: h })).toBeTruthy();
    expect(count()).toBe(`${COURSES.length} courses`);
  });

  it('shows one provider when picked, and all again when picked twice', () => {
    render(<CoursesPage />, { wrapper: Router });
    const side = screen.getByRole('navigation', { name: 'Providers' });
    const harvard = within(side).getByRole('button', { name: /Harvard University/ });
    fireEvent.click(harvard);
    const n = COURSES.filter((c) => c.provider === 'Harvard University').length;
    expect(count()).toBe(`${n} course${n === 1 ? '' : 's'} from Harvard University`);
    expect(screen.getByText("CS50's Introduction to Artificial Intelligence with Python")).toBeTruthy();
    fireEvent.click(harvard);
    expect(count()).toBe(`${COURSES.length} courses`);
  });

  it('offers the providers as a dropdown with their counts, and picks one from it', () => {
    render(<CoursesPage />, { wrapper: Router });
    const pick = screen.getByRole('combobox', { name: 'Provider' }) as HTMLSelectElement;
    const harvard = COURSES.filter((c) => c.provider === 'Harvard University').length;
    expect(within(pick).getByRole('option', { name: `All courses (${COURSES.length})` })).toBeTruthy();
    expect(within(pick).getByRole('group', { name: 'Universities' })).toBeTruthy();
    expect(within(pick).getByRole('option', { name: `Harvard University (${harvard})` })).toBeTruthy();
    fireEvent.change(pick, { target: { value: 'Harvard University' } });
    expect(count()).toBe(`${harvard} course${harvard === 1 ? '' : 's'} from Harvard University`);
    // The list and the dropdown are one choice: the button shows it too, and the search narrows both counts.
    const side = screen.getByRole('navigation', { name: 'Providers' });
    expect(
      within(side)
        .getByRole('button', { name: /Harvard University/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search courses' }), { target: { value: 'mcp' } });
    expect(pick.value).toBe('Harvard University');
    const left = COURSES.filter((c) => c.provider === 'Harvard University' && matches(c, 'mcp')).length;
    expect(within(pick).getByRole('option', { name: `Harvard University (${left})` })).toBeTruthy();
    fireEvent.change(pick, { target: { value: '' } });
    expect(count()).toBe(`${COURSES.filter((c) => matches(c, 'mcp')).length} courses`);
  });

  it('shows the dropdown instead of the list on a phone, and the list instead of the dropdown on a wide screen', () => {
    // The styles decide which one shows (both are in the page); the test environment applies no CSS, so check them.
    const css = readFileSync('src/pages/courses/courses.css', 'utf8'); // vitest runs in frontend/
    const at = css.indexOf('@media (max-width: 760px)');
    expect(at).toBeGreaterThan(0); // the phone rules are there, after the wide-screen ones
    const phone = css.slice(at);
    expect(css.slice(0, at)).toMatch(/\.page-courses \.co-provider \{\s*display: none;/);
    expect(phone).toMatch(/\.page-courses \.co-side \{\s*display: none;/);
    expect(phone).toMatch(/\.page-courses \.co-provider \{\s*display: flex;/);
  });

  it('searches, narrows the counts on the left, and a topic tag searches for that topic', () => {
    render(<CoursesPage />, { wrapper: Router });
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
    render(<CoursesPage />, { wrapper: Router });
    const side = screen.getByRole('navigation', { name: 'Providers' });
    fireEvent.click(within(side).getByRole('button', { name: /Harvard University/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search courses' }), { target: { value: 'mcp' } });
    const harvard = within(side).getByRole('button', { name: /Harvard University/ });
    expect(harvard.getAttribute('aria-pressed')).toBe('true');
    expect(harvard.textContent).toMatch(/0$/);
    // A provider none of whose courses mentions MCP drops off the list (chosen from the data, so new courses can't break it).
    const none = [...new Set(COURSES.map((c) => c.provider))].find(
      (p) => p !== 'Harvard University' && !COURSES.some((c) => c.provider === p && /mcp/i.test(JSON.stringify(c))),
    )!;
    expect(
      within(side).queryByRole('button', { name: new RegExp(none.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }),
    ).toBeNull();
    fireEvent.click(harvard);
    expect(within(side).queryByRole('button', { name: /Harvard University/ })).toBeNull();
  });

  it('filters by level and free, says when nothing matches, and clears everything', () => {
    render(<CoursesPage />, { wrapper: Router });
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
    render(<CoursesPage />, { wrapper: Router });
    const outside = screen.getByRole('link', { name: 'CME 295: Transformers & Large Language Models' });
    expect(outside.getAttribute('target')).toBe('_blank');
    const own = screen.getByRole('link', { name: 'Machine Learning and AI in 25 Weeks' });
    expect(own.getAttribute('target')).toBeNull();
    const lab = screen.getAllByRole('link', { name: 'The course, lecture by lecture' });
    // the CME 295 site and its YouTube lectures, each linked to the lab's lecture-by-lecture page
    expect(lab.length).toBe(COURSES.filter((c) => c.lab?.some((l) => l.path === '/course')).length);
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
    render(<CoursesPage />, { wrapper: Router });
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

describe('courses.json', () => {
  it('holds only fields and values the schema and the page allow', async () => {
    const data = (await import('./courses.json')).default as { checked: string; courses: Course[] };
    const schema = (await import('./courses.schema.json')).default;
    const def = schema.$defs.course;
    // the schema and the code list the same choices, so the editor and the page never disagree
    expect(def.properties.kind.enum).toEqual([...KINDS]);
    expect(def.properties.level.enum).toEqual([...LEVELS]);
    expect(def.properties.cost.enum).toEqual([...COSTS]);
    expect(data.checked).toMatch(/^\d{1,2} [A-Z][a-z]+ \d{4}$/);
    // found in review: NVIDIA's catalogue gave two courses one address; a link should lead to one course only
    const urls = data.courses.map((c) => c.url);
    expect(urls.filter((u, i) => urls.indexOf(u) !== i)).toEqual([]);
    const allowed = new Set(Object.keys(def.properties));
    for (const c of data.courses) {
      const where = `course ${c.id}`;
      for (const key of def.required) expect(c, where).toHaveProperty(key);
      expect(
        Object.keys(c).filter((k) => !allowed.has(k)),
        where,
      ).toEqual([]);
      expect(c.id, where).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(KINDS, where).toContain(c.kind);
      expect(LEVELS, where).toContain(c.level);
      expect(COSTS, where).toContain(c.cost);
      expect(c.url, where).toMatch(/^(https:\/\/\S+|\/\S*)$/);
      expect(c.topics.length, where).toBeGreaterThan(0);
      expect(c.summary.trim().endsWith('.'), where).toBe(true);
      for (const l of c.lab ?? []) expect(Object.keys(l).sort(), where).toEqual(['label', 'path']);
    }
  });
});

describe('opening the page from the site search', () => {
  it('starts with the search in ?q=, and a new ?q= clears the filters and shows just that', () => {
    render(
      <MemoryRouter initialEntries={['/courses?q=Claude%20101']}>
        <Go to="/courses?q=Essence%20of%20calculus" />
        <CoursesPage />
      </MemoryRouter>,
    );
    const box = screen.getByRole('searchbox', { name: 'Search courses' }) as HTMLInputElement;
    expect(box.value).toBe('Claude 101');
    expect(screen.getByRole('link', { name: 'Claude 101' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Level' }), { target: { value: 'advanced' } });
    fireEvent.click(screen.getByRole('button', { name: 'go' })); // a new search from the nav, on the same page
    expect(box.value).toBe('Essence of calculus');
    expect((screen.getByRole('combobox', { name: 'Level' }) as HTMLSelectElement).value).toBe('');
    expect(screen.getByRole('link', { name: 'Essence of calculus' })).toBeTruthy();
  });
});

it('resets the page when the same course is picked again from the site search', () => {
  // found in review: the same ?q= twice did nothing once the search box or filters had been changed
  render(
    <MemoryRouter initialEntries={['/courses?q=Claude%20101']}>
      <Go to="/courses?q=Claude%20101" />
      <CoursesPage />
    </MemoryRouter>,
  );
  const box = screen.getByRole('searchbox', { name: 'Search courses' }) as HTMLInputElement;
  fireEvent.change(box, { target: { value: 'something else' } });
  fireEvent.click(screen.getByRole('button', { name: 'go' }));
  expect(box.value).toBe('Claude 101');
});

it('opens on the one course in ?course=, then shows them all again, and clears the address', () => {
  // found in review: courses that share a title could not be told apart from the site search, and an old ?q= came
  // back on every reload
  function Address() {
    const l = useLocation();
    return <span data-testid="address">{l.pathname + l.search}</span>;
  }
  const id = 'nvidia-s-fx-15'; // "Building RAG Agents With LLMs", which NVIDIA also runs as a workshop
  render(
    <MemoryRouter initialEntries={[`/courses?course=${id}`]}>
      <Address />
      <CoursesPage />
    </MemoryRouter>,
  );
  expect(screen.getByTestId('address').textContent).toBe('/courses');
  expect(screen.getByText(/The course you picked/)).toBeTruthy();
  expect(screen.getAllByRole('link', { name: 'Building RAG Agents With LLMs' })).toHaveLength(1);
  const pick = screen.getByRole('combobox', { name: 'Provider' }) as HTMLSelectElement;
  expect(pick.selectedOptions[0].textContent).toBe('One course, from the site search'); // not "All courses"
  fireEvent.click(screen.getByRole('button', { name: 'Show all courses' }));
  expect(count()).toBe(`${COURSES.length} courses`);
  expect(pick.value).toBe('');
  expect(within(pick).queryByText('One course, from the site search')).toBeNull();
  cleanup();
  render(
    <MemoryRouter initialEntries={[`/courses?course=${id}`]}>
      <CoursesPage />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search courses' }), { target: { value: 'rag agents' } });
  expect(screen.getAllByRole('link', { name: 'Building RAG Agents With LLMs' }).length).toBeGreaterThan(1);
  cleanup();
  render(
    <MemoryRouter initialEntries={['/courses?course=no-such-course']}>
      <CoursesPage />
    </MemoryRouter>,
  );
  expect(count()).toBe(`${COURSES.length} courses`); // an unknown id shows the whole directory
});
