import { useEffect, useMemo, useRef, useState } from 'react';
import { createStage } from '@/lib/canvasStage';
import { buildHnsw, buildIvf, distance, exact, filtered, points, searchHnsw, searchIvf, type Point } from './indexsim';

/* How the vector indexes search, animated on a few dozen points: HNSW's greedy walk down its layers, IVFFlat reading
   only the nearest lists, and the two ways a search meets a filter. The rules are worked out in indexsim; this draws
   them a step at a time, with the step in words beside it. Reduced motion shows the finished search. */

export type Mode = 'hnsw' | 'ivf' | 'filter';
const MODES: [Mode, string][] = [
  ['hnsw', 'HNSW: walk the graph'],
  ['ivf', 'IVFFlat: read the nearest lists'],
  ['filter', 'Filters: rank first or filter first'],
];
const STEP_S = 1.2; // seconds per step
const HOLD_S = 3; // the finished search stays this long before it starts again
const N = 40;
const K = 3;
const REGION_COLOURS: Record<Point['region'], string> = { UK: '#2563eb', EU: '#16a34a', US: '#d97706' };

type Scene = { steps: string[]; draw: (ctx: CanvasRenderingContext2D, step: number, map: Mapper) => void };
type Mapper = { x: (v: number) => number; y: (v: number) => number; c: Record<string, string> };

