// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StageOptions } from '@/lib/canvasStage';

/* The canvas stage is replaced by a hand-driven one, so frames can be stepped and the drawing calls counted. */
let options: StageOptions | null = null;
let reduce = false;
const ctx = new Proxy({} as Record<string, unknown>, {
  get: (target, name) => (name in target ? target[name as string] : (target[name as string] = vi.fn())),
  set: (target, name, value) => ((target[name as string] = value), true),
});
const stage = {
  ctx,
  get reduce() {
    return reduce;
  },
  css: () => '',
  restartClock: vi.fn(),
  setClock: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
};
vi.mock('@/lib/canvasStage', () => ({
  createStage: (o: StageOptions) => {
    options = o;
    o.onSize(600, 300);
    return stage;
  },
}));

const { IndexAnimation, scene } = await import('./IndexAnimation');

beforeEach(() => {
  reduce = false;
  vi.clearAllMocks();
});
afterEach(cleanup);

const caption = () => document.querySelector('.vd-anim-caption')!.textContent!;

describe('the index animation', () => {
  it('steps through the HNSW search a step at a time, with each step in words', () => {
    render(<IndexAnimation />);
    expect(stage.start).toHaveBeenCalled();
    act(() => options!.step(0, 0, 0));
    expect(caption()).toMatch(/^Step 1 of \d+\. Layer 2: Start at the entry point/);
    act(() => options!.step(1.3, 0, 0));
    expect(caption()).toMatch(/^Step 2 of/);
    const steps = scene('hnsw', 3, 1).steps;
    act(() => options!.step((steps.length - 1) * 1.2 + 0.1, 0, 0));
    expect(caption()).toMatch(/Found the nearest point after comparing \d+ of 40 points/);
    expect((ctx.arc as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(40);
  });

  it('switches to IVFFlat and filters, and restarts for a new question, more probes or a pause', () => {
    render(<IndexAnimation />);
    fireEvent.click(screen.getByRole('button', { name: 'IVFFlat: read the nearest lists' }));
    act(() => options!.step(0, 0, 0));
    expect(caption()).toMatch(/grouped the points into 5 lists/);
    fireEvent.change(screen.getByLabelText('Probes'), { target: { value: '5' } });
    act(() => options!.step(3 * 1.2 + 0.1, 0, 0));
    expect(caption()).toMatch(/Found the true nearest/);
    expect(stage.restartClock).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Filters: rank first or filter first' }));
    act(() => options!.step(0, 0, 0));
    expect(caption()).toMatch(/Find the 3 nearest UK points/);
    fireEvent.click(screen.getByRole('button', { name: 'New question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(options!.paused()).toBe(true);
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('shows the finished search, not motion, for reduced motion, and redraws when the scene changes', () => {
    reduce = true;
    render(<IndexAnimation />);
    expect(stage.start).not.toHaveBeenCalled();
    act(() => options!.still(0));
    expect(caption()).toMatch(/Found the nearest point/);
    // Found in review: with nothing running, a new scene kept the old picture and a "Step 11 of 4" caption.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'IVFFlat: read the nearest lists' }));
    });
    expect(caption()).toMatch(/^Step 4 of 4\. /);
    expect(stage.restartClock).not.toHaveBeenCalled();
  });

  it('never shows a step past the end of a shorter scene', () => {
    render(<IndexAnimation />);
    fireEvent.click(screen.getByRole('button', { name: 'Filters: rank first or filter first' }));
    act(() => options!.step(9 * 1.2 + 0.1, 0, 0));
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.click(screen.getByRole('button', { name: 'IVFFlat: read the nearest lists' }));
    const [, n, of] = caption().match(/^Step (\d+) of (\d+)\. ./)!;
    expect(Number(n)).toBeLessThanOrEqual(Number(of));
  });

  it('tells a missed nearest point from a found one, and every filter step in words', () => {
    const missed = Array.from({ length: 40 }, (_, s) => scene('ivf', s, 1).steps.at(-1)!).find((c) =>
      /not the true/.test(c),
    );
    expect(missed).toMatch(/More probes find it/);
    const filter = scene('filter', 3, 1).steps;
    expect(filter.some((s) => /keep it/.test(s))).toBe(true);
    expect(filter.at(-1)).toMatch(/Same 3 answers either way/);
    const draw = (mode: 'hnsw' | 'ivf' | 'filter', step: number) =>
      scene(mode, 5, 1).draw(ctx as unknown as CanvasRenderingContext2D, step, { x: (v) => v, y: (v) => v, c: {} });
    for (const mode of ['hnsw', 'ivf', 'filter'] as const) for (let i = 0; i < 12; i++) draw(mode, i);
    const missedSeed = Array.from({ length: 40 }, (_, s) => s).find((s) =>
      /not the true/.test(scene('ivf', s, 1).steps[3]),
    )!;
    const stroke = ctx.stroke as ReturnType<typeof vi.fn>;
    const before = stroke.mock.calls.length;
    scene('ivf', missedSeed, 1).draw(ctx as unknown as CanvasRenderingContext2D, 3, {
      x: (v) => v,
      y: (v) => v,
      c: {},
    });
    expect(stroke.mock.calls.length).toBeGreaterThan(before); // the true nearest is ringed
  });

  it('redraws only when the step changes, not on every frame', () => {
    render(<IndexAnimation />);
    const clear = ctx.clearRect as ReturnType<typeof vi.fn>;
    act(() => options!.step(0.1, 0, 0));
    const once = clear.mock.calls.length;
    act(() => options!.step(0.5, 0, 0)); // the same step
    act(() => options!.step(0.9, 0, 0));
    expect(clear.mock.calls.length).toBe(once);
    act(() => options!.step(1.3, 0, 0)); // the next step
    expect(clear.mock.calls.length).toBe(once + 1);
    act(() => options!.onSize(500, 260)); // a resize draws again at once on the next frame
    act(() => options!.step(1.4, 0, 0));
    expect(clear.mock.calls.length).toBe(once + 2);
  });
});
