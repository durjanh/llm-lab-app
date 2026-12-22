// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEscape } from './useEscape';

function Probe({ onEscape, active }: { onEscape: () => void; active?: boolean }) {
  useEscape(onEscape, active);
  return null;
}

afterEach(cleanup);

describe('useEscape', () => {
  it('calls the latest handler on Escape, and nothing on other keys', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Probe onEscape={first} />);
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(first).not.toHaveBeenCalled();
    rerender(<Probe onEscape={second} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('listens only while active, and stops when unmounted', () => {
    const onEscape = vi.fn();
    const { rerender, unmount } = render(<Probe onEscape={onEscape} active={false} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onEscape).not.toHaveBeenCalled();
    rerender(<Probe onEscape={onEscape} active />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
    unmount();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });
});
