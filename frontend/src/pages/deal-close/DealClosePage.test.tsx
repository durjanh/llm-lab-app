// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dealsService, type DealsInfo, type DealsState } from '@/services/dealsService';
import { statusService } from '@/services/statusService';
import DealClosePage from './DealClosePage';

const INFO: DealsInfo = {
  steps: [{ id: 'trigger', name: 'Deal closes', who: 'code', does: 'Starts the chain.' }],
  rules: [],
  daily_cap: 5,
  model: 'claude-haiku-5-5',
  company: 'Acme',
  product: 'Widgets',
  thresholds: { A: 80, B: 60 },
};
const STATE: DealsState = { deals: [], outreach: [], cap: { limit: 5, sent_today: 0, left: 5 }, accounts: 0 };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DealClosePage', () => {
  it('lists the models, marks the Azure ones, and shows what has been spent', async () => {
    vi.spyOn(dealsService, 'info').mockResolvedValue(INFO);
    vi.spyOn(dealsService, 'state').mockResolvedValue(STATE);
    vi.spyOn(dealsService, 'contacts').mockResolvedValue({ contacts: [] });
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: ['claude-haiku-5-5', 'gpt-5.4-mini'] } as never);
    render(<DealClosePage />);
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
    expect(screen.getByText('Spent here: $0.0000')).toBeTruthy();
  });

  it('shows the server message when the data cannot load', async () => {
    vi.spyOn(dealsService, 'info').mockRejectedValue(new Error('the deals service is down'));
    vi.spyOn(dealsService, 'state').mockResolvedValue(STATE);
    vi.spyOn(dealsService, 'contacts').mockResolvedValue({ contacts: [] });
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    render(<DealClosePage />);
    expect(await screen.findByText('the deals service is down')).toBeTruthy();
  });
});
