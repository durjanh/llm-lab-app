import { useState } from 'react';
import type { ReplaySummary, ServeConfig } from '@/services/loraService';

/** One serving configuration's operating points, one per concurrency level, as a replay measured them. */
export interface Curve {
  key: string;
  label: string;
  points: ReplaySummary[];
}

export const MAX_CURVES = 5; // one per series colour; more would need a colour that means nothing

export const ACTIVATION_NAMES: Record<ServeConfig['activations'], string> = {
  'as-trained': 'as trained',
  fp4: 'dense FP4',
  'paired-4-8': 'paired 4:8 FP4 (Blackwell)',
  'elementwise-2-4': 'elementwise 2:4 FP4, one stream (Rubin)',
  'vr-sparsequant': 'VR-SparseQuant, two streams',
};

/** The number format in the slides' shorthand: W4A4 is 4-bit weights and activations; nothing when unchanged. */
export function formatLabel(c: ServeConfig): string {
  if (c.weights === 'as-trained' && c.activations === 'as-trained') return '';
  const a = c.activations === 'as-trained' ? '16' : '4';
  const how = {
    'as-trained': '',
    fp4: '',
    'paired-4-8': ' paired 4:8',
    'elementwise-2-4': ' 2:4',
    'vr-sparsequant': ` VR-SQ p ${c.p}`,
  };
  return `W${c.weights === 'fp4' ? 4 : 16}A${a}${how[c.activations]}`;
}

export const configLabel = (c: ServeConfig) =>
  [
    c.device === 'gpu' ? 'GPU' : 'CPU',
    c.dtype,
    formatLabel(c),
    `batch ≤ ${c.max_batch}`,
    `KV ${c.kv_cache === 'full' ? 'on' : 'off'}`,
  ]
    .filter(Boolean)
    .join(' · ');

export const configKey = (c: ServeConfig) =>
  [
    c.device,
    c.dtype,
    c.max_batch,
    c.kv_cache,
    c.weights,
    c.activations,
    c.activations === 'vr-sparsequant' ? c.p : '',
  ].join('/');

/** Adds a level's result to its configuration's curve, replacing an earlier run of the same level. */
export function addPoint(curves: Curve[], s: ReplaySummary): Curve[] {
  const key = configKey(s.config);
  const found = curves.find((c) => c.key === key);
  if (!found) return [...curves, { key, label: configLabel(s.config), points: [s] }];
  return curves.map((c) =>
    c.key === key ? { ...c, points: [...c.points.filter((p) => p.concurrency !== s.concurrency), s] } : c,
  );
}

/** Round steps for an axis from 0 to at least `max`: 1, 2 or 5 times a power of ten. */
export function ticks(max: number, count = 5): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!;
  const out = [];
  for (let v = 0; v <= max + step * 0.999; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const W = 640;
const H = 300;
const PAD = { l: 64, r: 20, t: 16, b: 44 };

/**
 * Total throughput against P90 interactivity, one line per serving configuration, as the AgentX charts draw it:
 * each point is one concurrency level. Up is more tokens for everyone; right is faster for one user.
 */
export function ThroughputCurve({ curves }: { curves: Curve[] }) {
  const [hover, setHover] = useState<{ curve: number; point: ReplaySummary } | null>(null);
  const plotted = curves.map((c) => ({
    ...c,
    points: c.points
      .filter((p) => p.interactivity_p90 !== null && p.tok_s_total !== null)
      .sort((a, b) => a.concurrency - b.concurrency),
  }));
  const all = plotted.flatMap((c) => c.points);
  if (all.length === 0) return null;
  // A little room past the largest value, so no point sits on the frame.
  const xt = ticks(Math.max(...all.map((p) => p.interactivity_p90!)) * 1.08, 6);
  const yt = ticks(Math.max(...all.map((p) => p.tok_s_total!)) * 1.08);
  const x = (v: number) => PAD.l + (v / xt.at(-1)!) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - (v / yt.at(-1)!) * (H - PAD.t - PAD.b);
  const newest = plotted.length - 1;

  return (
    <div className="lr-curve">
      <ul className="lr-legend small" aria-label="Serving configurations">
        {plotted.map((c, i) => (
          <li key={c.key}>
            <i style={{ background: `var(--s${i + 1})` }} />
            {c.label}
          </li>
        ))}
      </ul>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Total throughput against P90 interactivity for each serving configuration, one point per concurrency level"
        onMouseLeave={() => setHover(null)}
      >
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end">
              {v.toLocaleString('en-GB')}
            </text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={`x${v}`} x={x(v)} y={H - PAD.b + 18} textAnchor="middle">
            {v}
          </text>
        ))}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 6} textAnchor="middle" className="axis">
          P90 interactivity: tokens a second for one user, after the first
        </text>
        <text
          x={14}
          y={(PAD.t + H - PAD.b) / 2}
          textAnchor="middle"
          className="axis"
          transform={`rotate(-90 14 ${(PAD.t + H - PAD.b) / 2})`}
        >
          Total tokens a second
        </text>
        {plotted.map((c, i) => (
          <g key={c.key} style={{ color: `var(--s${i + 1})` }}>
            <polyline
              className="curve"
              points={c.points.map((p) => `${x(p.interactivity_p90!)},${y(p.tok_s_total!)}`).join(' ')}
            />
            {c.points.map((p) => (
              <g key={p.concurrency}>
                <circle cx={x(p.interactivity_p90!)} cy={y(p.tok_s_total!)} r={4.5} className="dot" />
                {i === newest && (
                  <text
                    x={x(p.interactivity_p90!) + (x(p.interactivity_p90!) > W * 0.8 ? -8 : 8)}
                    y={y(p.tok_s_total!) - 8}
                    textAnchor={x(p.interactivity_p90!) > W * 0.8 ? 'end' : 'start'}
                    className="c-label"
                  >
                    C={p.concurrency}
                  </text>
                )}
                <circle
                  cx={x(p.interactivity_p90!)}
                  cy={y(p.tok_s_total!)}
                  r={12}
                  className="hit"
                  data-testid={`point-${i}-${p.concurrency}`}
                  onMouseEnter={() => setHover({ curve: i, point: p })}
                />
              </g>
            ))}
          </g>
        ))}
      </svg>
      {hover && (
        <div
          className="lr-tip small"
          role="status"
          style={{
            left: `${(x(hover.point.interactivity_p90!) / W) * 100}%`,
            top: `${(y(hover.point.tok_s_total!) / H) * 100}%`,
          }}
        >
          <b>{plotted[hover.curve].label}</b>
          <br />
          C={hover.point.concurrency}: {hover.point.interactivity_p90} tokens/s per user,{' '}
          {hover.point.tok_s_total?.toLocaleString('en-GB')} tokens/s in all
          <br />
          first token {hover.point.ttft_p50_ms} ms (median), {Math.round(hover.point.all_fields * 100)}% right
        </div>
      )}
    </div>
  );
}
