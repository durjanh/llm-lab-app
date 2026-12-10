// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { graphragService } from '@/services/graphragService';
import GraphRagPage from './GraphRagPage';

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    models: ['claude-haiku-5-5'],
    default_model: 'claude-haiku-5-5',
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the GraphRAG page', () => {
  it('shows the server message when its first call fails', async () => {
    vi.spyOn(graphragService, 'status').mockRejectedValue(new Error('The lab backend is not running.'));
    render(
      <MemoryRouter>
        <GraphRagPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });
});