const dot = (ctx: CanvasRenderingContext2D, m: Mapper, p: { x: number; y: number }, r: number, fill: string) => {
  ctx.beginPath();
  ctx.arc(m.x(p.x), m.y(p.y), r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
};
const line = (ctx: CanvasRenderingContext2D, m: Mapper, a: Point, b: { x: number; y: number }, colour: string) => {
  ctx.beginPath();
  ctx.moveTo(m.x(a.x), m.y(a.y));
  ctx.lineTo(m.x(b.x), m.y(b.y));
  ctx.strokeStyle = colour;
  ctx.stroke();
};
const query = (ctx: CanvasRenderingContext2D, m: Mapper, q: { x: number; y: number }) => {
  ctx.save();
  ctx.translate(m.x(q.x), m.y(q.y));
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = m.c.bad;
  ctx.fillRect(-6, -6, 12, 12);
  ctx.restore();
  ctx.fillStyle = m.c.ink;
  ctx.font = '12px sans-serif';
  ctx.fillText('question', m.x(q.x) + 10, m.y(q.y) - 8);
};

function hnswScene(pts: Point[], q: { x: number; y: number }, truth: number[]): Scene {
  const g = buildHnsw(pts, 7);
  const { steps, found } = searchHnsw(pts, g, q);
  const compared = new Set(steps.flatMap((s) => s.looked)).size;
  const captions = [
    ...steps.map((s) => `Layer ${s.layer}: ${s.note}`),
    `Found the nearest point after comparing ${compared} of ${N} points${found === truth[0] ? ', the true nearest' : ', close to the true nearest (HNSW is approximate)'}. Without an index, all ${N} are compared.`,
  ];
  return {
    steps: captions,
    draw(ctx, step, m) {
      const s = steps[Math.min(step, steps.length - 1)];
      const layer = s.layer ?? 0;
      ctx.lineWidth = 1;
      for (const id of g.layers[layer])
        for (const o of g.links.get(`${layer}:${id}`) ?? []) if (o > id) line(ctx, m, pts[id], pts[o], m.c.line);
      for (const p of pts) {
        const onLayer = g.layers[layer].includes(p.id);
        dot(ctx, m, p, onLayer ? 5 : 3, onLayer ? m.c.ink : m.c.faint);
      }
      ctx.lineWidth = 3;
      const path = steps.slice(0, step + 1).map((x) => x.at);
      for (let i = 1; i < path.length; i++) line(ctx, m, pts[path[i - 1]], pts[path[i]], m.c.brand);
      ctx.lineWidth = 1;
      for (const o of s.looked) {
        ctx.beginPath();
        ctx.arc(m.x(pts[o].x), m.y(pts[o].y), 9, 0, Math.PI * 2);
        ctx.strokeStyle = m.c.warn;
        ctx.stroke();
      }
      dot(ctx, m, pts[g.entry], 7, m.c.brand);
      dot(ctx, m, pts[s.at], 8, m.c.brand);
      query(ctx, m, q);
      ctx.fillStyle = m.c.muted;
      ctx.font = '12px sans-serif';
      ctx.fillText(`layer ${layer} (${g.layers[layer].length} points)`, m.x(0), m.y(0) - 4);
    },
  };
}

function ivfScene(pts: Point[], q: { x: number; y: number }, truth: number[], probes: number): Scene {
  const ivf = buildIvf(pts, 5, 7);
  const r = searchIvf(pts, ivf, q, probes);
  const captions = [
    'Training grouped the points into 5 lists around their centres (k-means).',
    'Compare the question with the 5 centres only.',
    `Read the ${probes} nearest list${probes > 1 ? 's' : ''} (ivfflat.probes = ${probes}): ${r.scanned.length} points.`,
    r.missed
      ? `The nearest point it read is not the true nearest, which sits in a list it skipped. More probes find it, at more cost.`
      : `Found the true nearest after comparing ${5 + r.scanned.length} of ${N} points.`,
  ];
  const tint = ['#6366f1', '#14b8a6', '#f59e0b', '#ec4899', '#84cc16'];
  return {
    steps: captions,
    draw(ctx, step, m) {
      ctx.lineWidth = 1;
      for (const p of pts) {
        const read = r.read.includes(ivf.list[p.id]);
        dot(ctx, m, p, 4, step >= 2 && !read ? m.c.faint : tint[ivf.list[p.id]]);
      }
      ivf.centres.forEach((c, i) => {
        ctx.fillStyle = tint[i];
        ctx.fillRect(m.x(c.x) - 6, m.y(c.y) - 6, 12, 12);
        if (step === 1) line(ctx, m, { id: -1, x: c.x, y: c.y, region: 'UK' }, q, m.c.line);
      });
      if (step >= 2) {
        for (const id of r.scanned) line(ctx, m, pts[id], q, m.c.line);
      }
      if (step >= 3) {
        if (r.found >= 0) dot(ctx, m, pts[r.found], 8, m.c.brand);
        if (r.missed) {
          ctx.beginPath();
          ctx.arc(m.x(pts[truth[0]].x), m.y(pts[truth[0]].y), 10, 0, Math.PI * 2);
          ctx.strokeStyle = m.c.bad;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      query(ctx, m, q);
    },
  };
}

function filterScene(pts: Point[], q: { x: number; y: number }): Scene {
  const f = filtered(pts, q, 'UK', K);
  const captions = [
    `Find the ${K} nearest UK points. Ranking first: walk out from the question, nearest first (the HNSW index).`,
    ...f.rankFirst.map((r, i) =>
      r.kept
        ? `Next nearest is in the UK: keep it (${f.rankFirst.slice(0, i + 1).filter((x) => x.kept).length} of ${K}).`
        : `Next nearest is in the ${pts[r.id].region}: skip it. Skipping costs work when few rows match.`,
    ),
    `Filtering first: the B-tree on region keeps the ${f.inRegion.length} UK points; sort only those by distance.`,
    `Same ${K} answers either way. The planner picks the cheaper: ranking first when most rows match, filtering first when few do.`,
  ];
  const filterAt = 1 + f.rankFirst.length;
  return {
    steps: captions,
    draw(ctx, step, m) {
      const filtering = step >= filterAt;
      for (const p of pts) {
        const dim = filtering && p.region !== 'UK';
        dot(ctx, m, p, 4, dim ? m.c.faint : REGION_COLOURS[p.region]);
      }
      ctx.lineWidth = 1;
      if (!filtering) {
        const seen = f.rankFirst.slice(0, Math.max(0, step));
        const reach = seen.length ? distance(pts[seen[seen.length - 1].id], q) : 0;
        ctx.beginPath();
        ctx.arc(m.x(q.x), m.y(q.y), Math.max(1, reach * (m.x(1) - m.x(0))), 0, Math.PI * 2);
        ctx.strokeStyle = m.c.line;
        ctx.stroke();
        for (const r of seen) {
          if (r.kept) dot(ctx, m, pts[r.id], 8, m.c.brand);
          else {
            const p = pts[r.id];
            ctx.strokeStyle = m.c.bad;
            ctx.beginPath();
            ctx.moveTo(m.x(p.x) - 6, m.y(p.y) - 6);
            ctx.lineTo(m.x(p.x) + 6, m.y(p.y) + 6);
            ctx.moveTo(m.x(p.x) + 6, m.y(p.y) - 6);
            ctx.lineTo(m.x(p.x) - 6, m.y(p.y) + 6);
            ctx.stroke();
          }
        }
      } else {
        for (const id of f.inRegion) line(ctx, m, pts[id], q, m.c.line);
        if (step > filterAt) for (const id of f.filterFirst) dot(ctx, m, pts[id], 8, m.c.brand);
      }
      query(ctx, m, q);
      let x = m.x(0);
      ctx.font = '12px sans-serif';
      for (const region of ['UK', 'EU', 'US'] as const) {
        ctx.fillStyle = REGION_COLOURS[region];
        ctx.fillRect(x, m.y(0) - 14, 10, 10);
        ctx.fillStyle = m.c.muted;
        ctx.fillText(region, x + 14, m.y(0) - 5);
        x += 50;
      }
    },
  };
}

/** The scene for one mode and query: the captions, and how to draw the search as far as a given step. */
export function scene(mode: Mode, seed: number, probes: number): Scene {
  const pts = points(7, N);
  const q = { x: 0.15 + random01(seed) * 0.7, y: 0.15 + random01(seed + 9) * 0.7 };
  if (mode === 'hnsw') return hnswScene(pts, q, exact(pts, q));
  if (mode === 'ivf') return ivfScene(pts, q, exact(pts, q), probes);
  return filterScene(pts, q);
}

/** A number in [0, 1) from a seed, for placing each new question. */
function random01(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

export function IndexAnimation() {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>('hnsw');
  const [seed, setSeed] = useState(3);
  const [probes, setProbes] = useState(1);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const used = mode === 'ivf' ? probes : 0; // probes only change the IVFFlat scene
  const current = useMemo(() => scene(mode, seed, used), [mode, seed, used]);
  const shown = Math.min(step, current.steps.length - 1); // a step of the scene before can outrun this one
  const live = useRef({ current, paused });
  const restart = useRef<() => void>(() => {});
  live.current = { current, paused };

  useEffect(() => {
    let W = 0;
    let H = 0;
    let drawn = -1; // the step on the canvas: a frame redraws only when the step changes (or the size or scene)
    let colours: Record<string, string> = {};
    const stage = createStage({
      canvas: canvas.current!,
      box: wrap.current!,
      minWidth: 280,
      heightFor: (w) => Math.round(Math.min(380, Math.max(240, w * 0.5))),
      onSize: (w, h) => {
        W = w;
        H = h;
        drawn = -1;
      },
      paused: () => live.current.paused,
      step: (t) => {
        const i = at(t);
        if (i !== drawn) draw(i);
      },
      still: (t) => draw(stage.reduce ? live.current.current.steps.length - 1 : at(t)),
    });
    const at = (t: number) => {
      const steps = live.current.current.steps.length;
      return Math.min(steps - 1, Math.floor((t % (steps * STEP_S + HOLD_S)) / STEP_S));
    };
    function draw(i: number) {
      const ctx = stage.ctx;
      if (drawn === -1) colours = readColours(); // once, and again after a resize or a new scene (a theme change)
      const c = colours;
      const pad = 26;
      const map = { x: (v: number) => pad + v * (W - 2 * pad), y: (v: number) => pad + v * (H - 2 * pad), c };
      ctx.clearRect(0, 0, W, H);
      live.current.current.draw(ctx, i, map);
      drawn = i;
      setStep(i);
    }
    function readColours(): Record<string, string> {
      return {
        ink: stage.css('--ink') || '#1f2937',
        muted: stage.css('--muted') || '#6b7280',
        faint: stage.css('--faint') || '#9ca3af',
        line: stage.css('--line2') || '#d1d5db',
        brand: stage.css('--brand') || '#5b4fd6',
        warn: stage.css('--warn') || '#d97706',
        bad: stage.css('--bad') || '#dc2626',
      };
    }
    if (!stage.reduce) stage.start();
    // A new scene starts from its first step; with reduced motion nothing runs, so its finished frame is drawn now.
    restart.current = () => {
      drawn = -1;
      if (stage.reduce) draw(live.current.current.steps.length - 1);
      else stage.restartClock();
    };
    return () => stage.stop();
  }, []);
  useEffect(() => restart.current(), [current]);

  return (
    <section className="vd-anim" aria-label="How the indexes search, animated">
      <h2>How the indexes search</h2>
      <div className="vd-row vd-anim-controls small">
        {MODES.map(([m, label]) => (
          <button key={m} type="button" className={`btn${m === mode ? ' primary' : ''}`} onClick={() => setMode(m)}>
            {label}
          </button>
        ))}
        {mode === 'ivf' && (
          <label>
            probes{' '}
            <select value={probes} onChange={(e) => setProbes(Number(e.target.value))} aria-label="Probes">
              {[1, 2, 3, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className="btn" onClick={() => setSeed((s) => s + 1)}>
          New question
        </button>
        <button type="button" className="btn" onClick={() => setPaused((p) => !p)}>
          {paused ? 'Play' : 'Pause'}
        </button>
      </div>
      <div ref={wrap} className="vd-anim-stage">
        <canvas ref={canvas} role="img" aria-label={current.steps[shown]} />
      </div>
      <p className="vd-anim-caption" aria-live="polite">
        <span className="muted">
          Step {shown + 1} of {current.steps.length}.
        </span>{' '}
        {current.steps[shown]}
      </p>
    </section>
  );
}
