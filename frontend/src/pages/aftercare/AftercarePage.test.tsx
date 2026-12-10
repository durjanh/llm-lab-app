// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aftercareService } from '@/services/aftercareService';
import { statusService, tutorService } from '@/services';
import { Router } from '@/testing/router';
import AftercarePage from './AftercarePage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AftercarePage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(aftercareService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    vi.spyOn(aftercareService, 'phoneInfo').mockRejectedValue(new Error('no'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    vi.spyOn(tutorService, 'config').mockRejectedValue(new Error('no'));
    render(
      <Router>
        <AftercarePage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });
});
