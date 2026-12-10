// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryStoresService } from '@/services/memoryStoresService';
import MemoryStoresPage from './MemoryStoresPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the memory stores page', () => {
  it('shows the server message when its first call fails', async () => {
    vi.spyOn(memoryStoresService, 'list').mockRejectedValue(new Error('The lab backend is not running.'));
    render(
      <MemoryRouter>
        <MemoryStoresPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });
});
