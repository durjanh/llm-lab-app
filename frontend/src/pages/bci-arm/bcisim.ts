/* A brain-computer interface for a robot arm, simulated: no brain data is involved. Simulated motor-cortex neurons
   fire more for movement in their own preferred direction (cosine tuning, the classic finding these decoders rest
   on), and some for gripping. A decoder is fitted on a calibration session where the intended movement is known,
   then turns firing into arm velocity and grip on its own. Two decoders: a linear one fitted by ridge regression,
   and a Kalman filter, which also uses how movement carries on from one moment to the next. Drift (neurons lost,
   tuning shifted) is why real decoders need recalibrating. */

import { ridgeFit } from '@/lib/linalg';

import { Site } from '@/lib/site';

export const BIN = 0.05; // seconds per time step: firing is counted in 50 ms bins
export const VMAX = 0.5; // the fastest intended movement, in workspace units a second
export const REACH = { base: { x: 0.28, y: 0.92 }, upper: 0.38, fore: 0.36 }; // the arm: shoulder and two segments
export const CUP = { x: 0.8, y: 0.62 };
export const MOUTH = { x: 0.14, y: 0.36 };

export type Vec = { x: number; y: number };
export type Intent = { vx: number; vy: number; grasp: number }; // velocity (units/s) and grip (0 open, 1 closed)
export type Neuron = { pd: number; base: number; depth: number; grip: number; alive: boolean };

export const random = (seed: number): (() => number) => Site.mulberry32(seed);

/** A spike count for a firing rate over one bin: Poisson, as spike counts roughly are. */
export function poisson(lambda: number, rng: () => number): number {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = rng();
  while (p > limit) {
    k++;
    p *= rng();
  }
  return k;
}

/** n neurons: most tuned to a direction (a preferred direction, a resting rate and how much movement changes it),
    one in five also to gripping. */
export function makeNeurons(n: number, seed: number): Neuron[] {
  const rng = random(seed);
  return Array.from({ length: n }, (_, i) => ({
    pd: rng() * Math.PI * 2,
    base: 6 + rng() * 14,
    depth: 6 + rng() * 18,
    grip: i % 5 === 0 ? 10 + rng() * 15 : 0,
    alive: true,
  }));
}

/** Each neuron's firing rate (spikes a second) for an intent. A lost neuron only fires at random. */
export function rates(neurons: Neuron[], intent: Intent): number[] {
  return neurons.map((n) =>
    n.alive
      ? Math.max(
          0,
          n.base + (n.depth * (intent.vx * Math.cos(n.pd) + intent.vy * Math.sin(n.pd))) / VMAX + n.grip * intent.grasp,
        )
      : n.base,
  );
}

/** One bin of spikes for an intent. */
export const fire = (neurons: Neuron[], intent: Intent, rng: () => number): number[] =>
  rates(neurons, intent).map((r) => poisson(r * BIN, rng));

/** A month later: a share of neurons lost (the electrode no longer hears them) and the rest's tuning turned by up
    to a radian, as real recordings drift. The more neurons, the more of the signal survives it. */
export function drift(neurons: Neuron[], seed: number, lost = 0.4, turn = 1): Neuron[] {
  const rng = random(seed);
  return neurons.map((n) => (rng() < lost ? { ...n, alive: false } : { ...n, pd: n.pd + (rng() * 2 - 1) * turn }));
}

// ----- calibration -----

export type Session = { counts: number[][]; intents: Intent[] };
export const SESSION_SECONDS = 40; // how long the calibration session lasts

/** A calibration session: reaches out from the centre to eight directions and back, with a grip at the far end of
    some, while the neurons' firing is recorded. The intended movement is known, which is what makes fitting
    possible: on a real system the person watches the arm move and imagines making it. */
