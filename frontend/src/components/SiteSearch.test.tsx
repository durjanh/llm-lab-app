// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildIndex, loadIndex, plain, search, SiteSearch, type Hit, type Sources } from './SiteSearch';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SOURCES: Sources = {
  pages: [
    { path: '/honeytokens', label: 'Honeytokens (canary data)', title: 'Honeytokens', group: 'Quality and safety' },
    { path: '/agents', label: 'Agents', title: 'Agents', group: 'Building' },
    { path: '/vector-db', label: 'Vector database', title: 'Vector Database', group: 'Building' },
    { path: '/llm-maths', label: 'The maths of LLMs', title: 'The Mathematics of LLMs', group: 'Foundations' },
    { path: '/bible', label: 'Bible', title: 'Bible', group: null },
  ],
  cards: [{ path: '/agents', title: 'Agents', text: 'Build an agent loop with tools and a human approval.' }],
  bible: [
    {
      id: 'building-vector-database',
      title: 'Vector database',
      route: '/vector-db',
      body: '**In one line:** chunks searched by **meaning** and [words](/x), fused with `RRF`.\n',
    },
    {
      id: 'essentials-a-temperature',
      title: 'A. Temperature',
      route: null,
      body: 'How the model picks the next token.',
    },
  ],
  concepts: [
    {
      n: 16,
      name: 'Circuit breaker',
      gist: 'Stop calling a broken service for a while.',
      watch: 'Retries suit brief blips.',
      steps: [{ on: [], caption: 'Calls keep failing with 529 overloaded.' }],
    },
  ],
  maths: [{ title: 'Scaling', topics: [{ name: 'Chinchilla', what: 'Compute-optimal training.' }] }],
  courses: [
    {
      id: 'hf-agents-course',
      title: 'AI Agents Course',
      provider: 'Hugging Face',
      format: 'self-paced',
      topics: ['agents'],
      summary: 'Agents from scratch.',
    },
  ],
};
const INDEX = buildIndex(SOURCES);

describe('the search index', () => {
  it('covers pages, their Bible sections, concepts, general Bible sections, maths topics and courses', () => {
    const by = (t: string) => INDEX.find((h) => h.title === t)!;
    expect(by('Agents').detail).toBe('Build an agent loop with tools and a human approval.');
    expect(by('Vector database').detail).toBe('chunks searched by meaning and words, fused with RRF.'); // the Bible's line
    expect(by('Honeytokens (canary data)').detail).toBe('Quality and safety');
    expect(by('Bible').detail).toBe('The lab');
    expect(by('Circuit breaker')).toMatchObject({ kind: 'concept', href: '/ai-engineering?concept=16' });
    expect(by('A. Temperature')).toMatchObject({ kind: 'bible', href: '/bible#essentials-a-temperature' });
    expect(by('AI Agents Course')).toMatchObject({
      kind: 'course',
      detail: 'Hugging Face · self-paced',
      href: '/courses?course=hf-agents-course', // stays in the lab, on that one course
    });
    expect(INDEX.every((h) => h.href.startsWith('/'))).toBe(true);
  });

  it('finds a page by words only its Bible section or the maths path holds, and a concept by its captions', () => {
    expect(search(INDEX, 'rrf').map((h) => h.href)).toEqual(['/vector-db']);
    expect(search(INDEX, 'chinchilla').map((h) => h.href)).toEqual(['/llm-maths']);
    expect(search(INDEX, '529').map((h) => h.kind)).toEqual(['concept']);
    expect(search(INDEX, 'next token').map((h) => h.kind)).toEqual(['bible']);
  });

  it('needs every word, puts title matches first, then pages, concepts, Bible sections and courses', () => {
    expect(search(INDEX, '')).toEqual([]);
    expect(search(INDEX, 'agents').map((h) => h.title)).toEqual(['Agents', 'AI Agents Course']);
    expect(search(INDEX, 'approval').map((h) => h.href)).toEqual(['/agents']);
    expect(search(INDEX, 'canary safety').map((h) => h.href)).toEqual(['/honeytokens']);
    expect(search(INDEX, 'agents zebra')).toEqual([]);
    const many = buildIndex({
      ...SOURCES,
      pages: Array.from({ length: 20 }, (_, i) => ({
        path: `/p${i}`,
        label: `Page ${i}`,
        title: `Page ${i}`,
        group: null,
      })),
    });
    expect(search(many, 'page')).toHaveLength(8); // at most eight results
  });

  it('turns Markdown into plain words', () => {
    expect(plain('**Bold** and `code` with [a link](/x), snake_case | cell')).toBe(
      'Bold and code with a link, snake_case cell',
    );
    // found in review: "#" inside a word was lost, so "C#" could never be found
    expect(plain('# Heading\n> quoted\nC# and F# stay')).toBe('Heading quoted C# and F# stay');
  });

  it('loads the real pages, Bible, concepts, maths path and courses', async () => {
    const all = await loadIndex();
    const count = (k: string) => all.filter((h) => h.kind === k).length;
    expect(count('page')).toBeGreaterThan(100);
    expect(count('concept')).toBe(20);
    expect(count('bible')).toBeGreaterThan(0);
    expect(count('course')).toBeGreaterThan(200);
    expect(search(all, 'kv cache')[0]).toMatchObject({ kind: 'concept', title: 'KV cache' });
  });
});

