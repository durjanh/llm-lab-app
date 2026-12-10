// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { understandingService } from '@/services/understandingService';

import { Router } from '@/testing/router';
import UnderstandingPage from './UnderstandingPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('UnderstandingPage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(understandingService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    render(
      <Router>
        <UnderstandingPage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });
});