export function calibrate(neurons: Neuron[], seed: number, seconds = SESSION_SECONDS): Session {
  const rng = random(seed);
  const counts: number[][] = [];
  const intents: Intent[] = [];
  const steps = Math.round(seconds / BIN);
  const reachBins = Math.round(1.2 / BIN);
  for (let i = 0; i < steps; i++) {
    const reach = Math.floor(i / reachBins);
    const angle = ((reach >> 1) % 8) * (Math.PI / 4);
    const out = reach % 2 === 0 ? 1 : -1;
    const phase = (i % reachBins) / reachBins;
    const speed = VMAX * Math.sin(Math.PI * phase) * out; // a smooth, bell-shaped reach
    const grasp = reach % 4 === 0 && phase > 0.7 ? 1 : 0;
    const intent = { vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), grasp };
    intents.push(intent);
    counts.push(fire(neurons, intent, rng));
  }
  return { counts, intents };
}

/** Ridge regression with a bias: the weights W (one row per feature, then the bias row; one column per output)
    that best map X to Y, kept small by lambda. The bias is not shrunk. */
export function ridge(X: number[][], Y: number[][], lambda: number): number[][] {
  return ridgeFit(
    X.map((row) => [...row, 1]),
    Y,
    lambda,
    [X[0].length],
  );
}

// ----- decoders -----

export interface Decoder {
  kind: 'linear' | 'kalman';
  /** The intent decoded from one bin of spikes. */
  step(counts: number[]): Intent;
  reset(): void;
}

export const GRIP_SMOOTHING = 0.75; // the decoded grip is averaged over the last few hundred ms, not one 50 ms bin

/** Fitted weights from spikes to velocity and grip, applied to each bin on its own; the grip, a yes or no that
    must not flicker, is smoothed over time. */
export function linearDecoder(session: Session, lambda = 20): Decoder {
  const W = ridge(
    session.counts,
    session.intents.map((i) => [i.vx, i.vy, i.grasp]),
    lambda,
  );
  const apply = (counts: number[]) => {
    const x = [...counts, 1];
    return [0, 1, 2].map((k) => x.reduce((s, v, i) => s + v * W[i][k], 0));
  };
  let grip = 0;
  return {
    kind: 'linear',
    step(counts) {
      const [vx, vy, grasp] = apply(counts);
      grip = GRIP_SMOOTHING * grip + (1 - GRIP_SMOOTHING) * grasp;
      return { vx, vy, grasp: grip };
    },
    reset() {
      grip = 0;
    },
  };
}

/** A Kalman filter on velocity: a model of how each neuron's count follows from velocity (fitted on calibration),
    and of how velocity carries on from one bin to the next. Each bin it blends the prediction with what the
    spikes say, weighting each by how noisy it is, so the arm moves smoothly. Grip comes from a linear fit. */
