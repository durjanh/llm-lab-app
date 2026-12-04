// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKDROPS, BLUR, MAX_PICTURE_BYTES, NONE, PICTURE, choicesFor, useBackdrops } from './backdrops';

const png = (bytes = 'abc') => new File([bytes], 'room.png', { type: 'image/png' });

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the scenes behind Buddy and behind you', () => {
  it('starts with your own room and the studio, and remembers what you choose for each', () => {
    const { result, unmount } = renderHook(() => useBackdrops());
    expect(result.current.you).toEqual({ choice: NONE, css: '' });
    expect(result.current.buddy).toEqual({ choice: 'studio', css: BACKDROPS[0].css });
    act(() => result.current.choose('buddy', 'dark'));
    act(() => result.current.choose('you', BLUR));
    expect(result.current.buddy.css).toContain('#16181d');
    expect(result.current.you).toEqual({ choice: BLUR, css: '' });
    unmount();
    const again = renderHook(() => useBackdrops()).result.current;
    expect([again.buddy.choice, again.you.choice]).toEqual(['dark', BLUR]);
  });

  it('offers your room only behind you, since Buddy has no room', () => {
    expect(choicesFor('you').map((b) => b.id)).toEqual([NONE, BLUR, ...BACKDROPS.map((b) => b.id)]);
    expect(choicesFor('buddy')).toBe(BACKDROPS);
  });

  it('ignores a remembered scene that does not exist for that tile, or a picture that was not kept', () => {
    localStorage.setItem('buddy.backdrop', BLUR);
    localStorage.setItem('buddy.you.backdrop', PICTURE);
    const { result } = renderHook(() => useBackdrops());
    expect(result.current.buddy.choice).toBe('studio');
    expect(result.current.you.choice).toBe(NONE);
    expect(result.current.hasPicture).toBe(false);
  });

  it('puts your picture behind you, keeps it in this browser, and offers it to Buddy too', async () => {
    const { result, unmount } = renderHook(() => useBackdrops());
    await act(() => result.current.loadPicture(png(), 'you'));
    expect(result.current.you.choice).toBe(PICTURE);
    expect(result.current.you.css).toMatch(/^center \/ cover no-repeat url\("data:image\/png;base64,/);
    expect(result.current.buddy.choice).toBe('studio');
    expect(result.current.note).toBe('');
    act(() => result.current.choose('buddy', PICTURE));
    expect(result.current.buddy.css).toBe(result.current.you.css);
    unmount();
    const again = renderHook(() => useBackdrops()).result.current;
    expect([again.you.choice, again.buddy.choice, again.hasPicture]).toEqual([PICTURE, PICTURE, true]);
  });

  it('refuses a file that is not a picture, one too big, and one that cannot be read', async () => {
    const { result } = renderHook(() => useBackdrops());
    await act(() => result.current.loadPicture(new File(['x'], 'notes.txt', { type: 'text/plain' }), 'you'));
    expect(result.current.note).toMatch(/not a picture/);
    const big = png();
    Object.defineProperty(big, 'size', { value: MAX_PICTURE_BYTES + 1 });
    await act(() => result.current.loadPicture(big, 'you'));
    expect(result.current.note).toMatch(/over 8 MB/);
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
    });
    await act(() => result.current.loadPicture(png(), 'you'));
    expect(result.current.note).toMatch(/could not be read/);
    expect(result.current.you.choice).toBe(NONE);
    act(() => result.current.choose('you', 'blue'));
    expect(result.current.note).toBe(''); // a new choice clears the old message
  });

  it('uses a picture the browser cannot keep for this visit only, and forgets the older one', async () => {
    localStorage.setItem('buddy.backdrop.picture', 'data:image/png;base64,b2xk');
    const { result, unmount } = renderHook(() => useBackdrops());
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await act(() => result.current.loadPicture(png('new'), 'you'));
    expect(result.current.you.choice).toBe(PICTURE);
    expect(result.current.you.css).not.toContain('b2xk');
    expect(result.current.note).toMatch(/lasts until you leave the page/);
    unmount();
    vi.restoreAllMocks();
    const again = renderHook(() => useBackdrops()).result.current;
    expect(again.hasPicture).toBe(false);
    expect(again.you.choice).toBe(NONE);
  });

  it('works in private mode, where nothing can be read, kept or removed', async () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(localStorage, 'getItem').mockImplementation(refuse);
    vi.spyOn(localStorage, 'setItem').mockImplementation(refuse);
    vi.spyOn(localStorage, 'removeItem').mockImplementation(refuse);
    const { result } = renderHook(() => useBackdrops());
    expect(result.current.buddy.choice).toBe('studio');
    act(() => result.current.choose('buddy', 'sage'));
    expect(result.current.buddy.choice).toBe('sage');
    await act(() => result.current.loadPicture(png(), 'you'));
    expect(result.current.you.choice).toBe(PICTURE);
  });
});
