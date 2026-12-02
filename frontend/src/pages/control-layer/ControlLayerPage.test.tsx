// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { controlLayerService as svc, type Overview } from '@/services/controlLayerService';
import ControlLayerPage from './ControlLayerPage';

const where = (over: Partial<NonNullable<Overview['models'][number]['where']>>) => ({
  kind: 'claude',
  provider: 'Anthropic',
  runs_in: 'United States',
  in_eu: false,
  local: false,
  us_law: true,
  note: '',
  ...over,
});

const OVERVIEW = {
  consumers: [
    {
      id: 'tutor',
      label: 'tutor',
      kind: 'area',
      today_usd: 0,
      month_usd: 0,
      projected_month_usd: 0,
      calls_today: 0,
      saved_month_usd: 0,
      policy: null,
    },
  ],
  by_day: [],
  by_model: [],
  totals: {
    today_usd: 0,
    month_usd: 0,
    saved_month_usd: 0,
    blocked: 0,
    policies: 0,
    active_keys: 0,
    session_spent_usd: 0,
    session_budget_usd: 1,
  },
  blocked: [],
  keys: [],
  audit: [],
  models: [
    { id: 'ai/local', efforts: [], where: where({ kind: 'local', local: true, us_law: false }) },
    { id: 'claude-haiku-5-5', efforts: [] },
    { id: 'gpt-eu', efforts: [], where: where({ kind: 'gpt', in_eu: true }) },
  ],
  residency: { any: 'Anywhere', eu: 'EU only', local: 'This machine only' },
  efforts: ['low', 'medium', 'high'],
  call_log_size: 0,
  auto_routing: null,
} as unknown as Overview;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the residency rule on the control layer page', () => {
  it('shows where each model runs and saves an EU-only rule', async () => {
    vi.spyOn(svc, 'overview').mockResolvedValue(OVERVIEW);
    const save = vi.spyOn(svc, 'setPolicy').mockResolvedValue(undefined as never);
    render(
      <MemoryRouter>
        <ControlLayerPage />
      </MemoryRouter>,
    );
    const add = await screen.findByRole('button', { name: 'Add policy' });
    fireEvent.click(add);
    fireEvent.click(screen.getByLabelText('Only these models'));
    expect(screen.getByText('this machine')).toBeTruthy(); // the chips beside the models
    expect(screen.getByText('EU')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Residency'), { target: { value: 'eu' } });
    expect(screen.getByRole('link', { name: 'Where each model runs' }).getAttribute('href')).toBe('/sovereign-ai');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save policy' })));
    expect(save.mock.calls[0][1]).toMatchObject({ residency: 'eu' });
  });

  it('falls back to its own residency choices for an older backend', async () => {
    vi.spyOn(svc, 'overview').mockResolvedValue({ ...OVERVIEW, residency: undefined });
    render(
      <MemoryRouter>
        <ControlLayerPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add policy' }));
    const options = [...(screen.getByLabelText('Residency') as HTMLSelectElement).options].map((o) => o.value);
    expect(options).toEqual(['any', 'eu', 'local']);
  });
});
