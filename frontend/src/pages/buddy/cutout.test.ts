// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPersonFinder, edge, paintYou, source, type Mask } from './cutout';

// MediaPipe, faked: a module at a data: address passes each call to whatever the test puts on globalThis.fakeVision.
const BUNDLE = source.bundle;
const g = globalThis as unknown as { fakeVision: unknown };
function fakeLibrary(segment: (video: unknown, t: number) => unknown, gpuFails = false) {
  const made: string[] = [];
  const times: number[] = [];
  const task = {
    segmentForVideo: (video: unknown, t: number) => {
      times.push(t);
      return segment(video, t);
    },
    close: vi.fn(),
  };
  g.fakeVision = {
    FilesetResolver: { forVisionTasks: vi.fn(async (wasm: string) => ({ wasm })) },
    ImageSegmenter: {
      createFromOptions: vi.fn(async (_files: unknown, opts: { baseOptions: { delegate: string } }) => {
        made.push(opts.baseOptions.delegate);
        if (gpuFails && opts.baseOptions.delegate === 'GPU') throw new Error('no WebGL');
        return task;
      }),
    },
  };
  // imported once and cached, so it forwards to whichever fake the current test made
  source.bundle =
    'data:text/javascript,const v = () => globalThis.fakeVision;' +
    'export const FilesetResolver = { forVisionTasks: (w) => v().FilesetResolver.forVisionTasks(w) };' +
    'export const ImageSegmenter = { createFromOptions: (f, o) => v().ImageSegmenter.createFromOptions(f, o) };';
  return { made, times, task };
}
const frame = (ready = 4, width = 4) => ({ readyState: ready, videoWidth: width, videoHeight: 2 }) as HTMLVideoElement;

afterEach(() => {
  source.bundle = BUNDLE;
  vi.restoreAllMocks();
});

describe('cutting you out of the camera', () => {
  it("finds you in each frame, on the graphics card, with rising times, and frees MediaPipe's copy", async () => {
    const close = vi.fn();
    const lib = fakeLibrary(() => ({
      confidenceMasks: [{ width: 2, height: 1, getAsFloat32Array: () => new Float32Array([0.1, 0.9]) }],
      close,
    }));
    const finder = await createPersonFinder();
    expect(lib.made).toEqual(['GPU']);
    expect(finder.find(frame(1), 5)).toBeNull(); // no frame yet
    expect(finder.find(frame(4, 0), 5)).toBeNull();
    const mask = finder.find(frame(), 10)!;
    expect([mask.width, mask.height, Array.from(mask.alpha)]).toEqual([2, 1, [0, 255]]);
    expect(finder.find(frame(), 10)).toBe(mask); // the same mask, refilled: nothing new per frame
    expect(lib.times).toEqual([10, 11]);
    expect(close).toHaveBeenCalledTimes(2);
    finder.close();
    expect(lib.task.close).toHaveBeenCalled();
  });

  it('falls back to the processor when the graphics card cannot run it, and copes with no mask', async () => {
    const lib = fakeLibrary(() => ({ close: vi.fn() }), true);
    const finder = await createPersonFinder();
    expect(lib.made).toEqual(['GPU', 'CPU']);
    expect(finder.find(frame(), 1)).toBeNull();
  });

  it('makes a new mask when the frame size changes, and keeps values the model overshoots in range', async () => {
    let sure = new Float32Array([0.5]);
    fakeLibrary(() => ({
      confidenceMasks: [{ width: sure.length, height: 1, getAsFloat32Array: () => sure }],
      close: vi.fn(),
    }));
    const finder = await createPersonFinder();
    const first = finder.find(frame(), 1)!;
    sure = new Float32Array([-0.2, 1.5]);
    const second = finder.find(frame(), 2)!;
    expect(second).not.toBe(first);
    expect(Array.from(second.alpha)).toEqual([0, 255]);
  });

  it('turns how sure the model is into opacity, with a soft edge', () => {
    expect([0, 0.3, 0.5, 0.7, 1].map(edge)).toEqual([0, 0, 128, 255, 255]);
  });
});

describe('painting you over the background', () => {
  function fakeContext() {
    const calls: string[] = [];
    const ctx = {
      createImageData: vi.fn((w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn((img: ImageData) => calls.push(`mask ${Array.from(img.data).join(',')}`)),
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      clearRect: () => calls.push('clear'),
      drawImage: (what: unknown) => calls.push(`draw ${(what as HTMLElement).tagName ?? 'video'} ${ctx.globalCompositeOperation}`),
      globalCompositeOperation: 'source-over',
      imageSmoothingEnabled: false,
    };
    return { ctx, calls };
  }
  const mask: Mask = { width: 2, height: 1, alpha: new Uint8Array([0, 255]) };

  it('draws you where the mask says, and your room blurred behind you only when asked', () => {
    const { ctx, calls } = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const out = document.createElement('canvas');
    const video = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement;
    paintYou(out, video, mask, false);
    expect([out.width, out.height]).toEqual([640, 480]);
    // The video first, then cut to the mask: Safari ignores the blend mode when it draws a video frame, so drawing
    // the mask first and the video 'source-in' showed the whole room there.
    expect(calls).toEqual([
      'mask 0,0,0,0,0,0,0,255',
      'save',
      'clear',
      'draw video source-over',
      'draw CANVAS destination-in',
      'restore',
    ]);
    calls.length = 0;
    ctx.globalCompositeOperation = 'source-over';
    paintYou(out, video, mask, true);
    // the room shrunk to a sixteenth, then stretched back behind you: a blur that needs no canvas filter
    expect(calls.slice(-3)).toEqual(['draw video destination-in', 'draw CANVAS destination-over', 'restore']);
    expect(ctx.imageSmoothingEnabled).toBe(true);
    expect(ctx.createImageData).toHaveBeenCalledTimes(1); // the mask's pixels are made once, not every frame
    paintYou(out, video, { width: 1, height: 1, alpha: new Uint8Array([255]) }, false);
    expect(ctx.createImageData).toHaveBeenCalledTimes(2); // a new size needs new pixels
  });

  it('draws nothing where the browser has no 2D canvas', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const out = document.createElement('canvas');
    paintYou(out, { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement, mask, false);
    expect(out.width).not.toBe(640);
  });
});
