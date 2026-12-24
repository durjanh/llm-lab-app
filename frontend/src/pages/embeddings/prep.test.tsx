// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as embedder from '@/lib/embedder';
import type { fakeEmbedder } from '@/testing/fakeEmbedder';
import ChunkingLab from './ChunkingLab';
import Cleaning from './Cleaning';
import ContextLength from './ContextLength';
import EmbeddingsPage from './EmbeddingsPage';
import { fixedUnits, parseDoc } from './chunking';
import { POLICY } from './chunkingData';
import { FILTERS, PAGES, clean } from './cleanText';

vi.mock('@/lib/embedder', async () => {
  const { fakeEmbedder } = await import('@/testing/fakeEmbedder');
  const f = fakeEmbedder();
  return { Embedder: f.Embedder, __fake: f };
});
vi.mock('./engine', () => ({ mount: () => {} }));
vi.mock('./RagVsCag', () => ({ default: () => <div>RAG, CAG and reading everything</div> }));

const fake = (embedder as unknown as { __fake: ReturnType<typeof fakeEmbedder> }).__fake;
const E = embedder.Embedder as unknown as ReturnType<typeof fakeEmbedder>['Embedder'];

beforeEach(() => {
  fake.setReady(false);
  fake.setLimit(400);
  fake.fail(null);
  E.load.mockClear();
  E.embed.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const slider = (name: string, value: number) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const fixedRow = () =>
  screen.getAllByRole('row').find((r) => r.textContent?.startsWith('Fixed size') && /of 12/.test(r.textContent))!;

describe('the five chunking strategies', () => {
  it('loads the model when asked, then scores every strategy on the twelve questions', async () => {
    render(<ChunkingLab />);
    fireEvent.click(screen.getByRole('button', { name: 'Load MiniLM (23 MB) and compare' }));
    await screen.findByText('Hit@1', { exact: false });
    expect(E.load).toHaveBeenCalledTimes(1);
    for (const name of ['Fixed size', 'By section', 'Semantic', 'Sentence window', 'Parent-child'])
      expect(screen.getAllByText(name).length).toBeGreaterThan(1);
    expect(within(fixedRow()).getByText(String(fixedUnits(parseDoc(POLICY), 40, 0).length))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Compare the five' })).toBeTruthy();
    expect(screen.getAllByText(/^#\d+$|^cut$/).length).toBeGreaterThan(0);
  });

  it('runs once for a double click, and again with the latest settings when they change mid-run', async () => {
    render(<ChunkingLab />);
    const release = fake.pause();
    const button = screen.getByRole('button', { name: /and compare/ });
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => release());
    await screen.findByText('Hit@1', { exact: false });
    expect(E.load).toHaveBeenCalledTimes(1);

    const again = fake.pause();
    slider('Fixed size', 60);
    slider('Fixed overlap', 20);
    slider('Passages sent', 2);
    await act(async () => again());
    await screen.findByText('Hit@2', { exact: false });
    await waitFor(() =>
      expect(within(fixedRow()).getByText(String(fixedUnits(parseDoc(POLICY), 60, 20).length))).toBeTruthy(),
    );
  });

  it('keeps the overlap smaller than the chunk', () => {
    render(<ChunkingLab />);
    slider('Fixed size', 15);
    slider('Fixed overlap', 30);
    expect(screen.getByText('Fixed overlap, words').parentElement!.textContent).toContain('10');
  });

  it('says what failed', async () => {
    fake.setReady(true);
    fake.fail(new Error('model gone'));
    render(<ChunkingLab />);
    fireEvent.click(screen.getByRole('button', { name: 'Compare the five' }));
    expect(await screen.findByText('The comparison failed: model gone')).toBeTruthy();
  });

  it('sets nothing after the page is left mid-run', async () => {
    const errors = vi.spyOn(console, 'error');
    const release = fake.pause();
    const { unmount } = render(<ChunkingLab />);
    fireEvent.click(screen.getByRole('button', { name: /and compare/ }));
    unmount();
    await act(async () => release());
    fake.fail(new Error('late'));
    const second = render(<ChunkingLab />);
    const hold = fake.pause();
    fireEvent.click(second.getByRole('button', { name: /Compare|compare/ }));
    second.unmount();
    await act(async () => hold());
    expect(errors).not.toHaveBeenCalled();
  });

  it('guides the choice by scenario', () => {
    render(<ChunkingLab />);
    expect(screen.getByText('Parent-child (small to big) or sentence windows')).toBeTruthy();
  });
});

describe('an embedding model’s context length', () => {
  it('shows the answer cut off once it falls past the model’s limit', async () => {
    render(<ContextLength />);
    fireEvent.click(screen.getByRole('button', { name: 'Load MiniLM (23 MB) and measure' }));
    expect((await screen.findAllByText('No: cut off, the vector is the same as without it')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Yes').length).toBeGreaterThan(0);
    expect(screen.getByText(/falls past MiniLM’s limit/)).toBeTruthy();
  });

  it('says every answer was read when the limit is long enough', async () => {
    fake.setReady(true);
    fake.setLimit(10_000);
    render(<ContextLength />);
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(await screen.findByText(/Every answer was read/)).toBeTruthy();
  });

  it('measures once for a double click, reports a failure, and sets nothing after unmounting', async () => {
    const release = fake.pause();
    const { unmount } = render(<ContextLength />);
    const button = screen.getByRole('button', { name: /measure/i });
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => release());
    await screen.findByText(/falls past/);
    expect(E.load).toHaveBeenCalledTimes(1);

    fake.fail(new Error('no model'));
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(await screen.findByText('The measurement failed: no model')).toBeTruthy();

    const hold = fake.pause();
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    unmount();
    await act(async () => hold());
    fake.fail(null);
    const late = fake.pause();
    const again = render(<ContextLength />);
    fireEvent.click(again.getByRole('button', { name: 'Measure' }));
    again.unmount();
    await act(async () => late());
  });
});

describe('cleaning extracted text', () => {
  it('lists what each filter removes and how much of the text was noise', () => {
    render(<Cleaning />);
    const all = clean(PAGES, new Set(FILTERS.map((f) => f.id)));
    expect(screen.getByText(`Removed (${all.removed.length} lines)`)).toBeTruthy();
    expect(screen.getByText(/% of what would have been embedded and stored was noise/)).toBeTruthy();
    for (const f of FILTERS) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(f.name) }));
    expect(screen.getByText('Removed (0 lines)')).toBeTruthy();
    expect(screen.getByText(/With no filter on/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Page numbers/ }));
    expect(screen.getByText('Removed (3 lines)')).toBeTruthy();
  });

  it('shows the noise in the chunks a raw index retrieves', async () => {
    render(<Cleaning />);
    fireEvent.click(screen.getByRole('button', { name: 'Load MiniLM (23 MB) and search' }));
    expect((await screen.findAllByText(/of 25 words are noise/)).length).toBe(3);
  });

  it('drops a search whose filters changed while it ran, and searches once for a double click', async () => {
    fake.setReady(true);
    render(<Cleaning />);
    const release = fake.pause();
    const button = screen.getByRole('button', { name: 'Search raw and cleaned' });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('checkbox', { name: /Page numbers/ }));
    await act(async () => release());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Search raw and cleaned' })).toHaveProperty('disabled', false),
    );
    expect(screen.queryByText(/of 25 words are noise/)).toBeNull();
    expect(E.embed).toHaveBeenCalledTimes(3);
  });

  it('reports a failure and sets nothing after unmounting', async () => {
    fake.setReady(true);
    fake.fail(new Error('offline'));
    const { unmount } = render(<Cleaning />);
    fireEvent.click(screen.getByRole('button', { name: 'Search raw and cleaned' }));
    expect(await screen.findByText('The search failed: offline')).toBeTruthy();
    const hold = fake.pause();
    fireEvent.click(screen.getByRole('button', { name: 'Search raw and cleaned' }));
    unmount();
    await act(async () => hold());
    fake.fail(null);
    const late = fake.pause();
    const again = render(<Cleaning />);
    fireEvent.click(again.getByRole('button', { name: 'Search raw and cleaned' }));
    again.unmount();
    await act(async () => late());
  });
});

describe('the embeddings page', () => {
  it('has the four preparation sections, each with the anchor the exam maps link to', () => {
    const { container } = render(<EmbeddingsPage />);
    expect(screen.getByRole('heading', { name: 'Preparing documents for retrieval' })).toBeTruthy();
    for (const id of ['extraction', 'cleaning', 'chunking-strategies', 'context-length'])
      expect(container.querySelector(`#${id}`)).not.toBeNull();
    expect(screen.getByText('Docling')).toBeTruthy();
  });
});
