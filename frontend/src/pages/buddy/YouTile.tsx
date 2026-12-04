import { useEffect, useRef, useState } from 'react';
import { BLUR, NONE } from './backdrops';
import { createPersonFinder, paintYou, type PersonFinder } from './cutout';

/**
 * Your tile on the call: your camera when it is on (it stays in this browser and is sent nowhere), or a plain tile.
 * With a background chosen, you are cut out of each frame and drawn over it, or over your room blurred.
 */
export function YouTile({
  camera,
  listening,
  backdrop,
}: {
  camera: boolean;
  listening: boolean;
  backdrop: { choice: string; css: string };
}) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [problem, setProblem] = useState('');
  const [cutProblem, setCutProblem] = useState('');
  const [painting, setPainting] = useState(false); // the cut-out has drawn a frame, so it replaces the plain video
  const changed = camera && !problem && backdrop.choice !== NONE;
  const blur = useRef(false);
  blur.current = backdrop.choice === BLUR; // read each frame, so changing scene does not reload the model

  useEffect(() => {
    if (!camera) return;
    let stream: MediaStream | null = null;
    let alive = true;
    const devices = navigator.mediaDevices;
    if (!devices?.getUserMedia) {
      setProblem('This browser cannot show a camera.');
      return;
    }
    devices.getUserMedia({ video: true, audio: false }).then(
      (s) => {
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        setProblem('');
        if (video.current) video.current.srcObject = s;
      },
      (err: Error) => alive && setProblem(`The camera could not start: ${err.message}`),
    );
    return () => {
      alive = false;
      stream?.getTracks().forEach((t) => t.stop()); // the camera light goes off when you turn it off
    };
  }, [camera]);

  useEffect(() => {
    if (!changed) return;
    let alive = true;
    let finder: PersonFinder | null = null;
    let cancel = () => undefined as void;
    // Once per camera frame where the browser can say when one arrives; otherwise once per screen refresh.
    const schedule = (draw: (t: number) => void) => {
      const v = video.current;
      if (v?.requestVideoFrameCallback) {
        const id = v.requestVideoFrameCallback(draw);
        cancel = () => v.cancelVideoFrameCallback(id);
      } else {
        const id = requestAnimationFrame(draw);
        cancel = () => cancelAnimationFrame(id);
      }
    };
    setCutProblem('');
    createPersonFinder().then(
      (found) => {
        if (!alive) return found.close();
        finder = found;
        const draw = (t: number) => {
          const v = video.current;
          const mask = v && found.find(v, t);
          if (mask && canvas.current) {
            paintYou(canvas.current, v, mask, blur.current);
            setPainting(true);
          }
          schedule(draw);
        };
        schedule(draw);
      },
      (err: Error) =>
        alive && setCutProblem(`Your background could not start (${err.message}), so your camera is shown as it is.`),
    );
    return () => {
      alive = false;
      cancel();
      finder?.close();
      setPainting(false);
    };
  }, [changed]);

  const shown = changed && painting;
  return (
    <div
      className={`bd-tile you${listening ? ' speaking' : ''}`}
      aria-label="You"
      style={shown && backdrop.css ? { background: backdrop.css } : undefined}
    >
      {camera && !problem ? (
        <>
          <video
            ref={video}
            className={shown ? 'bd-source' : undefined}
            autoPlay
            muted
            playsInline
            aria-label="Your camera"
          />
          {changed && (
            <canvas
              ref={canvas}
              className={shown ? undefined : 'bd-source'}
              aria-label="Your camera, with your background"
            />
          )}
        </>
      ) : (
        <span className="bd-initial" aria-hidden="true">
          You
        </span>
      )}
      {camera && problem && <span className="bd-tile-note">{problem}</span>}
      {changed && !shown && !cutProblem && <span className="bd-tile-note">Loading your background…</span>}
      {changed && cutProblem && <span className="bd-tile-note">{cutProblem}</span>}
      <span className="bd-tile-name">You</span>
    </div>
  );
}
