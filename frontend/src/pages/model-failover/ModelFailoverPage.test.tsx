// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from '@/testing/router';
import { modelFailoverService } from '@/services/modelFailoverService';
import ModelFailoverPage from './ModelFailoverPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the model failover page', () => {
  it('shows the server message when the failover details cannot load', async () => {
    vi.spyOn(modelFailoverService, 'info').mockRejectedValue(new Error('Failover unavailable'));
    vi.spyOn(modelFailoverService, 'list').mockResolvedValue({ conversations: [] } as never);
    vi.spyOn(modelFailoverService, 'catalog').mockReturnValue(new Promise(() => {}));
    render(
      <Router>
        <ModelFailoverPage />
      </Router>,
    );
    expect(await screen.findByText(/Failover unavailable/)).toBeTruthy();
  });
});