export function kalmanDecoder(session: Session, lambda = 1): Decoder {
  const V = session.intents.map((i) => [i.vx, i.vy]);
  const H = ridge(V, session.counts, lambda); // rows: vx, vy, bias; columns: neurons
  const n = session.counts[0].length;
  const R = Array.from({ length: n }, (_, j) => {
    let sum = 0;
    session.counts.forEach((c, t) => {
      const e = c[j] - (H[0][j] * V[t][0] + H[1][j] * V[t][1] + H[2][j]);
      sum += e * e;
    });
    return Math.max(0.05, sum / session.counts.length);
  });
  const a = 0.94; // velocity carries on: most of it remains from one bin to the next
  let q = 0;
  for (let t = 1; t < V.length; t++) q += (V[t][0] - a * V[t - 1][0]) ** 2 + (V[t][1] - a * V[t - 1][1]) ** 2;
  q = Math.max(1e-4, q / (2 * (V.length - 1)));
  // H' R^-1 H does not change from bin to bin, so it is worked out once.
  const HRH = [
    [0, 0],
    [0, 0],
  ];
  for (let j = 0; j < n; j++)
    for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) HRH[r][c] += (H[r][j] * H[c][j]) / R[j];
  const grip = linearDecoder(session);
  const start = () => [
    [q, 0],
    [0, q],
  ];
  let x = [0, 0];
  let P = start();
  return {
    kind: 'kalman',
    step(counts) {
      const xp = [a * x[0], a * x[1]];
      const Pp = [
        [a * a * P[0][0] + q, a * a * P[0][1]],
        [a * a * P[1][0], a * a * P[1][1] + q],
      ];
      const Pinv = invert2(Pp);
      const J = [
        [Pinv[0][0] + HRH[0][0], Pinv[0][1] + HRH[0][1]],
        [Pinv[1][0] + HRH[1][0], Pinv[1][1] + HRH[1][1]],
      ];
      const b = [Pinv[0][0] * xp[0] + Pinv[0][1] * xp[1], Pinv[1][0] * xp[0] + Pinv[1][1] * xp[1]];
      for (let j = 0; j < n; j++) {
        const resid = (counts[j] - H[2][j]) / R[j];
        b[0] += H[0][j] * resid;
        b[1] += H[1][j] * resid;
      }
      P = invert2(J);
      x = [P[0][0] * b[0] + P[0][1] * b[1], P[1][0] * b[0] + P[1][1] * b[1]];
      return { vx: x[0], vy: x[1], grasp: grip.step(counts).grasp };
    },
    reset() {
      grip.reset();
      x = [0, 0];
      P = start();
    },
  };
}

function invert2(m: number[][]): number[][] {
  const det = m[0][0] * m[1][1] - m[0][1] * m[1][0] || 1e-12;
  return [
    [m[1][1] / det, -m[0][1] / det],
    [-m[1][0] / det, m[0][0] / det],
  ];
}

/** How well decoded velocity follows intended velocity: the correlation of each axis, averaged (1 is perfect). */
export function accuracy(intended: Intent[], decoded: Intent[]): number {
  const corr = (a: number[], b: number[]) => {
    const n = a.length;
    if (n < 3) return 0;
    const ma = a.reduce((s, v) => s + v, 0) / n;
    const mb = b.reduce((s, v) => s + v, 0) / n;
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < n; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return da && db ? num / Math.sqrt(da * db) : 0;
  };
  const axis = (k: 'vx' | 'vy') =>
    corr(
      intended.map((i) => i[k]),
      decoded.map((i) => i[k]),
    );
  return (axis('vx') + axis('vy')) / 2;
}

// ----- the arm -----

/** Where the arm's elbow and hand end up when it reaches for `to`: there, or as near as it reaches (elbow up). */
export function ik(to: Vec): { hand: Vec; elbowAt: Vec } {
  const { base, upper, fore } = REACH;
  let dx = to.x - base.x;
  let dy = to.y - base.y;
  const far = Math.hypot(dx, dy);
  const most = upper + fore - 1e-6;
  const least = Math.abs(upper - fore) + 1e-6;
  const d = Math.min(most, Math.max(least, far));
  if (far > 0) {
    dx *= d / far;
    dy *= d / far;
  }
  const cosElbow = (d * d - upper * upper - fore * fore) / (2 * upper * fore);
  const elbow = -Math.acos(Math.max(-1, Math.min(1, cosElbow)));
  const shoulder = Math.atan2(dy, dx) - Math.atan2(fore * Math.sin(elbow), upper + fore * Math.cos(elbow));
  const elbowAt = { x: base.x + upper * Math.cos(shoulder), y: base.y + upper * Math.sin(shoulder) };
  const hand = { x: elbowAt.x + fore * Math.cos(shoulder + elbow), y: elbowAt.y + fore * Math.sin(shoulder + elbow) };
  return { hand, elbowAt };
}

/** The movement someone means: towards `target`, slowing as it gets close, no faster than VMAX. */
export function towards(from: Vec, target: Vec, grasp: number): Intent {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const d = Math.hypot(dx, dy);
  const speed = Math.min(VMAX, d * 3);
  return d < 1e-6 ? { vx: 0, vy: 0, grasp } : { vx: (dx / d) * speed, vy: (dy / d) * speed, grasp };
}

