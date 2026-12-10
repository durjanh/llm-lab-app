// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { foundryopsService } from '@/services/foundryopsService';

import { Router } from '@/testing/router';
import FoundryOpsPage from './FoundryOpsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FoundryOpsPage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(foundryopsService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    vi.spyOn(foundryopsService, 'deployments').mockResolvedValue({ deployments: [] });
    vi.spyOn(foundryopsService, 'quotas').mockResolvedValue({ quotas: [] });
    render(
      <Router>
        <FoundryOpsPage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });

  it('shows what one rate-limit call cost, in dollars', async () => {
    vi.spyOn(foundryopsService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    vi.spyOn(foundryopsService, 'deployments').mockResolvedValue({ deployments: [] });
    vi.spyOn(foundryopsService, 'quotas').mockResolvedValue({ quotas: [] });
    vi.spyOn(foundryopsService, 'rateLimit').mockResolvedValue({ headers: {}, ms: 120, cost_usd: 0.00123 });
    render(
      <Router>
        <FoundryOpsPage />
      </Router>,
    );
    screen.getByRole('button', { name: /Make one small call/ }).click();
    expect(await screen.findByText(/120 ms · \$0\.0012/)).toBeTruthy();
  });
});
