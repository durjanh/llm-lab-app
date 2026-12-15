import { describe, expect, it } from 'vitest';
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
  plan,
  poisson,
  random,
  rates,
  ridge,
  SESSION_SECONDS,
  startWorld,
  towards,
  type Decoder,
  type Intent,
  type Neuron,
  type World,
} from './bcisim';

/** Sixty seconds of the fetch-the-cup task with these neurons and this decoder: accuracy and sips taken. */
function run(neurons: Neuron[], decoder: Decoder, seconds = 60) {
  const rng = random(9);
  let w: World = startWorld();
  const meant: Intent[] = [];
  const got: Intent[] = [];
  for (let i = 0; i < seconds / BIN; i++) {
    const intent = plan(w);
    const d = decoder.step(fire(neurons, intent, rng));
    meant.push(intent);
    got.push(d);
    w = advance(w, d);
  }
  return { accuracy: accuracy(meant, got), sips: w.sips };
}

describe('the simulated brain-controlled arm', () => {
  it('has neurons that fire most for their preferred direction, and some for gripping', () => {
    const [n] = makeNeurons(1, 3);
    const along = rates([n], { vx: 0.5 * Math.cos(n.pd), vy: 0.5 * Math.sin(n.pd), grasp: 0 })[0];
    const against = rates([n], { vx: -0.5 * Math.cos(n.pd), vy: -0.5 * Math.sin(n.pd), grasp: 0 })[0];
    expect(along).toBeGreaterThan(n.base);
    expect(against).toBeLessThan(along);
    expect(makeNeurons(10, 3).filter((x) => x.grip > 0)).toHaveLength(2); // one in five
    expect(rates([{ ...n, alive: false }], { vx: 0.5, vy: 0, grasp: 1 })).toEqual([n.base]); // lost: noise only
  });

  it('counts spikes as a Poisson process with the right mean', () => {
    const rng = random(1);
    const counts = Array.from({ length: 4000 }, () => poisson(2, rng));
    expect(counts.reduce((s, c) => s + c, 0) / counts.length).toBeCloseTo(2, 0);
    expect(poisson(0, rng)).toBe(0);
  });

  it('fits ridge regression with an unshrunk bias', () => {
    const X = Array.from({ length: 50 }, (_, i) => [i / 10, (i % 7) / 7]);
    const W = ridge(
      X,
      X.map(([a, b]) => [2 * a - b + 1]),
      0,
    );
    expect(W.map((r) => Number(r[0].toFixed(3)))).toEqual([2, -1, 1]);
  });

  it('decodes well after calibration, the Kalman filter at least as well as the linear one', () => {
    const neurons = makeNeurons(96, 1);
    const session = calibrate(neurons, 2);
    expect(session.counts).toHaveLength(SESSION_SECONDS / BIN);
    expect(session.intents.some((i) => i.grasp === 1)).toBe(true);
    const linear = run(neurons, linearDecoder(session));
    const kalman = run(neurons, kalmanDecoder(session));
    expect(linear.accuracy).toBeGreaterThan(0.8);
    expect(kalman.accuracy).toBeGreaterThanOrEqual(linear.accuracy - 0.02);
    expect(Math.min(linear.sips, kalman.sips)).toBeGreaterThan(3);
  });

  it('decodes better with more neurons', () => {
    const few = makeNeurons(32, 1);
    const many = makeNeurons(192, 1);
    expect(run(many, kalmanDecoder(calibrate(many, 2))).accuracy).toBeGreaterThan(
      run(few, kalmanDecoder(calibrate(few, 2))).accuracy,
    );
  });

  it('gets worse after drift, fails with few neurons, and recalibration helps only when enough are left', () => {
    for (const n of [32, 96]) {
      const neurons = makeNeurons(n, 1);
      const fresh = run(neurons, kalmanDecoder(calibrate(neurons, 2)));
      const later = drift(neurons, 41);
      expect(later.filter((x) => !x.alive).length).toBeGreaterThan(n * 0.25);
      const drifted = run(later, kalmanDecoder(calibrate(neurons, 2))); // the old decoder on the new signals
      expect(drifted.accuracy).toBeLessThan(fresh.accuracy - 0.1);
      expect(drifted.sips).toBeLessThan(fresh.sips);
      if (n === 32) expect(drifted.sips).toBe(0); // few neurons: the task cannot be done
      const recalibrated = run(later, kalmanDecoder(calibrate(later, 3)));
      // Recalibrating fits the neurons that are left: enough of them, and control comes back; too few, and it cannot.
      if (n === 96) expect(recalibrated.accuracy).toBeGreaterThan(drifted.accuracy + 0.1);
      else expect(recalibrated.accuracy).toBeLessThan(fresh.accuracy - 0.2);
    }
    const decoder = kalmanDecoder(calibrate(makeNeurons(8, 1), 2));
    decoder.step(new Array(8).fill(3));
    decoder.reset(); // starts again from rest
    expect(decoder.step(new Array(8).fill(0)).vx).toBeDefined();
  });

  it('keeps the arm within its reach and puts the hand where it can', () => {
    const near = ik({ x: 0.6, y: 0.7 });
    expect(near.hand.x).toBeCloseTo(0.6, 5);
    expect(near.hand.y).toBeCloseTo(0.7, 5);
    const far = ik({ x: 5, y: 5 });
    expect(Math.hypot(far.hand.x - REACH.base.x, far.hand.y - REACH.base.y)).toBeCloseTo(REACH.upper + REACH.fore, 4);
    const close = ik(REACH.base);
    expect(Math.hypot(close.hand.x - REACH.base.x, close.hand.y - REACH.base.y)).toBeGreaterThan(0);
    for (const p of [CUP, MOUTH]) expect(Math.hypot(ik(p).hand.x - p.x, ik(p).hand.y - p.y)).toBeLessThan(1e-6);
  });

  it('means to move towards a target, slowing near it', () => {
    expect(towards({ x: 0, y: 0 }, { x: 1, y: 0 }, 0)).toEqual({ vx: 0.5, vy: 0, grasp: 0 });
    expect(towards({ x: 0, y: 0 }, { x: 0.1, y: 0 }, 1).vx).toBeCloseTo(0.3);
    expect(towards(CUP, CUP, 1)).toEqual({ vx: 0, vy: 0, grasp: 1 });
  });

  it('runs the task: reach, grip, bring to the mouth, sip, put back; and drops the cup if the grip lets go', () => {
    const still: Intent = { vx: 0, vy: 0, grasp: 0 };
    let w: World = { ...startWorld(), hand: { ...CUP } };
    w = advance(w, still);
    expect(w.phase).toBe('grip');
    expect(plan(w)).toEqual({ vx: 0, vy: 0, grasp: 1 });
    w = advance(w, { ...still, grasp: 1 });
    expect(w.holding && w.phase).toBe('to-mouth');
    const dropped = advance(w, still);
    expect(dropped.holding).toBe(false);
    expect(dropped.phase).toBe('to-cup');
    w = advance({ ...w, hand: { ...MOUTH }, cup: { ...MOUTH } }, { ...still, grasp: 1 });
    expect(w.phase).toBe('sip');
    for (let i = 0; i < 25; i++) w = advance(w, { ...still, grasp: 1 });
    expect(w.phase).toBe('back');
    w = advance({ ...w, hand: { ...CUP } }, { ...still, grasp: 1 });
    expect(w).toMatchObject({ phase: 'to-cup', sips: 1, holding: false });
    expect(advance({ ...startWorld(), hand: { ...CUP }, phase: 'grip' }, { vx: 3, vy: 0, grasp: 0 }).phase).toBe(
      'to-cup',
    ); // moved off before gripping
    expect(accuracy([], [])).toBe(0);
  });

  it('drops the cup if the grip lets go while sipping or putting it back, and counts a put-down at the cup', () => {
    const held: World = { ...startWorld(), holding: true };
    const open: Intent = { vx: 0, vy: 0, grasp: 0 };
    for (const phase of ['sip', 'back'] as const) {
      const w = advance({ ...held, phase, hand: { ...MOUTH }, cup: { ...MOUTH } }, open); // found in review
      expect(w).toMatchObject({ holding: false, phase: 'to-cup', sips: 0 });
      expect(w.cup).toEqual(MOUTH); // where it fell
    }
    expect(advance({ ...held, phase: 'back', hand: { ...CUP } }, open)).toMatchObject({ phase: 'to-cup', sips: 1 });
  });

  it('holds through a dip in the decoded grip (hysteresis), and smooths the grip over time', () => {
    const held: World = { ...startWorld(), holding: true, phase: 'to-mouth', hand: { x: 0.5, y: 0.5 } };
    expect(advance(held, { vx: 0, vy: 0, grasp: 0.3 }).holding).toBe(true); // under GRIP_CLOSE, over GRIP_OPEN
    expect(advance(held, { vx: 0, vy: 0, grasp: 0.2 }).holding).toBe(false);
    const neurons = makeNeurons(32, 1);
    const decoder = linearDecoder(calibrate(neurons, 2));
    const rng = random(4);
    const grip = { vx: 0, vy: 0, grasp: 1 };
    const first = decoder.step(fire(neurons, grip, rng)).grasp;
    const later = Array.from({ length: 20 }, () => decoder.step(fire(neurons, grip, rng)).grasp).at(-1)!;
    expect(first).toBeLessThan(later / 2); // one 50 ms bin moves the grip only part of the way...
    expect(later).toBeGreaterThan(GRIP_CLOSE); // ...a second of meaning to grip closes it
  });
});
