import { useEffect, useState } from 'react';
import { useUrlParams } from '@/lib/useUrlParams';
import { CONCEPTS, LAYERS, SOURCE, type Box, type Concept } from './concepts';
import './ai-engineering.css';

/* 20 AI engineering concepts, each as a small diagram that plays in steps: boxes light up, dots travel along the
   arrows, and a caption says what is happening. Play runs the steps and then the next concept; with reduced motion
   nothing moves on its own and the dots are left out. */

const STEP_MS = 2600;
const W = 640;
const H = 240;
const BOX_H = 40;

/** The point where the line from a box's centre towards (tx, ty) leaves the box, so arrows start at its edge. */
export function edge(b: Box, tx: number, ty: number): [number, number] {
  const w = (b.w ?? 120) / 2;
  const h = BOX_H / 2;
  const dx = tx - b.x;
  const dy = ty - b.y;
  if (dx === 0 && dy === 0) return [b.x, b.y];
  const s = Math.min(dx === 0 ? Infinity : w / Math.abs(dx), dy === 0 ? Infinity : h / Math.abs(dy));
  return [b.x + dx * s, b.y + dy * s];
}

/** The straight path for an arrow between two boxes, edge to edge. */
export function arrowPath(a: Box, b: Box): string {
  const [x1, y1] = edge(a, b.x, b.y);
  const [x2, y2] = edge(b, a.x, a.y);
  return `M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}`;
}

/** Where to go after this step: the next step, or the first step of the next concept (wrapping round). */
export function advance(concept: number, step: number): [number, number] {
  if (step + 1 < CONCEPTS[concept].steps.length) return [concept, step + 1];
  return [(concept + 1) % CONCEPTS.length, 0];
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** The concept a link asks for (?concept=n), as an index; null when it names none. */
function conceptAt(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= CONCEPTS.length ? n - 1 : null;
}

export default function AiEngineeringPage() {
  // ?concept=n opens concept n, so a result in the site search lands on it
  const asked = useUrlParams(['concept'], ({ concept }) => {
    const i = conceptAt(concept);
    if (i === null) return;
    setAt(i);
    setStep(0);
  });
  const [at, setAt] = useState(() => conceptAt(asked.concept) ?? 0);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [still] = useState(reducedMotion);
  const c = CONCEPTS[at];

  useEffect(() => {
    if (!playing) return;
    const t = window.setTimeout(() => {
      const [nc, ns] = advance(at, step);
      setAt(nc);
      setStep(ns);
    }, STEP_MS);
    return () => window.clearTimeout(t);
  }, [playing, at, step]);

  const open = (i: number) => {
    setAt(i);
    setStep(0);
  };
  const back = () => {
    if (step > 0) setStep(step - 1);
    else if (at > 0) {
      setAt(at - 1);
      setStep(CONCEPTS[at - 1].steps.length - 1);
    }
  };
  const next = () => {
    const [nc, ns] = advance(at, step);
    setAt(nc);
    setStep(ns);
  };

  return (
    <main className="page-ai-engineering">
      <div className="kicker">Building · Concepts</div>
      <h1>20 AI engineering concepts, animated</h1>
      <p className="lede">
        The ideas that separate a demo from a system that holds up: how models run, how search finds things, how agents
        are kept in check, how you know it works and how it gets attacked. Each one plays as a small diagram, step by
        step, with the trap to watch for and the lab page that goes deeper. The list follows{' '}
        <a href={SOURCE.url} target="_blank" rel="noreferrer">
          {SOURCE.author}&apos;s “{SOURCE.title}”
        </a>
        .
      </p>
      <div className="ae-layout">
        <nav className="ae-side" aria-label="Concepts">
          {LAYERS.map((layer) => (
            <section key={layer}>
              <h2>{layer}</h2>
              {CONCEPTS.map((k, i) =>
                k.layer === layer ? (
                  <button
                    key={k.n}
                    type="button"
                    className={`ae-pick${i === at ? ' on' : ''}`}
                    aria-current={i === at ? 'true' : undefined}
                    onClick={() => open(i)}
                  >
                    <span className="ae-n">{k.n}</span> {k.name}
                  </button>
                ) : null,
              )}
            </section>
          ))}
        </nav>
        <section className="ae-stage" aria-labelledby="ae-title">
          <div className="small muted">{c.layer}</div>
          <h2 id="ae-title">
            {c.n}. {c.name}
          </h2>
          <p className="ae-gist">{c.gist}</p>
          <Diagram concept={c} step={step} still={still} />
          <p className="ae-caption" aria-live="polite">
            <b>
              Step {step + 1} of {c.steps.length}.
            </b>{' '}
            {c.steps[step].caption}
          </p>
          <div className="ae-controls">
            <button type="button" className="btn small" onClick={back} disabled={at === 0 && step === 0}>
              ← Back
            </button>
            <button type="button" className="btn small primary" onClick={() => setPlaying(!playing)}>
              {playing ? 'Pause' : 'Play'}
            </button>
            <button type="button" className="btn small" onClick={next}>
              Next →
            </button>
            <span className="ae-dots" aria-hidden="true">
              {c.steps.map((_, i) => (
                <span key={i} className={i === step ? 'on' : undefined} />
              ))}
            </span>
          </div>
          <p className="ae-watch">
            <b>Watch for:</b> {c.watch}
          </p>
          <p className="small">
            Go deeper in the lab:{' '}
            {c.labs.map(([label, href], i) => (
              <span key={href}>
                {i > 0 && ' · '}
                <a href={href}>{label}</a>
              </span>
            ))}
          </p>
        </section>
      </div>
    </main>
  );
}

/** One concept's boxes and arrows, with this step's boxes lit and dots moving along its arrows. */
export function Diagram({ concept, step, still }: { concept: Concept; step: number; still: boolean }) {
  const by = Object.fromEntries(concept.boxes.map((b) => [b.id, b]));
  const s = concept.steps[step];
  const lit = new Set(s.on);
  const flowing = new Set((s.flow ?? []).map(([a, b]) => `${a}>${b}`));
  return (
    <svg className="ae-diagram" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${concept.name}: ${s.caption}`}>
      <defs>
        <marker id="ae-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" className="ae-headfill" />
        </marker>
      </defs>
      {concept.arrows.map(([a, b]) => {
        const d = arrowPath(by[a], by[b]);
        const on = flowing.has(`${a}>${b}`);
        return (
          <g key={`${a}>${b}`}>
            <path d={d} className={`ae-arrow${on ? ' on' : ''}`} markerEnd="url(#ae-head)" />
            {on && !still && (
              // keyed by step, so the dot starts again from the beginning on every step
              <circle key={step} r="5" className="ae-dot">
                <animateMotion dur="1.1s" repeatCount="indefinite" path={d} />
              </circle>
            )}
          </g>
        );
      })}
      {concept.boxes.map((b) => {
        const w = b.w ?? 120;
        return (
          <g key={b.id} className={`ae-box t-${b.tone ?? 'plain'}${lit.has(b.id) ? ' lit' : ''}`}>
            <rect x={b.x - w / 2} y={b.y - BOX_H / 2} width={w} height={BOX_H} rx="8" />
            <text x={b.x} y={b.y + 4} textAnchor="middle">
              {b.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
