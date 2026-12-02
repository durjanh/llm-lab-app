// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { softwareFactoryService, type FactoryMetrics, type FactoryState } from '@/services/softwareFactoryService';
import SoftwareFactoryPage from './SoftwareFactoryPage';
import RoiStats from './RoiStats';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BASE: FactoryMetrics = {
  merged: 2,
  dark: 1,
  dark_share: 0.5,
  interventions: 1,
  escapes: 1,
  lead_time_s: 600,
  cost_per_change_usd: 0.2667,
  blocked: 0,
};

const inRouter = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);

describe('return on spend', () => {
  it('shows what the spend bought, counting the attempts that never shipped', () => {
    inRouter(
      <RoiStats
        m={{ ...BASE, ship_rate: 0.667, cost_per_merged_usd: 0.4, change_failure_rate: 0.5, wasted_share: 0.25 }}
      />,
    );
    expect(screen.getByText('67%')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('25%')).toBeTruthy();
    expect(screen.getByRole('link', { name: /ROI and total cost of ownership/ }).getAttribute('href')).toBe(
      '/delivery',
    );
  });

  it('shows nothing before any change has finished, or for an older backend', () => {
    const none = { ...BASE, ship_rate: null, cost_per_merged_usd: null, change_failure_rate: null, wasted_share: null };
    expect(inRouter(<RoiStats m={none} />).container.querySelector('.sf-roi')).toBeNull();
    cleanup();
    expect(inRouter(<RoiStats m={BASE} />).container.querySelector('.sf-roi')).toBeNull();
  });

  it('shows a dash for a ratio that cannot be worked out yet', () => {
    const early = { ...BASE, ship_rate: 0, cost_per_merged_usd: null, change_failure_rate: null, wasted_share: 1 };
    inRouter(<RoiStats m={early} />);
    expect(screen.getAllByText('—').length).toBe(2); // nothing merged: no cost per change, no failure rate
  });

  it('appears on the factory page under its other numbers', async () => {
    const state = {
      tickets: [],
      changes: [],
      ledger: {},
      metrics: { ...BASE, ship_rate: 1, cost_per_merged_usd: 0.3, change_failure_rate: 0, wasted_share: 0 },
      running: null,
    } as unknown as FactoryState;
    vi.spyOn(softwareFactoryService, 'state').mockResolvedValue(state);
    inRouter(<SoftwareFactoryPage />);
    expect(await screen.findByRole('region', { name: 'Return on spend' })).toBeTruthy();
  });
});
