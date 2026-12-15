// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StageOptions } from '@/lib/canvasStage';

/* The canvas stage is replaced by a hand-driven one: frames are stepped by the test, drawing calls are recorded. */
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
    o.onSize(800, 340);
    return stage;
  },
}));

const { default: BciArmPage } = await import('./BciArmPage');

beforeEach(() => {
  reduce = false;
  vi.clearAllMocks();
});
afterEach(cleanup);

const readout = () => document.querySelector('.bci-readout')!.textContent!;
/** Runs the simulation for `seconds` of clock time, a frame at a time, as the stage would. */
function frames(seconds: number) {
  act(() => {
    for (let t = 0; t < seconds; t += 0.05) {
      options!.before?.();
      options!.step(t, 0.05, t * 1000);
    }
  });
}

describe('the brain-controlled arm page', () => {
  it('cannot steer until calibrated, then calibrates and decodes the fetch-the-cup task', () => {
    render(<BciArmPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/simulated/);
    expect(readout()).toMatch(/Press Calibrate/);
    frames(1);
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate' }));
    frames(2);
    expect(readout()).toMatch(/Calibrating: \d+% of a 40-second session/);
    expect((screen.getByRole('button', { name: 'Recalibrate' }) as HTMLButtonElement).disabled).toBe(true);
    frames(9);
    frames(30);
    expect(readout()).toMatch(/Decoding accuracy \d+%/);
    expect(readout()).toMatch(/sips taken [1-9]/);
    expect((ctx.fillRect as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(100); // spikes drawn
  });

  it('switches decoder, drifts, and starts again with a different number of neurons', () => {
    render(<BciArmPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate' }));
    frames(11);
    fireEvent.change(screen.getByLabelText('Decoder'), { target: { value: 'linear' } });
    frames(3);
    expect(readout()).toMatch(/Decoding accuracy/);
    fireEvent.click(screen.getByRole('button', { name: 'A month later: signals drift' }));
    frames(2);
    expect(readout()).toMatch(/the signals have drifted since calibration/);
    fireEvent.change(screen.getByLabelText('Neurons'), { target: { value: '32' } });
    frames(1);
    expect(readout()).toMatch(/Press Calibrate/);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(options!.paused()).toBe(true);
  });

  it('steers with the pointer, and holds still with no pointer rather than fetch the cup by itself', () => {
    render(<BciArmPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate' }));
    frames(11);
    fireEvent.change(screen.getByLabelText('Steer'), { target: { value: 'mouse' } });
    const canvas = document.querySelector('canvas')!;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 340 }) as DOMRect;
    const sips = () => Number(readout().match(/sips taken (\d+)/)![1]);
    const before = sips();
    frames(20); // no pointer yet: found in review, the arm went on fetching the cup by itself
    expect(sips()).toBe(before);
    fireEvent.pointerMove(canvas, { clientX: 700, clientY: 200 });
    fireEvent.pointerDown(canvas, { clientX: 700, clientY: 200, pointerId: 1 });
    frames(2);
    fireEvent.pointerUp(canvas);
    fireEvent.pointerMove(canvas, { clientX: 10, clientY: 10 }); // over the spikes, not the arm: no aim
    fireEvent.pointerLeave(canvas); // and leaving lets go of the grip
    frames(1);
    expect(readout()).toMatch(/Decoding accuracy/);
    const filled = (ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(filled).toContain('Point over this side to aim; press and hold to grip');
    expect(filled).toContain('Decoding: steering by the pointer'); // the automatic task's steps do not apply
  });

  it('starts clean with new neurons: no drift note, and the readout follows at once even when paused', () => {
    render(<BciArmPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate' }));
    frames(11);
    fireEvent.click(screen.getByRole('button', { name: 'A month later: signals drift' }));
    frames(1);
    expect(readout()).toMatch(/drifted since calibration/);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.change(screen.getByLabelText('Neurons'), { target: { value: '192' } });
    expect(readout()).toMatch(/Press Calibrate/); // no frame ran: the mode change was reported at once
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate' }));
    frames(11);
    expect(readout()).not.toMatch(/drifted/);
  });

  it('clears the drift note when recalibrated', () => {
    render(<BciArmPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate' }));
    frames(11);
    fireEvent.click(screen.getByRole('button', { name: 'A month later: signals drift' }));
    frames(1);
    fireEvent.click(screen.getByRole('button', { name: 'Recalibrate' }));
    frames(11);
    expect(readout()).toMatch(/Decoding accuracy/);
    expect(readout()).not.toMatch(/drifted/);
  });

  it('with reduced motion, applies a control at once and moves on only when asked', () => {
    reduce = true;
    render(<BciArmPage />);
    expect(stage.start).not.toHaveBeenCalled();
    act(() => options!.still(0));
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate' })); // found in review: nothing happened here
    expect(readout()).toMatch(/Decoding accuracy|sips taken/);
    fireEvent.click(screen.getByRole('button', { name: 'Run three seconds' }));
    expect(readout()).toMatch(/Decoding accuracy \d+%/);
  });

  it('lays out one above the other on a narrow screen', () => {
    render(<BciArmPage />);
    act(() => options!.onSize(400, 340));
    act(() => options!.still(0));
    expect((ctx.clearRect as ReturnType<typeof vi.fn>).mock.calls.at(-1)).toEqual([0, 0, 400, 340]);
    // The world is drawn at one scale both ways: the cup sits where a square world puts it, not a stretched one.
    const cup = (ctx.fillRect as ReturnType<typeof vi.fn>).mock.calls.find((c) => c[2] === 14 && c[3] === 16)!;
    const side = Math.min(400, 340 - (Math.round(340 * 0.3) + 8));
    expect(cup[0] + 7).toBeCloseTo((400 - side) / 2 + 0.8 * side, 0);
  });

  it('lets a finger steer: the canvas does not scroll the page under it', () => {
    const css = readFileSync('src/pages/bci-arm/bci-arm.css', 'utf8');
    expect(css).toMatch(/\.bci-canvas canvas \{[^}]*touch-action: none/);
  });
});
