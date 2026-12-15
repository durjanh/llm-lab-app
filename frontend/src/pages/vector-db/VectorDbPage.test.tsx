// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { vectorDbService } from '@/services/vectorDbService';
import VectorDbPage from './VectorDbPage';

vi.mock('@/lib/canvasStage', () => ({
  // the test browser has no canvas drawing: a stage that draws nothing
  createStage: () => ({
    ctx: {},
    reduce: false, // nothing draws until a frame runs, and none does here
    css: () => '',
    restartClock: () => {},
    setClock: () => {},
    start: () => {},
    stop: () => {},
  }),
}));

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    models: ['claude-haiku-5-5'],
    default_model: 'claude-haiku-5-5',
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the vector database page', () => {
  it('shows the server message when its first call fails', async () => {
    vi.spyOn(vectorDbService, 'status').mockRejectedValue(new Error('The lab backend is not running.'));
    render(
      <MemoryRouter>
        <VectorDbPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });

  it('searches with the filters, shows each row’s region, date and metadata, and the memory panel', async () => {
    vi.spyOn(vectorDbService, 'status').mockResolvedValue({
      embedder: { configured: true, has_model: true, model: 'nomic' },
      database: {
        where: 'x',
        running: true,
        settings: { shared_buffers: { value: '128MB', bytes: 134217728 } },
        tables: [{ name: 'chunks_768', rows: 12, bytes: 1, indexes: [{ name: 'chunks_768_embedding', bytes: 8192 }] }],
      },
      chunk_chars: 700,
      regions: ['UK', 'EU', 'US'],
      samples: {},
      dims: 768,
      sources: [{ collection: 'tickets', source: 'T-1001', chunks: 1 }],
    });
    const row = {
      id: 1,
      source: 'T-1001',
      chunk: 0,
      content: 'Wrong VAT',
      similarity: 0.8,
      region: 'UK',
      published: '2026-03-02',
      metadata: { priority: 'high' },
    };
    const list = { sql: 'SELECT', ms: 1, rows: [row] };
    const search = vi.spyOn(vectorDbService, 'search').mockResolvedValue({
      semantic: list,
      keyword: list,
      hybrid: list,
      plan: 'PLAN',
      plan_ranked: 'RANKED',
      plan_euclidean: 'E',
      embed_ms: 1,
      dims: 768,
      model: 'nomic',
      query_head: [0.1],
    });
    render(
      <MemoryRouter>
        <VectorDbPage />
      </MemoryRouter>,
    );
    await screen.findByText(/Size memory to the index/);
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'UK' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-03-01' } });
    const meta = screen.getByLabelText('Metadata');
    fireEvent.change(meta, { target: { value: 'priority' } });
    expect(screen.getByText('“priority” needs the form key=value')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Search' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(meta, { target: { value: 'priority=high' } });
    fireEvent.click(button);
    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(search.mock.calls[0][4]).toEqual({
      tags: [],
      region: 'UK',
      since: '2026-03-01',
      until: null,
      metadata: { priority: 'high' },
    });
    expect((await screen.findAllByText('priority: high')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('UK · 2026-03-02').length).toBeGreaterThan(0);
    expect(screen.getByText('Watching the plan change: before and after the HNSW index')).toBeTruthy();
    const planBefore = vi.spyOn(vectorDbService, 'planBefore').mockResolvedValue({ plan: 'NO INDEX' });
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'EU' } }); // changed after the search
    fireEvent.click(screen.getByRole('button', { name: 'Show the plan without the index' }));
    expect(await screen.findByText('NO INDEX')).toBeTruthy();
    expect(planBefore.mock.calls[0]).toEqual([
      'tickets',
      'How many days of holiday do I get?',
      5,
      search.mock.calls[0][4],
    ]); // the search shown, not what the inputs say now
    fireEvent.click(screen.getByRole('button', { name: 'Search' })); // a new search: no plan of the last one stays
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: 'Show the plan without the index' })).toBeTruthy();
    expect(screen.queryByText('NO INDEX')).toBeNull();
    const answer = vi.spyOn(vectorDbService, 'answer').mockResolvedValue({
      answer: 'Send a corrected invoice [1].',
      passages: [row],
      cited: [1],
      unknown: [],
      cost_usd: 0.001,
      model: 'm',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    await waitFor(() => expect(answer).toHaveBeenCalled());
    expect(answer.mock.calls[0][5]).toEqual(search.mock.calls[1][4]); // the filters of the search shown
  });
});
