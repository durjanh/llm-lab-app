// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob } from './download';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('downloadBlob', () => {
  it('clicks a link in the page with the name, removes it, and lets the URL go a moment later', () => {
    vi.useFakeTimers();
    URL.createObjectURL = vi.fn(() => 'blob:file');
    URL.revokeObjectURL = vi.fn();
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
      expect(this.isConnected).toBe(true); // some browsers ignore a click on a link outside the page
    });
    downloadBlob(new Blob(['a,b']), 'people.csv');
    expect(clicked[0].download).toBe('people.csv');
    expect(clicked[0].href).toBe('blob:file');
    expect(clicked[0].isConnected).toBe(false);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled(); // revoking at once can cancel the download
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file');
  });
});
