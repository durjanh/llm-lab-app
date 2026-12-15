import { useRef, useState } from 'react';
import { SESSION_SECONDS } from './bcisim';
import { ArmStage, type ArmControls, type DecoderKind, type Readout, type Steer } from './ArmStage';
import './bci-arm.css';

/* Lab 123: steering a robot arm with thoughts, simulated. A brain-computer interface records neurons, a decoder
   fitted during calibration turns their firing into movement, and the arm does what was decoded. Everything here is
   simulated in the browser (no brain data, no backend): the point is to see why calibration, the decoder and drift
   decide whether such a system can be relied on. */

const NEURONS = [32, 96, 192];

export default function BciArmPage() {
  const [neurons, setNeurons] = useState(96);
  const [kind, setKind] = useState<DecoderKind>('kalman');
  const [steer, setSteer] = useState<Steer>('auto');
  const [paused, setPaused] = useState(false);
  const arm = useRef<ArmControls>(null);
  const [readout, setReadout] = useState<Readout>({
    mode: 'idle',
    accuracy: null,
    sips: 0,
    progress: 0,
    drifted: false,
  });
  const calibrating = readout.mode === 'calibrating';

  return (
    <main className="page-bci-arm">
      <div className="kicker">Building · Brain-controlled arm (simulated)</div>
      <h1>Steering a robot arm with thoughts, simulated</h1>
      <p className="lede">
        A brain-computer interface listens to neurons in the part of the brain that plans movement. A decoder, fitted
        while the person watches the arm move and imagines moving it, turns their firing into where the arm goes and
        when the gripper closes. Here everything is simulated in your browser, with no brain data: {neurons} made-up
        neurons fire as motor neurons are known to, and you can watch calibration, decoding and what happens a month
        later.
      </p>

      <section className="card bci-controls">
        <div className="bci-row">
          <button type="button" className="btn primary" disabled={calibrating} onClick={() => arm.current?.calibrate()}>
            {readout.mode === 'idle' ? 'Calibrate' : 'Recalibrate'}
          </button>
          <label>
            Decoder{' '}
            <select value={kind} onChange={(e) => setKind(e.target.value as DecoderKind)}>
              <option value="kalman">Kalman filter</option>
              <option value="linear">Linear (ridge regression)</option>
            </select>
          </label>
          <label>
            Steer{' '}
            <select value={steer} onChange={(e) => setSteer(e.target.value as Steer)}>
              <option value="auto">Automatic: fetch the cup</option>
              <option value="mouse">With your mouse</option>
            </select>
          </label>
          <label>
            Neurons{' '}
            <select value={neurons} onChange={(e) => setNeurons(Number(e.target.value))} disabled={calibrating}>
              {NEURONS.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn"
            disabled={readout.mode !== 'control'}
            onClick={() => arm.current?.drift()}
            title="A share of neurons lost and the rest's tuning shifted, as real recordings drift"
          >
            A month later: signals drift
          </button>
          <button type="button" className="btn" onClick={() => setPaused((p) => !p)}>
            {paused ? 'Play' : 'Pause'}
          </button>
        </div>
        <p className="small bci-readout" aria-live="polite">
          {readout.mode === 'idle' &&
            'Press Calibrate: until the decoder has been fitted, spikes cannot steer the arm.'}
          {calibrating &&
            `Calibrating: ${Math.round(readout.progress * 100)}% of a ${SESSION_SECONDS}-second session of known reaches.`}
          {readout.mode === 'control' && (
            <>
              Decoding accuracy <b>{readout.accuracy === null ? '…' : `${Math.round(readout.accuracy * 100)}%`}</b> (how
              closely decoded movement follows intended movement) · sips taken <b>{readout.sips}</b>
              {readout.drifted && ' · the signals have drifted since calibration'}
            </>
          )}
        </p>
        <ArmStage ref={arm} neurons={neurons} kind={kind} steer={steer} paused={paused} onReadout={setReadout} />
        <p className="small muted">
          Dashed green: the movement the person means. Solid purple: the movement decoded from the spikes. The arm
          follows the purple one.
        </p>
      </section>

      <h2>How it works</h2>
      <ol className="bci-steps">
        <li>
          <b>Neurons tuned to direction.</b> Each simulated neuron fires fastest for movement in its own preferred
          direction and slowest for the opposite one (cosine tuning), and one in five also fires for gripping. The
          spikes are random, as real spikes are, so a single neuron says little; many together say a lot.
        </li>
        <li>
          <b>Calibration.</b> The arm makes known reaches out from the centre and back while the neurons are recorded.
          Because the intended movement is known, a decoder can be fitted from spikes to movement.
        </li>
        <li>
          <b>The decoder.</b> The linear decoder applies fitted weights to each 50 ms of spikes on its own: quick, but
          jittery. The Kalman filter also knows that movement carries on from one moment to the next, and weighs what
          the spikes say against that, so the arm moves smoothly. The grip, a yes or no, is decided over a few hundred
          milliseconds rather than one, and needs a clear signal to let go, so a moment of noise does not drop the cup.
        </li>
        <li>
          <b>Control.</b> From then on only spikes reach the decoder. The arm goes where the decoder says, so a decoding
          error is a movement error, and a grip that opens too soon drops the cup.
        </li>
        <li>
          <b>Drift.</b> Real recordings change: neurons are lost and their tuning shifts. Press “A month later” and
          accuracy falls: with few neurons the arm reaches but can no longer finish the task, with many it carries on,
          more slowly, because no one neuron matters much. Press it again for another month. Recalibrating fits the
          decoder to the neurons as they are now, but it cannot bring lost ones back: with too few left, control stays
          poor.
        </li>
      </ol>

      <h2>What a simulation cannot tell you</h2>
      <p>
        This shows why calibration, the decoder and drift decide whether such a system works, not how well any real one
        does. Real systems decode from far noisier recordings, often with neural networks trained on many sessions, and
        how reliably a person can use one day after day is exactly what short demonstrations do not show. The hands-free
        pointer (<a href="/gaze-pointer">/gaze-pointer</a>) runs the same loop on a real signal: your face, through the
        camera.
      </p>
    </main>
  );
}
