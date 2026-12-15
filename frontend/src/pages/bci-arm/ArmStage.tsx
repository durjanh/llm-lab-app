import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { createStage } from '@/lib/canvasStage';
import {
  BIN,
  CUP,
  GRIP_CLOSE,
  MOUTH,
  REACH,
  accuracy,
  advance,
  calibrate,
  drift,
  fire,
  ik,
  kalmanDecoder,
  linearDecoder,
  makeNeurons,
  move,
  plan,
  random,
  startWorld,
  towards,
  type Decoder,
  type Intent,
  type Neuron,
  type Phase,
  type Session,
  type Vec,
  type World,
} from './bcisim';

/* The simulated brain-controlled arm, drawn live: the spikes of the simulated neurons scroll on the left, and on the
   right the arm the decoder drives reaches for a cup and brings it to the person's mouth. Calibration replays a
   session of known reaches while the decoder learns; then the decoder steers on its own, from spikes alone. */

export type DecoderKind = 'linear' | 'kalman';
export type Steer = 'auto' | 'mouse';
type Mode = 'idle' | 'calibrating' | 'control';

const SHOWN = 48; // neurons drawn in the raster
const HISTORY = 90; // bins of spikes on screen
const CALIBRATE_SPEED = 4; // calibration replays this many times faster than real time
const WINDOW = 200; // bins of meant and decoded movement that the accuracy is measured over
const TRAIL = 60; // bins of the hand's path drawn behind it
const REPORT_EVERY = 5; // bins between readouts to the page
const GHOST_HOME: Vec = { x: 0.5, y: 0.6 }; // where the arm starts each calibration's reaches
const PHASES: Record<Phase, string> = {
  'to-cup': 'reaching for the cup',
  grip: 'closing the grip',
  'to-mouth': 'bringing the cup to the mouth',
  sip: 'sipping',
  back: 'putting the cup back',
};

/** What the page shows: `drifted` is whether the signals have drifted since the decoder was last fitted. */
export type Readout = { mode: Mode; accuracy: number | null; sips: number; progress: number; drifted: boolean };

/** What the page's buttons do to the simulation, at once rather than through props. */
export type ArmControls = { calibrate(): void; drift(): void };

/** Adds `item` to the end of `list`, dropping the oldest past `max`. */
function keep<T>(list: T[], item: T, max: number) {
  list.push(item);
  if (list.length > max) list.shift();
}

/** The decoder of a kind, fitted on a calibration session. */
export const fitDecoder = (kind: DecoderKind, session: Session): Decoder =>
  kind === 'kalman' ? kalmanDecoder(session) : linearDecoder(session);

