// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./catalog', async (original) => ({
  ...(await original<typeof import('./catalog')>()),
  loadFile: vi.fn(async () => Promise.reject(new Error('the chunk did not load'))),
}));

afterEach(cleanup);

describe('a script that cannot be loaded', () => {
  it('says so and points to GitHub, instead of loading for ever', async () => {
    const { CodePanel } = await import('./parts');
    const { frameworkById } = await import('./catalog');
    render(<CodePanel fw={frameworkById('langgraph')!} task="00_hello" />);
    expect(await screen.findByText(/This file could not be loaded/)).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull(); // nothing to copy
    expect(screen.getByRole('link', { name: 'On GitHub' })).toBeTruthy();
  });
});
