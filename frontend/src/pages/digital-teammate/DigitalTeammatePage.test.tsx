// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { teammateService, type TeammateInfo, type TeammateState } from '@/services/teammateService';
import DigitalTeammatePage from './DigitalTeammatePage';

const INFO: TeammateInfo = {
  agent: {
    name: 'Orrin',
    kind: 'AI agent',
    email: 'orrin@example.com',
    handle: 'orrin',
    id: 'a1',
    company: 'Acme',
    owner: 'Sam',
    reports_to: 'Sam',
    reports_to_role: 'Ops lead',
    does: 'Checks supply.',
  },
  people: [{ name: 'Sam', role: 'Ops lead', you: true }],
  you: 'Sam',
  company: 'Acme',
  mention: '@Orrin',
  rules: [],
  scopes: {},
  samples: [],
  docs: {},
  model: 'claude-haiku-5-5',
  proactive_daily_limit: 1,
  demand: { product: 'Widgets', quarter: 'Q1', batches_needed: 10, internal_batches: 4, need_by_weeks: 8, gap: 6 },
  suppliers: [],
  tools: [],
};
const STATE: TeammateState = {
  threads: [],
  settings: { enabled: true, scopes: [], proactive: false, seeded_on: '2026-01-01' },
  audit: [],
  proactive: { today: 0, limit: 1 },
};

beforeEach(() => {
  vi.spyOn(teammateService, 'info').mockResolvedValue(INFO);
  vi.spyOn(teammateService, 'state').mockResolvedValue(STATE);
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    default_model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'gpt-5.4-mini'],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the digital teammate page', () => {
  it('lists the models, naming the Azure OpenAI ones, and shows what has been spent', async () => {
    render(<DigitalTeammatePage />);
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
    expect(screen.getByText('Spent here: $0.0000')).toBeTruthy();
  });

  it('adds the cost of the morning check to what has been spent', async () => {
    vi.spyOn(teammateService, 'morningCheck').mockResolvedValue({
      ...STATE,
      posted: true,
      message: 'Posted.',
      cost_usd: 0.25,
    } as Awaited<ReturnType<typeof teammateService.morningCheck>>);
    render(<DigitalTeammatePage />);
    await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' });
    fireEvent.click(screen.getByRole('tab', { name: 'Admin centre' }));
    fireEvent.click(await screen.findByRole('button', { name: /morning/i }));
    expect(await screen.findByText('Spent here: $0.25')).toBeTruthy();
  });

  it('shows the server message when resetting the channel fails', async () => {
    vi.spyOn(teammateService, 'reset').mockRejectedValue(new Error('Reset refused'));
    render(<DigitalTeammatePage />);
    await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' });
    fireEvent.click(screen.getByRole('button', { name: 'Reset the channel' }));
    await waitFor(() => expect(screen.getByText('Reset refused')).toBeTruthy());
  });

  it('shows the server message when the page cannot load', async () => {
    vi.spyOn(teammateService, 'info').mockRejectedValue(new Error('Backend down'));
    render(<DigitalTeammatePage />);
    expect(await screen.findByText('Backend down')).toBeTruthy();
  });
});
