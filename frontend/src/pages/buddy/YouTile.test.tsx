// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YouTile } from './YouTile';
import { createPersonFinder, paintYou, type PersonFinder } from './cutout';

vi.mock('./cutout', () => ({ createPersonFinder: vi.fn(), paintYou: vi.fn() }));

const MASK = { width: 1, height: 1, alpha: new Uint8Array([255]) };
let frames: FrameRequestCallback[] = [];
const nextFrame = () => act(async () => frames.shift()?.(16));
let finder: PersonFinder & { find: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const stream = Object.assign(new MediaStream(), { getTracks: () => [{ stop: vi.fn() }] });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(async () => stream) },
    configurable: true,
  });
  finder = { find: vi.fn(() => MASK), close: vi.fn() };
  vi.mocked(createPersonFinder).mockReset().mockResolvedValue(finder);
  vi.mocked(paintYou).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DARK = { choice: 'dark', css: 'radial-gradient(#3a3f4b, #16181d)' };
const tile = () => screen.getByLabelText('You');

describe('your tile with a background', () => {
  it('shows your camera as it is when you keep your room, without loading the cut-out', async () => {
    await act(async () => render(<YouTile camera listening={false} backdrop={{ choice: 'none', css: '' }} />));
    expect(screen.getByLabelText('Your camera').className).toBe('');
    expect(screen.queryByLabelText('Your camera, with your background')).toBeNull();
    expect(createPersonFinder).not.toHaveBeenCalled();
  });

  it('shows the plain camera while loading, then you over the scene; changing scene keeps the model', async () => {
    const { rerender } = await act(async () => render(<YouTile camera listening={false} backdrop={DARK} />));
    expect(screen.getByText('Loading your background…')).toBeTruthy();
    finder.find.mockReturnValueOnce(null); // no frame from the camera yet
    await nextFrame();
    expect(paintYou).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Your camera, with your background').className).toBe('bd-source');
    await nextFrame();
    expect(paintYou).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), expect.anything(), MASK, false);
    expect(screen.getByLabelText('Your camera').className).toBe('bd-source'); // still playing, out of sight
    expect(screen.queryByText('Loading your background…')).toBeNull();
    expect(tile().style.background).toContain('#16181d');
    await act(async () => rerender(<YouTile camera listening backdrop={{ choice: 'blur', css: '' }} />));
    await nextFrame();
    expect(paintYou).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), expect.anything(), MASK, true);
    expect(tile().style.background).toBe(''); // your own room, blurred, is drawn in the picture itself
    expect(createPersonFinder).toHaveBeenCalledTimes(1);
    await act(async () => rerender(<YouTile camera={false} listening={false} backdrop={DARK} />));
    expect(finder.close).toHaveBeenCalled();
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(screen.queryByLabelText('Your camera')).toBeNull();
  });

  it('says when the cut-out cannot start, and shows your camera as it is', async () => {
    vi.mocked(createPersonFinder).mockRejectedValue(new Error('offline'));
    await act(async () => render(<YouTile camera listening={false} backdrop={DARK} />));
    expect(
      await screen.findByText('Your background could not start (offline), so your camera is shown as it is.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Your camera').className).toBe('');
    expect(tile().style.background).toBe('');
  });

  it('draws once per camera frame where the browser can say when one arrives', async () => {
    const videoFrames: VideoFrameRequestCallback[] = [];
    const cancel = vi.fn();
    Object.assign(HTMLVideoElement.prototype, {
      requestVideoFrameCallback: (f: VideoFrameRequestCallback) => videoFrames.push(f),
      cancelVideoFrameCallback: cancel,
    });
    try {
      const { rerender } = await act(async () => render(<YouTile camera listening={false} backdrop={DARK} />));
      expect(frames).toHaveLength(0); // not on every screen refresh
      await act(async () => videoFrames.shift()?.(16, {} as VideoFrameCallbackMetadata));
      expect(paintYou).toHaveBeenCalledTimes(1);
      expect(videoFrames).toHaveLength(1); // the next frame is asked for
      await act(async () => rerender(<YouTile camera={false} listening={false} backdrop={DARK} />));
      expect(cancel).toHaveBeenCalled(); // the frame asked for is no longer wanted
    } finally {
      const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
      delete proto.requestVideoFrameCallback;
      delete proto.cancelVideoFrameCallback;
    }
  });

  it('closes a model that arrives after the camera was turned off', async () => {
    let arrive: (f: PersonFinder) => void = () => undefined;
    vi.mocked(createPersonFinder).mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    const { rerender } = await act(async () => render(<YouTile camera listening={false} backdrop={DARK} />));
    await act(async () => rerender(<YouTile camera={false} listening={false} backdrop={DARK} />));
    await act(async () => arrive(finder));
    expect(finder.close).toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it('keeps quiet about a model that fails after the camera was turned off', async () => {
    let fail: (e: Error) => void = () => undefined;
    vi.mocked(createPersonFinder).mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    const { rerender } = await act(async () => render(<YouTile camera listening={false} backdrop={DARK} />));
    await act(async () => rerender(<YouTile camera={false} listening={false} backdrop={DARK} />));
    await act(async () => fail(new Error('offline')));
    expect(screen.queryByText(/could not start/)).toBeNull();
  });
});
