import { useEffect, useRef, useState } from 'react';
import { errorText } from '@/lib/format';
import {
  quantBenchService,
  type BenchEvent,
  type BenchInfo,
  type BenchModel,
  type Layer,
  type Precision,
  type Recipe,
  type RecipeResult,
  type ShapePoint,
} from '@/services/quantBenchService';
import QuartetFigure from '../lora/QuartetFigure';
import { ticks } from '../lora/ThroughputCurve';
import './quantisation.css';

/* Lab 124: serving in four bits, measured on this machine. The recipes behind Nebius's VR-SparseQuant results,
   scored by WikiText-2 perplexity on open models, and one projection timed at every call shape on this GPU. */

export const RECIPE_NAMES: Record<Recipe, string> = {
  bf16: 'BF16 (as published)',
  w4a16: 'W4A16: FP4 weights',
  w4a4: 'Dense W4A4: FP4 weights and activations (groups of 16)',
  'vr-sparsequant': 'VR-SparseQuant: groups of 32, smoothing, two sparse streams',
};

/** Nebius's published results, from the VR-SparseQuant slides at their December 2026 summit (manuscript Table 2). */
const PUBLISHED = {
  perplexity: [
    { model: 'Qwen3.5-4B', dense: 8.82, vrsq: 8.54 },
    { model: 'Nemotron-3-Nano', dense: 5.75, vrsq: 5.58 },
  ],
  aime: [
    { model: 'Qwen3.5-4B', bf16: 84.6, w4a16: 74.2, w4a4: 63.3, vrsq: 76.5 },
    { model: 'Nemotron-3-Nano 30B-A3B', bf16: 90.4, w4a16: 87.3, w4a4: 83.5, vrsq: 87.9 },
  ],
};

const DTYPE_COLOURS: Record<Precision, string> = { float32: 'var(--s1)', bfloat16: 'var(--s2)', float16: 'var(--s3)' };

/** Perplexity per recipe as horizontal bars, the full-precision bar first, with each bar's rise over it. */
function PerplexityBars({ results }: { results: RecipeResult[] }) {
  const max = Math.max(...results.map((r) => r.perplexity));
  const base = results.find((r) => r.recipe === 'bf16')?.perplexity;
  return (
    <div className="qz-bars" role="img" aria-label="WikiText-2 perplexity for each recipe; lower is better">
      {results.map((r) => (
        <div key={r.recipe} className="qz-bar">
          <span className="small">{RECIPE_NAMES[r.recipe]}</span>
          <div className="qz-track">
            <i
              className={r.recipe === 'vr-sparsequant' ? 'vrsq' : undefined}
              style={{ width: `${(r.perplexity / max) * 100}%` }}
              title={`${RECIPE_NAMES[r.recipe]}: perplexity ${r.perplexity}`}
            />
          </div>
          <b className="mono">
            {r.perplexity.toFixed(2)}
            {base && r.recipe !== 'bf16' && (
              <span className="muted"> (+{(((r.perplexity - base) / base) * 100).toFixed(0)}%)</span>
            )}
          </b>
        </div>
      ))}
    </div>
  );
}

const W = 640;
const H = 280;
const PAD = { l: 56, r: 16, t: 12, b: 40 };

