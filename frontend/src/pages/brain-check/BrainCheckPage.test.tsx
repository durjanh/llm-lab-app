// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from '@/testing/router';
import { brainService } from '@/services/brainService';
import { statusService } from '@/services/statusService';
import BrainCheckPage from './BrainCheckPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BrainCheckPage', () => {
  it('lists the models, marking the ones that are not Claude', async () => {
    vi.spyOn(brainService, 'info').mockResolvedValue({ risks: [], notice: '', clock_time: '', model: '' });
    vi.spyOn(statusService, 'status').mockResolvedValue({
      default_model: 'claude-haiku-5-5',
      models: ['claude-haiku-5-5', 'gpt-5.4-mini'],
    } as never);
    render(
      <Router>
        <BrainCheckPage />
      </Router>,
    );
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'claude-haiku-5-5' })).toBeTruthy();
  });

  it('shows the server message when the page cannot load', async () => {
    vi.spyOn(brainService, 'info').mockRejectedValue(new Error('the brain service is down'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ default_model: 'claude-haiku-5-5', models: [] } as never);
    render(
      <Router>
        <BrainCheckPage />
      </Router>,
    );
    expect(await screen.findByText('the brain service is down')).toBeTruthy();
  });
});
