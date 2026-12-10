// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { tokenCounterService } from '@/services/tokenCounterService';
import TokenCounterPage from './TokenCounterPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the token counter page', () => {
  it('shows the server message when the model list cannot load', async () => {
    vi.spyOn(tokenCounterService, 'models').mockRejectedValue(new Error('Counter unavailable'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ available: true });
    render(<TokenCounterPage />);
    expect(await screen.findByText(/Counter unavailable/)).toBeTruthy();
  });
});