export function ArmStage({
  ref,
  neurons: count,
  kind,
  steer,
  paused,
  onReadout,
}: {
  ref?: Ref<ArmControls>;
  neurons: number;
  kind: DecoderKind;
  steer: Steer;
  paused: boolean;
  onReadout: (r: Readout) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const props = useRef({ count, kind, steer, paused, onReadout });
  props.current = { count, kind, steer, paused, onReadout };
  const [reduce, setReduce] = useState(false);
  const sim = useRef({ apply: () => {}, run: (_seconds: number) => {}, calibrate: () => {}, drift: () => {} });
  useImperativeHandle(ref, () => ({ calibrate: () => sim.current.calibrate(), drift: () => sim.current.drift() }), []);
  useEffect(() => sim.current.apply(), [count, kind, steer]);

  useEffect(() => {
    let W = 0;
    let H = 0;
    // The simulation, kept out of React: it changes every 50 ms.
    let neurons: Neuron[] = makeNeurons(props.current.count, 1);
    let session: Session | null = null;
    let decoder: Decoder | null = null;
    let mode: Mode = 'idle';
    let replay = 0; // the calibration bin being replayed
    let ghost = GHOST_HOME;
    let drifted = false; // since the decoder was last fitted
    let calibrations = 0;
    let months = 0;
    let world: World = startWorld();
    let rng = random(9);
    let carry = 0;
    let last = { ...props.current };
    let mouse: Vec | null = null;
    let gripHeld = false;
    let meant: Intent[] = [];
    let got: Intent[] = [];
    let raster: number[][] = [];
    let trail: Vec[] = [];
    let reported = 0;

    const stage = createStage({
      canvas: canvas.current!,
      box: wrap.current!,
      minWidth: 300,
      heightFor: (w) => Math.round(Math.max(300, Math.min(420, w * 0.42))),
      onSize: (w, h) => {
        W = w;
        H = h;
      },
      paused: () => props.current.paused,
      before: sync,
      step: (_t, dt) => {
        simulate(dt);
        draw();
      },
      still: () => draw(),
    });
    setReduce(stage.reduce);

    /** The task from the start: the cup in its place, no path, nothing measured yet. */
    function restartTask() {
      world = startWorld();
      meant = [];
      got = [];
      trail = [];
    }

    /** Starts again when the person changes what is simulated. */
    function sync() {
      const p = props.current;
      if (p.count !== last.count) {
        // New neurons: nothing of the old ones (spikes, path, task, sips, drift) carries over.
        neurons = makeNeurons(p.count, 1);
        session = null;
        decoder = null;
        mode = 'idle';
        restartTask();
        raster = [];
        ghost = GHOST_HOME;
        carry = 0;
        drifted = false;
      }
      if (p.kind !== last.kind && session && mode === 'control') {
        decoder = fitDecoder(p.kind, session);
        meant = [];
        got = [];
      }
      last = { ...p };
    }

    /** Shows a change at once, running or not: with reduced motion nothing runs by itself, so a calibration is
        completed straight away rather than replayed. */
    function refresh() {
      if (stage.reduce) while (mode === 'calibrating') tick();
      draw();
      report();
    }

    function simulate(dt: number) {
      carry += dt * (mode === 'calibrating' ? CALIBRATE_SPEED : 1);
      while (carry >= BIN) {
        carry -= BIN;
        tick();
      }
    }

    /** One 50 ms bin. */
    function tick() {
      if (mode === 'calibrating' && session) {
        const intent = session.intents[replay];
        const counts = session.counts[replay];
        ghost = ik({ x: ghost.x + intent.vx * BIN, y: ghost.y + intent.vy * BIN }).hand;
        world = { ...world, hand: ghost };
        remember(counts, intent, intent);
        replay++;
        if (replay >= session.intents.length) {
          decoder = fitDecoder(props.current.kind, session);
          mode = 'control';
          restartTask();
          report();
        }
        return;
      }
      const grip = gripHeld ? 1 : 0;
      // With the mouse, the person means only what the pointer says: no pointer over the arm, no movement.
      const intent =
        props.current.steer === 'mouse'
          ? mouse
            ? towards(world.hand, mouse, grip)
            : { vx: 0, vy: 0, grasp: grip }
          : mode === 'control'
            ? plan(world)
            : { vx: 0, vy: 0, grasp: 0 };
      const counts = fire(neurons, intent, rng);
      if (mode !== 'control' || !decoder) {
        remember(counts, intent, { vx: 0, vy: 0, grasp: 0 });
        return;
      }
      const decoded = decoder.step(counts);
      // With the mouse the person sets their own task, so only the arm moves; the automatic task does not run.
      world = props.current.steer === 'mouse' ? move(world, decoded) : advance(world, decoded);
      remember(counts, intent, decoded);
    }

    function remember(counts: number[], intent: Intent, decoded: Intent) {
      keep(raster, counts.slice(0, SHOWN), HISTORY);
      keep(meant, intent, WINDOW);
      keep(got, decoded, WINDOW);
      keep(trail, world.hand, TRAIL);
      reported++;
      if (reported % REPORT_EVERY === 0) report();
    }

    function report() {
      props.current.onReadout({
        mode,
        accuracy: mode === 'control' && meant.length > 20 ? accuracy(meant, got) : null,
        sips: world.sips,
        progress: session && mode === 'calibrating' ? replay / session.intents.length : mode === 'control' ? 1 : 0,
        drifted,
      });
    }

    /** Where each part goes: the raster beside (or above, when narrow) the world, which is drawn square. */
    function layout() {
      const narrow = W < 560;
      const rw = narrow ? W : Math.round(W * 0.34);
      const rh = narrow ? Math.round(H * 0.3) : H;
      const wx = narrow ? 0 : rw + 12;
      const wy = narrow ? rh + 8 : 0;
      const w = W - wx;
      const h = H - wy;
      const s = Math.min(w, h);
      return { rw, rh, wx, wy, w, h, s, ox: wx + (w - s) / 2, oy: wy + (h - s) / 2 };
    }

    function draw() {
      const ctx = stage.ctx;
      const c = {
        ink: stage.css('--ink') || '#1f2937',
        muted: stage.css('--muted') || '#6b7280',
        line: stage.css('--line') || '#e5e7eb',
        brand: stage.css('--brand') || '#5b4fd6',
        good: stage.css('--good') || '#16a34a',
        bad: stage.css('--bad') || '#dc2626',
        surface: stage.css('--surface2') || '#f9fafb',
      };
      ctx.clearRect(0, 0, W, H);
      const L = layout();
      drawRaster(ctx, c, 0, 0, L.rw, L.rh);
      drawWorld(ctx, c, L);
    }

    function drawRaster(
      ctx: CanvasRenderingContext2D,
      c: Record<string, string>,
      x: number,
      y: number,
      w: number,
      h: number,
    ) {
      ctx.fillStyle = c.surface;
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = c.muted;
      ctx.font = '11px sans-serif';
      ctx.fillText(
        `spikes: ${Math.min(SHOWN, neurons.length)} of ${neurons.length} neurons, newest on the right`,
        x + 6,
        y + 13,
      );
      const top = y + 20;
      const rows = Math.min(SHOWN, neurons.length);
      const rowH = (h - 26) / rows;
      const colW = w / HISTORY;
      raster.forEach((counts, t) => {
        counts.forEach((k, j) => {
          if (!k) return;
          ctx.fillStyle = neurons[j]?.alive === false ? c.muted : c.ink;
          ctx.globalAlpha = Math.min(1, 0.35 + k * 0.3);
          ctx.fillRect(
            x + (HISTORY - raster.length + t) * colW,
            top + j * rowH,
            Math.max(1, colW * 0.7),
            Math.max(1, rowH * 0.7),
          );
        });
      });
      ctx.globalAlpha = 1;
    }

    function drawWorld(ctx: CanvasRenderingContext2D, c: Record<string, string>, L: ReturnType<typeof layout>) {
      const { s, ox, oy } = L;
      const x = L.wx;
      const y = L.wy;
      const map = (p: Vec): [number, number] => [ox + p.x * s, oy + p.y * s];
      // The table, the person's head and the cup.
      ctx.fillStyle = c.surface;
      const [tx, ty] = map({ x: 0.5, y: 0.7 });
      ctx.fillRect(tx, ty, ox + s - tx, oy + s - ty);
      const [mx, my] = map(MOUTH);
      ctx.beginPath();
      ctx.arc(mx - 22, my - 6, 26, 0, Math.PI * 2);
      ctx.strokeStyle = c.muted;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = c.muted;
      ctx.font = '11px sans-serif';
      ctx.fillText('mouth', mx - 18, my + 32);
      const [cx, cy] = map(world.cup);
      ctx.fillStyle = c.bad;
      ctx.fillRect(cx - 7, cy - 12, 14, 16);
      if (!world.holding) {
        const [hx, hy] = map(CUP);
        ctx.strokeStyle = c.line;
        ctx.strokeRect(hx - 9, hy - 14, 18, 20);
      }
      // The trail of the hand, then the arm itself.
      ctx.strokeStyle = c.brand;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 2;
      ctx.beginPath();
      trail.forEach((p, i) => {
        const [px, py] = map(p);
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
      const arm = ik(world.hand);
      const [bx, by] = map(REACH.base);
      const [ex, ey] = map(arm.elbowAt);
      const [hx, hy] = map(arm.hand);
      ctx.strokeStyle = c.ink;
      ctx.lineCap = 'round';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(ex, ey);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.lineWidth = 3;
      const lastMeant = meant.at(-1);
      const lastGot = got.at(-1);
      const open = world.holding || (lastGot && lastGot.grasp > GRIP_CLOSE) ? 3 : 8; // closed: holding, or closing
      ctx.beginPath();
      ctx.moveTo(hx - open, hy - 10);
      ctx.lineTo(hx - open, hy + 2);
      ctx.moveTo(hx + open, hy - 10);
      ctx.lineTo(hx + open, hy + 2);
      ctx.stroke();
      // What was meant (dashed) against what was decoded (solid).
      if (lastMeant && lastGot && mode !== 'idle') {
        arrow(ctx, hx, hy, lastMeant, s, c.good, true);
        if (mode === 'control') arrow(ctx, hx, hy, lastGot, s, c.brand, false);
      }
      ctx.fillStyle = c.muted;
      ctx.font = '12px sans-serif';
      const mouse = props.current.steer === 'mouse';
      ctx.fillText(
        mode === 'idle'
          ? 'Not calibrated: the decoder cannot steer yet'
          : mode === 'calibrating'
            ? 'Calibrating: the arm moves itself while the neurons are recorded'
            : `Decoding: ${mouse ? 'steering by the pointer' : PHASES[world.phase]}`,
        x + 8,
        y + 16,
      );
      if (mouse && mode === 'control')
        ctx.fillText('Point over this side to aim; press and hold to grip', x + 8, y + 32);
    }

    function arrow(
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      v: Intent,
      s: number,
      colour: string,
      dashed: boolean,
    ) {
      const k = s * 0.25;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 2;
      ctx.setLineDash(dashed ? [4, 3] : []);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + v.vx * k, y + v.vy * k);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    /** The workspace point under the pointer, or null over the spikes or outside the world. */
    const point = (e: PointerEvent): Vec | null => {
      const r = canvas.current!.getBoundingClientRect();
      const L = layout();
      const p = { x: (e.clientX - r.left - L.ox) / L.s, y: (e.clientY - r.top - L.oy) / L.s };
      return p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1 ? null : p;
    };
    // Pointer events, so a finger works as a mouse does; leaving the canvas or the window lets go of everything.
    const aim = (e: PointerEvent) => {
      mouse = point(e);
    };
    const down = (e: PointerEvent) => {
      mouse = point(e);
      gripHeld = true;
      el.setPointerCapture?.(e.pointerId);
    };
    const up = () => {
      gripHeld = false;
    };
    const leave = () => {
      mouse = null;
      up();
    };
    const el = canvas.current!;
    el.addEventListener('pointermove', aim);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', leave);
    el.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    if (!stage.reduce) stage.start();
    sim.current = {
      apply: () => {
        sync();
        refresh();
      },
      // Reduced motion: nothing runs by itself; a button moves the simulation on by a few seconds at a time.
      run: (seconds) => {
        sync();
        simulate(seconds);
        refresh();
      },
      calibrate: () => {
        sync();
        calibrations++;
        session = calibrate(neurons, 2 + calibrations);
        decoder = null;
        mode = 'calibrating';
        replay = 0;
        ghost = GHOST_HOME;
        drifted = false;
        refresh();
      },
      drift: () => {
        sync();
        months++;
        neurons = drift(neurons, 40 + months);
        drifted = true;
        refresh();
      },
    };
    return () => {
      stage.stop();
      el.removeEventListener('pointermove', aim);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', leave);
      el.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
    };
  }, []);

  return (
    <div className="bci-stage">
      <div ref={wrap} className="bci-canvas">
        <canvas
          ref={canvas}
          role="img"
          aria-label="Simulated neurons' spikes, and a robot arm steered by the decoder towards a cup and a mouth"
        />
      </div>
      {reduce && (
        <button type="button" className="btn" onClick={() => sim.current.run(3)}>
          Run three seconds
        </button>
      )}
    </div>
  );
}
