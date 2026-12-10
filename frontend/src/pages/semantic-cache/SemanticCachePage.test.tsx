// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { semanticCacheService } from '@/services/semanticCacheService';
import SemanticCachePage from './SemanticCachePage';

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

describe('the semantic cache page', () => {
  it('shows the server message when its first call fails', async () => {
    vi.spyOn(semanticCacheService, 'status').mockRejectedValue(new Error('The lab backend is not running.'));
    render(
      <MemoryRouter>
        <SemanticCachePage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });
});
