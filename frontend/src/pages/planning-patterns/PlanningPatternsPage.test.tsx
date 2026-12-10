// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { planningPatternsService } from '@/services/planningPatternsService';
import { statusService } from '@/services/statusService';
import { Router } from '@/testing/router';
import PlanningPatternsPage from './PlanningPatternsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PlanningPatternsPage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(planningPatternsService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    vi.spyOn(statusService, 'status').mockRejectedValue(new Error('no'));
    render(
      <Router>
        <PlanningPatternsPage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });
});
