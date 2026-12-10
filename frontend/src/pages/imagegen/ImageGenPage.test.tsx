// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { imagegenService } from '@/services/imagegenService';

import { Router } from '@/testing/router';
import ImageGenPage from './ImageGenPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ImageGenPage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(imagegenService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    render(
      <Router>
        <ImageGenPage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });
});
