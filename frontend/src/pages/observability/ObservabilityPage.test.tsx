// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from '@/testing/router';
import { observabilityService } from '@/services/observabilityService';
import { statusService } from '@/services/statusService';
import ObservabilityPage from './ObservabilityPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ObservabilityPage', () => {
  it('shows the server message when the page cannot load', async () => {
    vi.spyOn(observabilityService, 'overview').mockRejectedValue(new Error('the monitor is down'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    render(
      <Router>
        <ObservabilityPage />
      </Router>,
    );
    expect(await screen.findByText('the monitor is down')).toBeTruthy();
  });
});
