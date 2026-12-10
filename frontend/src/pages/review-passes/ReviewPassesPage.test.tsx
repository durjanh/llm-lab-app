// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from '@/testing/router';
import { reviewPassesService } from '@/services/reviewPassesService';
import { statusService } from '@/services/statusService';
import ReviewPassesPage from './ReviewPassesPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ReviewPassesPage', () => {
  it('shows the server message when the page cannot load', async () => {
    vi.spyOn(reviewPassesService, 'info').mockRejectedValue(new Error('the review service is down'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    render(
      <Router>
        <ReviewPassesPage />
      </Router>,
    );
    expect(await screen.findByText('the review service is down')).toBeTruthy();
  });
});
