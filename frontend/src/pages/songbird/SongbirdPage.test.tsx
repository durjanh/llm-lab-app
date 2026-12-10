// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { songbirdService } from '@/services/songbirdService';
import { statusService } from '@/services/statusService';
import SongbirdPage from './SongbirdPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SongbirdPage', () => {
  it('shows the server message when a song cannot be composed', async () => {
    vi.spyOn(statusService, 'status').mockResolvedValue({
      default_model: 'claude-haiku-5-5',
      models: ['claude-haiku-5-5'],
    } as never);
    vi.spyOn(songbirdService, 'compose').mockRejectedValue(new Error('the composer is down'));
    render(<SongbirdPage />);
    const button = await screen.findByRole('button', { name: /compose/i });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByText('the composer is down')).toBeTruthy();
  });
});