// ----- the task: fetch the cup and bring it to the mouth -----

export type Phase = 'to-cup' | 'grip' | 'to-mouth' | 'sip' | 'back';
export type World = { hand: Vec; holding: boolean; phase: Phase; wait: number; sips: number; cup: Vec };

export const startWorld = (): World => ({
  hand: { x: 0.45, y: 0.55 },
  holding: false,
  phase: 'to-cup',
  wait: 0,
  sips: 0,
  cup: { ...CUP },
});

const NEAR = 0.05; // how close the hand must be to count as there
const GRAB_REACH = NEAR * 1.6; // how close the hand must be to the cup for a closing grip to take it
export const GRIP_CLOSE = 0.5; // the decoded grip closes above this...
export const GRIP_OPEN = 0.25; // ...and opens only below this

/** What the person means to do next, in the automatic task: reach the cup, close the grip, bring it to the mouth,
    sip, then put it back. */
export function plan(w: World): Intent {
  switch (w.phase) {
    case 'to-cup':
      return towards(w.hand, w.cup, 0);
    case 'to-mouth':
      return towards(w.hand, MOUTH, 1);
    case 'back':
      return towards(w.hand, CUP, 1);
    default: // grip, sip: hold still, hand closed
      return { vx: 0, vy: 0, grasp: 1 };
  }
}

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** One bin of the arm: the hand moves by the decoded velocity (as far as the arm reaches) and the grip follows the
    decoded grip, carrying the cup when it holds it. The arm does what was decoded, not what was meant. */
export function move(w: World, decoded: Intent): World {
  const next: World = { ...w, hand: ik({ x: w.hand.x + decoded.vx * BIN, y: w.hand.y + decoded.vy * BIN }).hand };
  // Hysteresis, as decoded grips usually have: it closes above GRIP_CLOSE but opens only below GRIP_OPEN, so a
  // moment of noise in the decoded grip does not drop the cup.
  if (!w.holding && decoded.grasp > GRIP_CLOSE && dist(next.hand, w.cup) < GRAB_REACH) next.holding = true;
  if (w.holding && decoded.grasp < GRIP_OPEN) next.holding = false;
  if (next.holding) next.cup = { ...next.hand };
  return next;
}

/** The task's next step, once the arm has moved from `w` to `next`. Letting go of the cup anywhere but where it is
    put back drops it: it lies where it fell, to be fetched again. */
function nextPhase(w: World, next: World): World {
  const near = (p: Vec) => dist(next.hand, p) < NEAR;
  switch (w.phase) {
    case 'to-cup':
      return near(w.cup) ? { ...next, phase: 'grip' } : next;
    case 'grip':
      if (next.holding) return { ...next, phase: 'to-mouth' };
      return near(w.cup) ? next : { ...next, phase: 'to-cup' };
    case 'to-mouth':
      if (!next.holding) return { ...next, phase: 'to-cup' };
      return near(MOUTH) ? { ...next, phase: 'sip', wait: 0 } : next;
    case 'back':
      // Put back (letting go on arrival is how it is put down): one sip done.
      if (near(CUP)) return { ...next, phase: 'to-cup', holding: false, cup: { ...CUP }, sips: w.sips + 1 };
      return next.holding ? next : { ...next, phase: 'to-cup' };
    case 'sip':
      if (!next.holding) return { ...next, phase: 'to-cup' };
      return w.wait + BIN > 1 ? { ...next, phase: 'back', wait: w.wait + BIN } : { ...next, wait: w.wait + BIN };
  }
}

/** One bin of the automatic task: the arm moves as decoded, and the task moves on when its step is done. */
export const advance = (w: World, decoded: Intent): World => nextPhase(w, move(w, decoded));
