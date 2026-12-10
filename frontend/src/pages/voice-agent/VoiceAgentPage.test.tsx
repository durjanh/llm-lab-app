// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { voiceAgentService } from '@/services/voiceAgentService';
import { tutorService } from '@/services';
import { Router } from '@/testing/router';
import VoiceAgentPage from './VoiceAgentPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('VoiceAgentPage', () => {
  it('shows the server message when the page cannot load its information', async () => {
    vi.spyOn(voiceAgentService, 'info').mockRejectedValue(new Error('Backend unreachable'));
    vi.spyOn(voiceAgentService, 'normalise').mockRejectedValue(new Error('no'));
    vi.spyOn(tutorService, 'config').mockRejectedValue(new Error('no'));
    render(
      <Router>
        <VoiceAgentPage />
      </Router>,
    );
    expect(await screen.findByText(/Backend unreachable/)).toBeTruthy();
  });
});
