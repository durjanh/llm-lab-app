// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  softwareFactoryService as svc,
  type Change,
  type FactoryInfo,
  type FactoryState,
} from '@/services/softwareFactoryService';
import SoftwareFactoryPage from './SoftwareFactoryPage';

const INFO = {
  models: ['claude-haiku-5-5'],
  default_model: 'claude-haiku-5-5',
  efforts: { 'claude-haiku-5-5': ['low'] },
  kinds: ['feature'],
  areas: ['reporting'],
  rules: {
    tiers: { low: 'Runs dark', medium: 'Diff approved', high: 'Plan and diff approved' },
    kind_tier: { feature: 'low' },
    area_tier: { reporting: 'low' },
    sensitive_paths: [],
    sensitive_words: [],
    medium_diff_lines: 50,
    max_diff_lines: 400,
    promote_after: 3,
    levels: {},
    start_level: 0,
    autonomy: [],
    raise_only: 'Raise only.',
  },
  statuses: [],
  change_budget_usd: 1,
  time_limit_s: 600,
  decision_timeout_s: 60,
  sandbox: { available: true, kind: 'docker' },
} as unknown as FactoryInfo;

const SUMMARY = {
  id: 'c1',
  ticket_id: 'T-1',
  title: 'Add a report',
  area: 'reporting',
  kind: 'feature',
  status: 'merged',
  tier: 'low',
  policy_tier: 'low',
  effective_tier: 'low',
  cost_usd: 0.1,
  model: 'claude-haiku-5-5',
  dark: true,
  human_steps: 0,
  stopped_reason: null,
};

const CHANGE = {
  ...SUMMARY,
  description: 'd',
  effort: 'low',
  plan: '',
  plan_files: [],
  diff: '',
  files: [],
  diff_lines: 0,
  tests: null,
  review: null,
  gates: [],
  audit: [],
  corrections: 0,
  tier_reasons: ['A small change'],
} as unknown as Change;

const STATE = {
  tickets: [
    {
      id: 'T-1',
      title: 'Add a report',
      description: 'd',
      kind: 'feature',
      area: 'reporting',
      tier: 'low',
      tier_reasons: ['small'],
      effective_tier: 'low',
      effective_reason: 'no change',
    },
  ],
  changes: [SUMMARY],
  ledger: {},
  metrics: {
    merged: 1,
    dark: 1,
    dark_share: 1,
    interventions: 0,
    escapes: 0,
    lead_time_s: 60,
    cost_per_change_usd: 0.1,
    blocked: 0,
  },
  running: null,
} as unknown as FactoryState;

const renderPage = () =>
  render(
    <MemoryRouter>
      <SoftwareFactoryPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(svc, 'info').mockResolvedValue(INFO);
  vi.spyOn(svc, 'state').mockResolvedValue(STATE);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the software factory page', () => {
  it('shows the server message when the factory state cannot load', async () => {
    vi.spyOn(svc, 'state').mockRejectedValue(new Error('State unavailable'));
    renderPage();
    expect((await screen.findByRole('alert')).textContent).toBe('State unavailable');
  });

  it('shows the server message when a change cannot be opened', async () => {
    vi.spyOn(svc, 'change').mockRejectedValue(new Error('Change not found'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /T-1 Add a report/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Change not found');
  });

  it('shows the server message when a run cannot start', async () => {
    vi.spyOn(svc, 'start').mockRejectedValue(new Error('No sandbox'));
    renderPage();
    const run = await screen.findByRole('button', { name: 'Run' });
    await waitFor(() => expect((run as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(run);
    expect((await screen.findByRole('alert')).textContent).toBe('No sandbox');
  });

  it('shows the server message when a merged change cannot be reverted', async () => {
    vi.spyOn(svc, 'change').mockResolvedValue(CHANGE);
    vi.spyOn(svc, 'revert').mockRejectedValue(new Error('Revert refused'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /T-1 Add a report/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Revert/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Revert refused');
  });

  it('shows the server message when a ticket cannot be added', async () => {
    vi.spyOn(svc, 'addTicket').mockRejectedValue(new Error('Ticket refused'));
    renderPage();
    await screen.findByText('Add a ticket');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Ticket refused');
  });

  it('shows the server message when the factory cannot be reset', async () => {
    vi.spyOn(svc, 'reset').mockRejectedValue(new Error('Reset refused'));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset the factory' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Reset refused');
  });

  it('shows the server message when a decision cannot be sent', async () => {
    vi.spyOn(svc, 'start').mockImplementation(async (_req, onEvent) => {
      onEvent({ type: 'run', run_id: 'r1' });
      onEvent({
        type: 'decision_needed',
        decision_id: 'd1',
        kind: 'diff',
        timeout_s: 60,
        diff: '+added',
        change_id: 'c1',
        ts: '2026-01-01T00:00:00Z',
      });
      await new Promise(() => {});
    });
    vi.spyOn(svc, 'decide').mockRejectedValue(new Error('Decision too late'));
    renderPage();
    const run = await screen.findByRole('button', { name: 'Run' });
    await waitFor(() => expect((run as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(run);
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Approve and merge' }));
    });
    expect(await screen.findByText('Decision too late')).toBeTruthy();
  });
});
