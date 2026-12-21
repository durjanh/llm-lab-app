import { vi } from 'vitest';

/* A canvas for tests: 800 by 600, keeping what was written, filled and drawn, so the real drawing code runs where
   there is no screen. Also a ResizeObserver the test can set off. */
export function fakeCanvas() {
  const texts: string[] = [];
  const fills: string[] = [];
  const count = { line: 0, curve: 0 };
  let pixels: Uint8ClampedArray = new Uint8ClampedArray();
  const context = () => {
    const known: Record<string, unknown> = {
      fillStyle: '',
      measureText: (t: string) => ({ width: t.length * 6 }),
      fillText: (t: string) => void texts.push(t),
      lineTo: () => void count.line++,
      quadraticCurveTo: () => void count.curve++,
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (image: { data: Uint8ClampedArray }) => void (pixels = image.data),
    };
    return new Proxy(known, {
      get: (t, k: string) => t[k] ?? (() => undefined),
      set: (t, k: string, v) => {
        t[k] = v;
        if (k === 'fillStyle') fills.push(v);
        return true;
      },
    });
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context() as never);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const watchers = new Set<() => void>();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly run: () => void) {}
      observe() {
        watchers.add(this.run);
      }
      disconnect() {
        watchers.delete(this.run);
      }
    },
  );
  return {
    texts,
    fills,
    lines: () => count.line,
    curves: () => count.curve,
    pixels: () => pixels,
    resize: () => watchers.forEach((w) => w()),
    watching: () => watchers.size,
  };
}
