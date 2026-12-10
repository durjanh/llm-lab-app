// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { atWorkService } from '@/services/atWorkService';
import { CheckAnswer } from './Tools';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CheckAnswer', () => {
  it('shows the server message when the answer check fails', async () => {
    vi.spyOn(atWorkService, 'check').mockRejectedValue(new Error('Budget spent'));
    render(<CheckAnswer p={{ models: ['claude-haiku-5-5'], model: 'claude-haiku-5-5', setModel: () => undefined }} />);
    screen.getByRole('button', { name: 'Check this answer' }).click();
    expect(await screen.findByText(/Budget spent/)).toBeTruthy();
  });
});
