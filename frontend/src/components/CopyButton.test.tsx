// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CopyButton } from './CopyButton';

afterEach(() => {
  cleanup();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('CopyButton', () => {
  it('reads text given as a function when clicked, says so, and puts its label back after two seconds', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    let shown = 'first';
    render(<CopyButton text={() => shown} />);
    shown = 'second';
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(writeText).toHaveBeenCalledWith('second');
      expect(screen.getByRole('button', { name: 'Copied' }).className).toBe('btn small');
      await act(() => vi.advanceTimersByTimeAsync(2100));
      expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the person to select and copy where the clipboard is refused', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
      configurable: true,
    });
    render(<CopyButton text="x" label="Copy code" className="as-ghost" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await screen.findByRole('button', { name: 'Select and copy' })).toBeTruthy();
  });
});
