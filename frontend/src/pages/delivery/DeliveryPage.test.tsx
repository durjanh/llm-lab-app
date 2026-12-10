// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliveryService } from '@/services/deliveryService';
import { statusService } from '@/services/statusService';
import { Router } from '@/testing/router';
import DeliveryPage from './DeliveryPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DeliveryPage', () => {
  it('shows the server message when the design call fails', async () => {
    vi.spyOn(statusService, 'status').mockResolvedValue({
      models: ['claude-haiku-5-5'],
      default_model: 'claude-haiku-5-5',
    } as never);
    vi.spyOn(deliveryService, 'design').mockRejectedValue(new Error('Budget spent'));
    render(
      <Router>
        <DeliveryPage />
      </Router>,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /design it/i })).toBeTruthy());
    screen.getByRole('button', { name: /design it/i }).click();
    expect(await screen.findByText(/Budget spent/)).toBeTruthy();
  });
});
