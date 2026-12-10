// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from '@/testing/router';
import { loraService } from '@/services/loraService';
import { statusService } from '@/services/statusService';
import LoraPage from './LoraPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LoraPage', () => {
  it('shows the server message when the page cannot load', async () => {
    vi.spyOn(loraService, 'info').mockRejectedValue(new Error('the training service is down'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    render(
      <Router>
        <LoraPage />
      </Router>,
    );
    expect(await screen.findByText('the training service is down')).toBeTruthy();
  });
});
