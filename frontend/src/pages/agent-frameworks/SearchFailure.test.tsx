// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';

vi.mock('./catalog', async (original) => ({
  ...(await original<typeof import('./catalog')>()),
  search: vi.fn(async () => Promise.reject(new Error('the code chunk did not load'))),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the agent frameworks search', () => {
  it('shows no results, not an error, when the code cannot be loaded', async () => {
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    const { default: AgentFrameworksPage } = await import('./AgentFrameworksPage');
    render(
      <MemoryRouter>
        <AgentFrameworksPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Search every example/), { target: { value: 'handoff' } });
    expect(await screen.findByText('No example matches every word.', {}, { timeout: 3000 })).toBeTruthy();
  });
});
