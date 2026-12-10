// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { redTeamService } from '@/services/redTeamService';
import RedTeamPage from './RedTeamPage';

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    models: ['claude-haiku-5-5'],
    default_model: 'claude-haiku-5-5',
  });
  vi.spyOn(redTeamService, 'suites').mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the red-team page', () => {
  it('shows the server message when its first call fails', async () => {
    vi.spyOn(redTeamService, 'info').mockRejectedValue(new Error('The lab backend is not running.'));
    render(
      <MemoryRouter>
        <RedTeamPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });
});