/** Useful TFLOP/s against tokens per call (a log scale), one line per precision: the GPU's roofline. */
export function ShapeChart({ points }: { points: ShapePoint[] }) {
  const [hover, setHover] = useState<ShapePoint | null>(null);
  if (points.length === 0) return null;
  const tokens = [...new Set(points.map((p) => p.tokens))].sort((a, b) => a - b);
  const lo = Math.log2(tokens[0]);
  const hi = Math.max(lo + 1, Math.log2(tokens.at(-1)!));
  const yt = ticks(Math.max(...points.map((p) => p.tflops)) * 1.08);
  const x = (t: number) => PAD.l + ((Math.log2(t) - lo) / (hi - lo)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - (v / yt.at(-1)!) * (H - PAD.t - PAD.b);
  const dtypes = [...new Set(points.map((p) => p.dtype))];
  return (
    <div className="qz-chart">
      <ul className="qz-legend small" aria-label="Precisions">
        {dtypes.map((d) => (
          <li key={d}>
            <i style={{ background: DTYPE_COLOURS[d] }} />
            {d}
          </li>
        ))}
      </ul>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Useful TFLOP/s against tokens per call, one line per precision"
        onMouseLeave={() => setHover(null)}
      >
        {yt.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {tokens.map((t) => (
          <text key={t} x={x(t)} y={H - PAD.b + 16} textAnchor="middle">
            {t >= 1024 ? `${t / 1024}K` : t}
          </text>
        ))}
        <text x={(PAD.l + W - PAD.r) / 2} y={H - 4} textAnchor="middle" className="axis">
          Tokens per call (log scale)
        </text>
        <text
          x={14}
          y={(PAD.t + H - PAD.b) / 2}
          textAnchor="middle"
          className="axis"
          transform={`rotate(-90 14 ${(PAD.t + H - PAD.b) / 2})`}
        >
          Useful TFLOP/s
        </text>
        {dtypes.map((d) => {
          const line = points.filter((p) => p.dtype === d).sort((a, b) => a.tokens - b.tokens);
          return (
            <g key={d} style={{ color: DTYPE_COLOURS[d] }}>
              <polyline className="curve" points={line.map((p) => `${x(p.tokens)},${y(p.tflops)}`).join(' ')} />
              {line.map((p) => (
                <g key={p.tokens}>
                  <circle cx={x(p.tokens)} cy={y(p.tflops)} r={4} className="dot" />
                  <circle
                    cx={x(p.tokens)}
                    cy={y(p.tflops)}
                    r={11}
                    className="hit"
                    data-testid={`shape-${d}-${p.tokens}`}
                    onMouseEnter={() => setHover(p)}
                  />
                </g>
              ))}
            </g>
          );
        })}
      </svg>
      {hover && (
        <div
          className="qz-tip small"
          role="status"
          style={{ left: `${(x(hover.tokens) / W) * 100}%`, top: `${(y(hover.tflops) / H) * 100}%` }}
        >
          <b>{hover.dtype}</b>, {hover.tokens.toLocaleString('en-GB')} tokens a call: {hover.us} µs, {hover.tflops}{' '}
          TFLOP/s, {hover.gbps} GB/s
        </div>
      )}
    </div>
  );
}

export default function QuantisationPage() {
  const [info, setInfo] = useState<BenchInfo | null>(null);
  const [error, setError] = useState('');
  const [model, setModel] = useState<BenchModel>('smollm2-135m');
  const [recipes, setRecipes] = useState<Recipe[]>(['bf16', 'w4a16', 'w4a4', 'vr-sparsequant']);
  const [tokens, setTokens] = useState(16384);
  const [layer, setLayer] = useState<Layer>('down_proj');
  const [dtypes, setDtypes] = useState<Precision[]>(['float32', 'bfloat16']);
  const [running, setRunning] = useState<'' | 'perplexity' | 'shapes'>('');
  const [progress, setProgress] = useState('');
  const [results, setResults] = useState<RecipeResult[]>([]);
  const [points, setPoints] = useState<ShapePoint[]>([]);
  const [shapeOf, setShapeOf] = useState('');
  const abort = useRef<AbortController | null>(null);

  const refresh = () =>
    quantBenchService
      .info()
      .then(setInfo)
      .catch((e) => setError(errorText(e)));
  useEffect(() => {
    void refresh();
    return () => abort.current?.abort();
  }, []);

  const chosen = info?.models.find((m) => m.id === model);
  const onEvent = (e: BenchEvent) => {
    if (e.type === 'progress') setProgress(e.step);
    else if (e.type === 'recipe') setResults((r) => [...r, e]);
    else if (e.type === 'point') setPoints((p) => [...p, e]);
    else if (e.type === 'setup' && e.layer) setShapeOf(`${e.layer} (${e.in_features} → ${e.out_features})`);
    else if (e.type === 'error') setError(e.message);
    else if (e.type === 'done') setProgress('');
  };

  async function run(kind: 'perplexity' | 'shapes') {
    setError('');
    setProgress('Starting');
    setRunning(kind);
    if (kind === 'perplexity') setResults([]);
    else setPoints([]);
    const controller = new AbortController();
    abort.current = controller;
    try {
      if (kind === 'perplexity')
        await quantBenchService.perplexity({ model, recipes, tokens }, onEvent, controller.signal);
      else await quantBenchService.shapes({ model, layer, dtypes }, onEvent, controller.signal);
      await refresh();
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      setRunning('');
      setProgress('');
    }
  }

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <main className="page-quantisation">
      <div className="kicker">Building · Serving in four bits</div>
      <h1>Serving in four bits: what it costs, and where the time goes</h1>
      <p className="lede">
        Serving engines store weights, and now activations, in 4-bit floats: half the bytes of FP8, so up to twice the
        tokens from the same GPU. This page measures the cost on open models on your machine: the quality each format
        loses, with the recipes from Nebius’s VR-SparseQuant work, and how one projection’s speed depends on how many
        tokens it multiplies at once.
      </p>
      {error && <p className="qz-bad small">{error}</p>}
      {info && !info.ready && (
        <p className="small">
          The LoRA environment is not installed. From the repo root run <code>{info.setup}</code>.
        </p>
      )}

      <section className="card qz-step">
        <h2>1. Four ways to store eight activations</h2>
        <p className="small">
          A 4-bit float (E2M1) holds only eight magnitudes, so values share a scale in small groups. Sparse formats keep
          two of every four values and skip the rest. VR-SparseQuant keeps two sparse streams on two grids, so every
          group of four gets four 4-bit values where rounding error is largest.
        </p>
        <QuartetFigure />
      </section>

      <section className="card qz-step">
        <h2>2. The recipes, scored</h2>
        <p className="small">
          Each recipe rounds the model’s values as its format would, then the model reads the WikiText-2 test set and
          perplexity measures how surprised it is by each next token (lower is better). The formats are simulated: Apple
          GPUs have no 4-bit arithmetic, so this measures quality, not speed. VR-SparseQuant here is our reading of
          Nebius’s slides: weights in groups of 32 after smoothing (SmoothQuant, which moves activation outliers into
          the weights), activations as two sparse streams, and the fine grid p chosen per layer from calibration text
          the score never reads.
        </p>
        <div className="qz-form">
          <label>
            Model
            <select value={model} onChange={(e) => setModel(e.target.value as BenchModel)} disabled={!!running}>
              {info?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.on_disk ? '' : ', downloads first'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tokens scored
            <select value={tokens} onChange={(e) => setTokens(Number(e.target.value))} disabled={!!running}>
              {[8192, 16384, 32768].map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString('en-GB')}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="qz-checks">
            <legend>Recipes</legend>
            {(Object.keys(RECIPE_NAMES) as Recipe[]).map((r) => (
              <label key={r}>
                <input type="checkbox" checked={recipes.includes(r)} onChange={() => setRecipes(toggle(recipes, r))} />{' '}
                {r}
              </label>
            ))}
          </fieldset>
        </div>
        {chosen && !chosen.on_disk && (
          <p className="small muted">
            {chosen.repo} is not on this machine yet: the first run downloads it from Hugging Face into
            generated/lora/models/.
          </p>
        )}
        <div className="qz-row">
          <button
            className="btn primary"
            onClick={() => void run('perplexity')}
            disabled={!!running || !info?.ready || recipes.length === 0}
          >
            {running === 'perplexity' ? 'Measuring…' : 'Measure perplexity'}
          </button>
          {running && (
            <button className="btn" onClick={() => void quantBenchService.cancel().then(() => abort.current?.abort())}>
              Cancel
            </button>
          )}
          {progress && (
            <span className="small" aria-live="polite">
              {progress}
            </span>
          )}
        </div>
        {results.length > 0 && (
          <>
            <PerplexityBars results={results} />
            <div className="table-wrap">
              <table className="t small">
                <thead>
                  <tr>
                    <th>Recipe</th>
                    <th>Perplexity</th>
                    <th>Tokens</th>
                    <th>Time</th>
                    <th>p chosen (layers)</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.recipe}>
                      <td>{RECIPE_NAMES[r.recipe]}</td>
                      <td className="mono">{r.perplexity}</td>
                      <td className="mono">{r.tokens.toLocaleString('en-GB')}</td>
                      <td className="mono">{r.seconds} s</td>
                      <td className="mono">
                        {r.p_chosen
                          ? Object.entries(r.p_chosen)
                              .map(([p, n]) => `${p}: ${n}`)
                              .join(', ')
                          : '–'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <h3>What Nebius published</h3>
        <p className="small">
          From the slides of their December 2026 summit workshop with NVIDIA (VR-SparseQuant manuscript, Table 2). Same
          weights in both perplexity runs; only the activations change. AIME2026 is a hard maths test, averaged over 16
          runs; the dense W4A4 there uses groups of 16, VR-SparseQuant groups of 32 with smoothing.
        </p>
        <div className="qz-two">
          <table className="t small">
            <thead>
              <tr>
                <th>WikiText-2 perplexity</th>
                <th>Dense FP4</th>
                <th>VR-SparseQuant</th>
              </tr>
            </thead>
            <tbody>
              {PUBLISHED.perplexity.map((r) => (
                <tr key={r.model}>
                  <td>{r.model}</td>
                  <td className="mono">{r.dense}</td>
                  <td className="mono">
                    <b>{r.vrsq}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="t small">
            <thead>
              <tr>
                <th>AIME2026 accuracy (%)</th>
                <th>BF16</th>
                <th>W4A16</th>
                <th>Dense W4A4</th>
                <th>VR-SparseQuant</th>
              </tr>
            </thead>
            <tbody>
              {PUBLISHED.aime.map((r) => (
                <tr key={r.model}>
                  <td>{r.model}</td>
                  <td className="mono">{r.bf16}</td>
                  <td className="mono">{r.w4a16}</td>
                  <td className="mono">{r.w4a4}</td>
                  <td className="mono">
                    <b>{r.vrsq}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card qz-step">
        <h2>3. Where the time goes: call shape on your GPU</h2>
        <p className="small">
          One projection’s weights, multiplied by 1 to 32,768 tokens at once. Decoding sends one token per user, so a
          call holds as many tokens as there are users; a long prompt’s prefill sends thousands. With few tokens the GPU
          spends its time reading the weights and starting the work, and does little arithmetic: speed is set by memory.
          With many, the arithmetic dominates and the line flattens at the most the GPU can do. Nebius’s Kimi
          measurements on Rubin show the same two regimes, and why a format can win one and lose the other.
        </p>
        <div className="qz-form">
          <label>
            Model
            <select value={model} onChange={(e) => setModel(e.target.value as BenchModel)} disabled={!!running}>
              {info?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.on_disk ? '' : ', downloads first'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Layer
            <select value={layer} onChange={(e) => setLayer(e.target.value as Layer)} disabled={!!running}>
              {(info?.layers ?? ['down_proj']).map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="qz-checks">
            <legend>Precisions</legend>
            {(['float32', 'bfloat16', 'float16'] as Precision[]).map((d) => (
              <label key={d}>
                <input type="checkbox" checked={dtypes.includes(d)} onChange={() => setDtypes(toggle(dtypes, d))} /> {d}
              </label>
            ))}
          </fieldset>
        </div>
        <div className="qz-row">
          <button
            className="btn primary"
            onClick={() => void run('shapes')}
            disabled={!!running || !info?.ready || dtypes.length === 0}
          >
            {running === 'shapes' ? 'Timing…' : 'Time it'}
          </button>
        </div>
        {shapeOf && <p className="small muted">Timing {shapeOf}.</p>}
        <ShapeChart points={points} />
        {points.length > 0 && (
          <p className="small muted">
            Hover a point for its time per call and the memory bandwidth it reached. Half precision moves half the
            bytes, so it is faster at both ends of the curve.
          </p>
        )}
      </section>
    </main>
  );
}
