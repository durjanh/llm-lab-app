import { useEffect, useMemo, useRef, useState } from 'react';
import { bytesSI, errorText, usd } from '@/lib/format';
import { modelOption, startingModel } from '@/lib/models';
import {
  historyCompressionService,
  type AlgorithmId,
  type HistoryInfo,
  type Probed,
} from '@/services/historyCompressionService';
import { quantBenchService, type KvPolicy, type PolicyResult } from '@/services/quantBenchService';
import { statusService } from '@/services/statusService';
import './history-compression.css';

/* Lab 126: compressing chat history, and the caches underneath. Nine ways to shrink what an application sends,
   measured on one scripted conversation (tokens, prompt-cache reuse, cost, and which facts survive), then the KV
   cache inside the model: how much memory a conversation holds, and what compressing it costs, on this GPU. */

/** Tokens sent at each turn, as a small line: one per algorithm, so no colour has to say which. */
export function Sparkline({ values, max }: { values: number[]; max: number }) {
  const w = 120;
  const h = 28;
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * w},${h - (v / max) * (h - 2) - 1}`);
  return (
    <svg
      className="hc-spark"
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`Tokens per turn, up to ${Math.max(...values)}`}
    >
      <polyline points={pts.join(' ')} />
    </svg>
  );
}

/** A model's KV cache per token: keys and values, for every layer and key-value head, at the given bits. */
export const KV_MODELS: { id: string; label: string; perToken: (bits: number) => number }[] = [
  { id: 'smollm2', label: 'SmolLM2 135M (30 layers, 3 KV heads of 64)', perToken: (b) => 2 * 30 * 3 * 64 * (b / 8) },
  {
    id: 'llama70',
    label: 'Llama-3-70B-shaped (80 layers, 8 KV heads of 128)',
    perToken: (b) => 2 * 80 * 8 * 128 * (b / 8),
  },
  {
    id: 'mla',
    label: 'DeepSeek-V3-style latent attention (61 layers, 576 a token)',
    perToken: (b) => 61 * 576 * (b / 8),
  },
];

/** How much higher a perplexity is than the full cache's, as a whole percentage. */
export function rise(value: number, base: number): string {
  const pct = Math.round(((value - base) / base) * 100);
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

const POLICY_NAMES: Record<KvPolicy, string> = {
  full: 'Full cache',
  window: 'Sliding window',
  sinks: 'Attention sinks + window (StreamingLLM)',
  h2o: 'Heavy hitters + recent (H2O)',
  int8: 'Every key and value in 8 bits',
  fp4: 'Every key and value in 4 bits (FP4)',
};

export default function HistoryCompressionPage() {
  const [info, setInfo] = useState<HistoryInfo | null>(null);
  const [error, setError] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [chosen, setChosen] = useState<AlgorithmId[]>(['keep-all', 'truncate', 'rolling-summary', 'retrieval']);
  const [probing, setProbing] = useState(false);
  const [progress, setProgress] = useState('');
  const [probed, setProbed] = useState<Record<string, Probed>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [spent, setSpent] = useState(0);
  const [kvModel, setKvModel] = useState(KV_MODELS[1].id);
  const [context, setContext] = useState(131072);
  const [users, setUsers] = useState(16);
  const [bits, setBits] = useState(16);
  const [policies, setPolicies] = useState<KvPolicy[]>(['full', 'window', 'sinks', 'h2o', 'int8', 'fp4']);
  const [budget, setBudget] = useState(128);
  const [kvRunning, setKvRunning] = useState(false);
  const [kvResults, setKvResults] = useState<PolicyResult[]>([]);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    Promise.all([statusService.status(), historyCompressionService.info()])
      .then(([s, i]) => {
        const offered = s.claude_models?.length ? s.claude_models : s.models || [];
        setModels(offered);
        setModel(startingModel(s.default_model, offered));
        setInfo(i);
      })
      .catch((e) => setError(errorText(e)));
    return () => abort.current?.abort();
  }, []);

  useEffect(() => {
    if (!model || !info || info.model === model) return;
    historyCompressionService
      .info(model)
      .then(setInfo)
      .catch((e) => setError(errorText(e)));
  }, [model]);

  const max = useMemo(
    () => Math.max(1, ...(info?.algorithms.flatMap((a) => a.per_turn.map((t) => t.tokens)) ?? [])),
    [info],
  );
  const kv = KV_MODELS.find((m) => m.id === kvModel)!;
  const perSession = kv.perToken(bits) * context;
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  async function probe() {
    setError('');
    setProbing(true);
    setProbed({});
    setFailed({});
    setSpent(0);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await historyCompressionService.probe(
        { algorithms: chosen, model },
        (e) => {
          if (e.type === 'progress') setProgress(e.step);
          else if (e.type === 'probed') {
            setProbed((p) => ({ ...p, [e.id]: e }));
            setSpent((s) => s + e.cost_usd);
          } else if (e.type === 'algorithm-error') setFailed((f) => ({ ...f, [e.id]: e.message }));
          else if (e.type === 'error') setError(e.message);
        },
        controller.signal,
      );
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      setProbing(false);
      setProgress('');
    }
  }

  async function runKv() {
    setError('');
    setKvRunning(true);
    setKvResults([]);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await quantBenchService.kvcache(
        { policies, tokens: 1024, budget },
        (e) => {
          if (e.type === 'progress') setProgress(e.step);
          else if (e.type === 'policy') setKvResults((r) => [...r, e]);
          else if (e.type === 'error') setError(e.message);
        },
        controller.signal,
      );
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      setKvRunning(false);
      setProgress('');
    }
  }

  const busy = probing || kvRunning;
  const fullPpl = kvResults.find((r) => r.policy === 'full')?.perplexity;
  const maxPpl = Math.max(1, ...kvResults.map((r) => r.perplexity));

  return (
    <main className="page-history-compression">
      <div className="kicker">Building · Context and caching</div>
      <h1>Compressing chat history, and the caches underneath</h1>
      <p className="lede">
        Every call to a model resends the whole conversation, so a long chat costs more with each turn and in the end no
        longer fits. Applications shrink what they send; serving systems cache what the model has already read. Here are
        nine ways to do the first, measured on one conversation, then the caches below them.
      </p>
      {error && <p className="hc-bad small">{error}</p>}

      {info && (
        <>
          <section className="card hc-step">
            <h2>1. One conversation, nine ways to send it</h2>
            <p className="small">
              A support chat of {info.turns} turns ({info.messages} messages, about{' '}
              {info.tokens.toLocaleString('en-GB')} tokens), with long tool results and five facts planted along the
              way, one of them changed later. Each algorithm is run at every turn, as an application would before each
              call. The cache column is the share of each call that starts exactly as the call before did, which a
              prompt cache can reuse. Costs are for the input of all {info.turns} calls on{' '}
              <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)} disabled={busy}>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {modelOption(m)}
                  </option>
                ))}
              </select>
              . Token counts are estimated at four characters a token; summaries and pruning are estimated here and real
              in step 2.
            </p>
            <div className="table-wrap">
              <table className="t small hc-table">
                <thead>
                  <tr>
                    <th>Probe?</th>
                    <th>Algorithm</th>
                    <th>Tokens per turn</th>
                    <th>Last call</th>
                    <th>All {info.turns} calls</th>
                    <th>Cache reuse</th>
                    <th>Cost</th>
                    <th>With caching</th>
                  </tr>
                </thead>
                <tbody>
                  {info.algorithms.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Probe ${a.name}`}
                          checked={chosen.includes(a.id)}
                          onChange={() => setChosen(toggle(chosen, a.id))}
                          disabled={busy}
                        />
                      </td>
                      <td>
                        <b>{a.name}</b>
                        {a.estimated && <span className="muted"> (estimated)</span>}
                        <br />
                        <span className="muted">{a.how}</span>
                      </td>
                      <td>
                        <Sparkline values={a.per_turn.map((t) => t.tokens)} max={max} />
                      </td>
                      <td className="mono">{a.final_tokens.toLocaleString('en-GB')}</td>
                      <td className="mono">{a.total_tokens.toLocaleString('en-GB')}</td>
                      <td className="mono">{Math.round(a.cache_share * 100)}%</td>
                      <td className="mono">{usd(a.cost_usd)}</td>
                      <td className="mono">{usd(a.cost_cached_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small">
              Read the last two columns together. Caching makes keeping everything cheap, because each call starts as
              the last one did. Dropping the oldest messages changes the start of every call, so nothing is reused, and
              when nothing is reused caching costs more than none: writing to a cache costs a quarter more than plain
              input. The cheapest histories are short ones, but short histories forget, as step 2 shows.
            </p>
          </section>

          <section className="card hc-step">
            <h2>2. Which facts survive</h2>
            <p className="small">
              For each algorithm ticked above, the last turn’s history is compressed for real (the summaries written by
              the model, the pruning done by a small model on this machine), and the model answers five questions whose
              answers were planted in the conversation. Code checks each answer. Each algorithm costs one or more model
              calls.
            </p>
            <ol className="small hc-probes">
              {info.probes.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ol>
            <div className="hc-row">
              <button
                className="btn primary"
                onClick={() => void probe()}
                disabled={busy || chosen.length === 0 || !model}
              >
                {probing ? 'Asking…' : `Ask the ${chosen.length} chosen`}
              </button>
              {probing && (
                <button
                  className="btn"
                  onClick={() => void historyCompressionService.cancel().then(() => abort.current?.abort())}
                >
                  Cancel
                </button>
              )}
              {progress && (
                <span className="small" aria-live="polite">
                  {progress}
                </span>
              )}
              {!info.prune_ready && chosen.includes('prune') && (
                <span className="small muted">Pruning needs the LoRA environment (tools/setup-envs.sh lora).</span>
              )}
            </div>
            {(Object.keys(probed).length > 0 || Object.keys(failed).length > 0) && (
              <div className="table-wrap">
                <table className="t small">
                  <thead>
                    <tr>
                      <th>Algorithm</th>
                      {info.probes.map((_, i) => (
                        <th key={i}>Q{i + 1}</th>
                      ))}
                      <th>Right</th>
                      <th>Input tokens</th>
                      <th>Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.algorithms
                      .filter((a) => probed[a.id] || failed[a.id])
                      .map((a) => {
                        const p = probed[a.id];
                        return (
                          <tr key={a.id}>
                            <td>
                              {a.name}
                              {p?.summary && (
                                <details>
                                  <summary className="muted">what was sent instead of the old messages</summary>
                                  <pre className="hc-pre">{p.summary}</pre>
                                </details>
                              )}
                            </td>
                            {p ? (
                              <>
                                {p.correct.map((ok, i) => (
                                  <td key={i} className={ok ? 'hc-ok' : 'hc-no'} title={p.answers[i] || '(no answer)'}>
                                    {ok ? '✓' : '✗'}
                                  </td>
                                ))}
                                <td className="mono">
                                  {p.correct.filter(Boolean).length} of {p.correct.length}
                                </td>
                                <td className="mono">{p.input_tokens?.toLocaleString('en-GB') ?? '–'}</td>
                                <td className="mono">{usd(p.cost_usd)}</td>
                              </>
                            ) : (
                              <td colSpan={info.probes.length + 3} className="hc-bad">
                                {failed[a.id]}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
            {spent > 0 && (
              <p className="small muted">Spent {usd(spent)} on this run. Hover a mark to see the answer.</p>
            )}
          </section>
        </>
      )}

      <section className="card hc-step">
        <h2>3. The caches underneath</h2>
        <h3>Prompt caching: what the provider keeps</h3>
        <p className="small">
          A prompt cache keeps the model’s work on the start of a request, so the next request that starts the same way
          skips it: cheaper (cached tokens cost a tenth or less) and quicker to the first token. Claude caches up to the
          breakpoints a request marks; Azure OpenAI and Nebius cache automatically. Either way only an exact matching
          start is reused, which is why the order of a request and an append-only history matter. The{' '}
          <a href="/prompt-caching">prompt caching page</a> shows it with real calls.
        </p>
        <h3>The KV cache: what the model keeps while it reads</h3>
        <p className="small">
          Inside the model, every token read leaves a key and a value in every layer, so it is not read again. That
          memory grows with every token of every conversation being served, and it is often what limits how many people
          one GPU can serve.
        </p>
        <div className="hc-form">
          <label>
            Model shape
            <select value={kvModel} onChange={(e) => setKvModel(e.target.value)}>
              {KV_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tokens in each conversation
            <select value={context} onChange={(e) => setContext(Number(e.target.value))}>
              {[8192, 32768, 131072, 262144].map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString('en-GB')}
                </option>
              ))}
            </select>
          </label>
          <label>
            Conversations at once
            <select value={users} onChange={(e) => setUsers(Number(e.target.value))}>
              {[1, 16, 64, 256].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Bits per number
            <select value={bits} onChange={(e) => setBits(Number(e.target.value))}>
              {[16, 8, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="hc-kv" aria-live="polite">
          <b>{bytesSI(kv.perToken(bits))}</b> a token, so <b>{bytesSI(perSession)}</b> a conversation and{' '}
          <b>{bytesSI(perSession * users)}</b> for {users} at once.
        </p>
        <p className="small muted">
          The two big shapes show why model design matters as much as compression: latent attention stores one small
          vector a layer instead of a key and a value for every head, about a ninth of the memory. When it still does
          not fit, serving systems move the caches of idle conversations to CPU memory or disk and bring them back when
          the next turn comes, far cheaper than reading a long prompt again.
        </p>

        <h3>Compressing the KV cache, measured on your GPU</h3>
        <p className="small">
          SmolLM2 reads 1,024 tokens of WikiText-2 one at a time, as it reads its own output when it writes, and after
          every step the cache is cut back to the budget or rounded. Perplexity says how much the model lost (lower is
          better). Free: it runs on this machine.
        </p>
        <div className="hc-form">
          <label>
            Budget (tokens kept)
            <select value={budget} onChange={(e) => setBudget(Number(e.target.value))} disabled={busy}>
              {[64, 128, 256, 512].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="hc-checks">
            <legend>Policies</legend>
            {(Object.keys(POLICY_NAMES) as KvPolicy[]).map((p) => (
              <label key={p}>
                <input
                  type="checkbox"
                  checked={policies.includes(p)}
                  onChange={() => setPolicies(toggle(policies, p))}
                />{' '}
                {p}
              </label>
            ))}
          </fieldset>
          <button className="btn primary" onClick={() => void runKv()} disabled={busy || policies.length === 0}>
            {kvRunning ? 'Measuring…' : 'Measure'}
          </button>
        </div>
        {kvResults.length > 0 && (
          <div className="hc-bars" role="img" aria-label="Perplexity for each KV-cache policy; lower is better">
            {kvResults.map((r) => (
              <div key={r.policy} className="hc-bar">
                <span className="small">{POLICY_NAMES[r.policy]}</span>
                <div className="hc-track">
                  <i style={{ width: `${(r.perplexity / maxPpl) * 100}%` }} title={`perplexity ${r.perplexity}`} />
                </div>
                <span className="mono small">
                  {r.perplexity.toFixed(2)}
                  {fullPpl && r.policy !== 'full' ? ` (${rise(r.perplexity, fullPpl)})` : ''}
                  {' · '}
                  {r.kv_mb} MB
                </span>
              </div>
            ))}
          </div>
        )}
        <ul className="small hc-facts">
          <li>
            <b>Sliding window:</b> keep only the newest tokens. Simple, and it fails badly: attention leans heavily on
            the first few tokens of a text whatever they say.
          </li>
          <li>
            <b>Attention sinks (StreamingLLM):</b> keep those first four tokens as well as the window, and most of the
            loss goes away.
          </li>
          <li>
            <b>Heavy hitters (H2O):</b> keep the tokens that have drawn the most attention so far, plus the newest.
          </li>
          <li>
            <b>Rounding the cache to 8 or 4 bits:</b> keep every token in fewer bits. Serving engines offer 8-bit caches
            as a setting; it halves the memory for almost no loss.
          </li>
        </ul>
      </section>
    </main>
  );
}
