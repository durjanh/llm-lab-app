// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supportDeskService } from '@/services/supportDeskService';
import { statusService } from '@/services/statusService';
import { Router } from '@/testing/router';
import SupportDeskPage from './SupportDeskPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SupportDeskPage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(supportDeskService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    render(
      <Router>
        <SupportDeskPage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });
});
