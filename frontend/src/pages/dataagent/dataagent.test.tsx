// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DataAgentPage from './DataAgentPage';

/* The page draws a typed query's rows with the shared chart and table. */

const svc = vi.hoisted(() => ({ signIn: vi.fn(), viewers: vi.fn(), model: vi.fn(), sql: vi.fn() }));
vi.mock('@/services', async (original) => ({
  ...(await original<object>()),
  dataagentService: svc,
  statusService: { status: () => Promise.resolve({ default_model: 'claude-haiku-5-5', models: ['claude-haiku-5-5'] }) },
}));
afterEach(cleanup);

it('shows the rows of SQL typed in its tab', async () => {
  svc.viewers.mockResolvedValue({ viewers: [{ id: 'maya', name: 'Maya', company: 'Harbourside Labs' }] });
  svc.model.mockResolvedValue({
    topics: [{ topic: 'prs', label: 'Pull requests', description: '', dimensions: [], measures: [], timeframes: [] }],
    timeframes: [],
    max_rows: 500,
    schema: { dialect: 'sql', tables: [], joins: [], timestamps: '' },
    dashboards: {},
    viewer: { id: 'maya', name: 'Maya', company: 'Harbourside Labs' },
  });
  svc.sql.mockResolvedValue({
    query: { sql: 'SELECT 1' },
    row_count: 1,
    ms: 2,
    params: [],
    cached: false,
    sql: 'SELECT 1',
    columns: ['team', 'merged'],
    rows: [{ team: 'Core', merged: 12 }],
  });
  render(<DataAgentPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'SQL' }));
  fireEvent.change(document.querySelector('textarea')!, { target: { value: 'SELECT 1' } });
  fireEvent.click(screen.getByRole('button', { name: /^Run/ }));
  expect((await screen.findAllByText('Merged')).length).toBeGreaterThan(0);
  expect(screen.getAllByText('Core').length).toBeGreaterThan(0);
});
