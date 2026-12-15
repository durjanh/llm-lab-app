// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VectorSearchResult } from '@/services/vectorDbService';
import { Plans } from './plans';

afterEach(cleanup);

const list = { sql: '', ms: 0, rows: [] };
const base: VectorSearchResult = {
  semantic: list,
  keyword: list,
  hybrid: list,
  plan: 'Sort\n  -> Index Scan using chunks_768_scope',
  embed_ms: 1,
  dims: 768,
  model: 'm',
  query_head: [],
};
const full = { ...base, plan_ranked: 'RANKED', plan_filtered: 'FILTERED', plan_euclidean: 'EUCLIDEAN' };

describe('the plans', () => {
  it('shows the plan chosen, and no comparison when the server sent none', () => {
    const { container } = render(<Plans found={base} before={vi.fn()} />);
    expect(container.querySelectorAll('details')).toHaveLength(1);
    expect(screen.getByText(/Index Scan using chunks_768_scope/)).toBeTruthy();
  });

  it('watches the plan change: after, filters first and the wrong operator, with "before" on request', async () => {
    const before = vi.fn().mockResolvedValue({ plan: 'BEFORE' });
    const { container } = render(<Plans found={full} before={before} />);
    const titles = [...container.querySelectorAll('.vd-plan h3')].map((h) => h.textContent);
    expect(titles).toEqual([
      'Before the index',
      'After: HNSW ranks the rows',
      'Or: the filters’ indexes first',
      'Sorted by Euclidean distance (<->)',
    ]);
    expect(before).not.toHaveBeenCalled(); // it locks the table for a moment: only when asked
    fireEvent.click(screen.getByRole('button', { name: 'Show the plan without the index' }));
    expect(await screen.findByText('BEFORE')).toBeTruthy();
    expect([...container.querySelectorAll('.vd-plan pre')].map((p) => p.textContent)).toEqual([
      'BEFORE',
      'RANKED',
      'FILTERED',
      'EUCLIDEAN',
    ]);
    expect(container.textContent).toContain('vector_cosine_ops');
  });

  it('says so when there is no plan, or the request failed, and lets you try again', async () => {
    const before = vi.fn().mockResolvedValueOnce({ plan: null }).mockRejectedValueOnce(new Error('Backend down'));
    render(<Plans found={{ ...base, plan_ranked: 'RANKED', plan_euclidean: 'E' }} before={before} />);
    expect(screen.queryByText('Or: the filters’ indexes first')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the plan without the index' }));
    expect(await screen.findByText(/The table was busy/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show the plan without the index' }));
    expect(await screen.findByText('Backend down')).toBeTruthy();
  });
});
