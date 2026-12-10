// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchlabService } from '@/services/searchlabService';

import { Router } from '@/testing/router';
import SearchLabPage from './SearchLabPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SearchLabPage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(searchlabService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    render(
      <Router>
        <SearchLabPage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });
});
