// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractionService } from '@/services/extractionService';
import { statusService } from '@/services/statusService';
import ExtractionPage from './ExtractionPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ExtractionPage', () => {
  it('shows the server message when the page cannot load', async () => {
    vi.spyOn(extractionService, 'info').mockRejectedValue(new Error('the extraction service is down'));
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    render(<ExtractionPage />);
    expect(await screen.findByText('the extraction service is down')).toBeTruthy();
  });
});