function Where() {
  const l = useLocation();
  return <span data-testid="where">{l.pathname + l.search}</span>;
}

const page = (load: () => Promise<Hit[]> = async () => INDEX) =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <SiteSearch load={load} />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );

describe('the search box', () => {
  it('jumps to the box on "/", lists matches, moves with the arrows and opens a page with Enter', async () => {
    page();
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    fireEvent.keyDown(document, { key: '/' });
    expect(document.activeElement).toBe(box);
    await act(async () => fireEvent.focus(box));
    fireEvent.change(box, { target: { value: 'agents' } });
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'PageAgentsBuild an agent loop with tools and a human approval.',
      'CourseAI Agents CourseHugging Face · self-paced',
    ]);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' }); // stays on the last
    expect(screen.getAllByRole('option')[1].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    fireEvent.keyDown(box, { key: 'ArrowUp' }); // stays on the first
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByTestId('where').textContent).toBe('/agents');
    expect((box as HTMLInputElement).value).toBe('');
  });

  it('opens a course in the lab’s course directory searched for it, and says when nothing matches', async () => {
    page();
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    await act(async () => fireEvent.focus(box));
    fireEvent.change(box, { target: { value: 'hugging' } });
    const hit = screen.getByRole('option');
    fireEvent.mouseEnter(hit);
    fireEvent.mouseDown(hit);
    expect(screen.getByTestId('where').textContent).toBe('/courses?course=hf-agents-course');
    fireEvent.change(box, { target: { value: 'zebra' } });
    expect(screen.getByText('Nothing found for “zebra”.')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('leaves "/" alone while typing elsewhere, and closes the list after the box loses focus', async () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <input aria-label="Other" />
        <SiteSearch load={async () => INDEX} />
      </MemoryRouter>,
    );
    const other = screen.getByRole('textbox', { name: 'Other' });
    other.focus();
    fireEvent.keyDown(other, { key: '/' });
    expect(document.activeElement).toBe(other);
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    await act(async () => fireEvent.focus(box));
    fireEvent.change(box, { target: { value: 'agents' } });
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.blur(box);
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole('listbox')).toBeNull();
    vi.useRealTimers();
  });

  it('says when the search could not load, and tries again on the next focus', async () => {
    let calls = 0;
    page(async () => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return INDEX;
    });
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    fireEvent.change(box, { target: { value: 'agents' } });
    expect(screen.getByText('Loading…')).toBeTruthy();
    await act(async () => fireEvent.focus(box));
    expect(screen.getByText('Search could not load. Try again.')).toBeTruthy();
    await act(async () => fireEvent.focus(box));
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });
});

describe('the search box, review fixes', () => {
  it('keeps the highlight in range after Down is pressed before the index loads, and ignores Enter while composing', async () => {
    // found in review: Down with no results set the highlight to -1, so nothing was selected once results came
    let finish: (hits: Hit[]) => void = () => {};
    page(() => new Promise((r) => (finish = r)));
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'agents' } });
    fireEvent.keyDown(box, { key: 'ArrowDown' }); // still loading: no results yet
    await act(async () => finish(INDEX));
    expect(screen.getAllByRole('option')[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(screen.getByTestId('where').textContent).toBe('/');
  });
});

describe('the search box, second review', () => {
  it('scrolls to a Bible section when already on the Bible', async () => {
    // found in review: the layout scrolls to a #section only on a new page, so nothing moved on /bible
    const scroll = vi.fn();
    render(
      <MemoryRouter initialEntries={['/bible']}>
        <div
          id="essentials-a-temperature"
          ref={(el) => {
            if (el) el.scrollIntoView = scroll;
          }}
        />
        <SiteSearch load={async () => INDEX} />
      </MemoryRouter>,
    );
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    await act(async () => fireEvent.focus(box));
    fireEvent.change(box, { target: { value: 'temperature' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(scroll).toHaveBeenCalled();
  });

  it('tries the load again when you type after it failed, without leaving the box', async () => {
    let calls = 0;
    page(async () => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return INDEX;
    });
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    await act(async () => fireEvent.focus(box));
    await act(async () => fireEvent.change(box, { target: { value: 'agents' } }));
    expect(calls).toBe(2);
    expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
  });
});

describe('the search box, third review', () => {
  it('links courses that share a title to each one, and lists both without a duplicate key', async () => {
    // found in review: six courses share a title, so results keyed by title collided and opened the wrong one
    const twin = (id: string, provider: string) => ({
      id,
      title: 'Building RAG Agents With LLMs',
      provider,
      format: 'self-paced',
      topics: ['rag'],
      summary: 'RAG agents.',
    });
    const index = buildIndex({
      ...SOURCES,
      courses: [twin('nvidia-a', 'NVIDIA'), twin('nvidia-b', 'NVIDIA workshop')],
    });
    expect(search(index, 'rag agents').map((h) => h.href)).toEqual([
      '/courses?course=nvidia-a',
      '/courses?course=nvidia-b',
    ]);
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    page(async () => index);
    const box = screen.getByRole('combobox', { name: 'Search the lab' });
    await act(async () => fireEvent.focus(box));
    fireEvent.change(box, { target: { value: 'rag agents' } });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
  });
});
