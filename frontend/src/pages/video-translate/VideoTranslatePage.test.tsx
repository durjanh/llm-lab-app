// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { videoTranslateService } from '@/services/videoTranslateService';
import VideoTranslatePage from './VideoTranslatePage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the video translation page', () => {
  it('shows the server message when the page cannot load its details, and the spend so far', async () => {
    vi.spyOn(videoTranslateService, 'info').mockRejectedValue(new Error('Video service unavailable'));
    render(<VideoTranslatePage />);
    expect(await screen.findByText('Video service unavailable')).toBeTruthy();
    expect(screen.getByText('Spent here: $0.0000')).toBeTruthy();
  });
});
