import { useEffect, useRef, useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { bytesSI, errorText } from '@/lib/format';
import {
  loraService,
  type LoraAdapter,
  type PackageCheck,
  type PackageEvent,
  type ReplaySummary,
  type ServeChatEvent,
  type ServeConfig,
  type ServeStatus,
} from '@/services/loraService';
import {
  MAX_CURVES,
  ThroughputCurve,
  ACTIVATION_NAMES,
  addPoint,
  configKey,
  configLabel,
  type Curve,
} from './ThroughputCurve';
import QuartetFigure from './QuartetFigure';

const LEVELS = [1, 2, 4, 8, 16, 32];
const BATCHES = [1, 4, 8, 16, 32];
/** The Python an application runs against the endpoint: the OpenAI client, only the base URL and model changed. */
export function snippet(baseUrl: string, model: string, system: string): string {
  return `from openai import OpenAI

client = OpenAI(base_url="${baseUrl}", api_key="local")  # the local endpoint checks no key
SYSTEM = ${JSON.stringify(system)}
stream = client.chat.completions.create(
    model="${model}", stream=True,
    messages=[{"role": "system", "content": SYSTEM},
              {"role": "user", "content": "My kettle arrived cracked. Order NW-12345. Refund please. Ben Jones"}],
)
for chunk in stream:
    if chunk.choices:
        print(chunk.choices[0].delta.content or "", end="", flush=True)
`;
}

function Checks({ checks }: { checks: PackageCheck[] }) {
  return (
    <ul className="lr-checks small">
      {checks.map((c) => (
        <li key={c.name} className={c.ok ? 'ok' : 'no'}>
          <b>
            {c.ok ? '✓' : '✗'} {c.name}
          </b>
          {c.detail && <span>: {c.detail}</span>}
          {c.guards && <span className="muted"> Guards against {c.guards}.</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * From checkpoint to endpoint, in the three steps a serving team takes: package the checkpoint (pins and checks),
 * choose a serving configuration (device, precision, batching, KV cache) and start it, then replay held-out traffic
 * at rising concurrency and measure quality, first-token latency, P90 interactivity and total throughput.
 */
export default function ServeAdapter({ adapters, system }: { adapters: LoraAdapter[]; system: string }) {
  const [status, setStatus] = useState<ServeStatus | null>(null);
  const [error, setError] = useState('');
  const [adapterId, setAdapterId] = useState(adapters[0]?.id ?? '');
  const [packing, setPacking] = useState(false);
  const [packLog, setPackLog] = useState<string[]>([]);
  const [packChecks, setPackChecks] = useState<PackageCheck[]>([]);
  const [config, setConfig] = useState<ServeConfig>({
    device: 'gpu',
    dtype: 'float32',
    max_batch: 16,
    kv_cache: 'full',
    weights: 'as-trained',
    activations: 'as-trained',
    p: 0.5,
  });
  const [starting, setStarting] = useState(false);
  const [email, setEmail] = useState(
    'Hi, my order NW-40417 was a yoga mat but the box had a phone case in it. I would like a refund. Thanks, Isla Reid',
  );
  const [streamed, setStreamed] = useState('');
  const [chatStats, setChatStats] = useState<Extract<ServeChatEvent, { type: 'done' }> | null>(null);
  const [chatting, setChatting] = useState(false);
  const [levels, setLevels] = useState<number[]>([1, 4, 16]);
  const [requests, setRequests] = useState(32);
  const [replaying, setReplaying] = useState(false);
  const [progress, setProgress] = useState('');
  const [curves, setCurves] = useState<Curve[]>([]);
  const [rows, setRows] = useState<ReplaySummary[]>([]);
  const abort = useRef<AbortController | null>(null);

  const refresh = () =>
    loraService
      .serveStatus()
      .then(setStatus)
      .catch((e) => setError(errorText(e)));

  useEffect(() => {
    void refresh();
    return () => abort.current?.abort();
  }, []);
  useEffect(() => {
    if (!adapters.some((a) => a.id === adapterId)) setAdapterId(adapters[0]?.id ?? '');
  }, [adapters, adapterId]);

  const pkg = status?.packages.find((p) => p.adapter_id === adapterId);
  const running = status?.state === 'running';
  const busy = packing || starting || chatting || replaying;
  const curveFull = !curves.some((c) => c.key === configKey(status?.config ?? config)) && curves.length >= MAX_CURVES;

  async function runPackage() {
    setError('');
    setPacking(true);
    setPackLog([]);
    setPackChecks([]);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await loraService.package(
        adapterId,
        (e: PackageEvent) => {
          if (e.type === 'progress') setPackLog((l) => [...l, e.step]);
          else if (e.type === 'file')
            setPackLog((l) => [...l, `Pinned ${e.name} (${bytesSI(e.bytes)}) ${e.sha256.slice(0, 12)}…`]);
          else if (e.type === 'check') setPackChecks((c) => [...c, e]);
          else if (e.type === 'error') setError(e.message);
        },
        controller.signal,
      );
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPacking(false);
    }
  }

  async function start() {
    setError('');
    setStarting(true);
    try {
      setStatus(await loraService.serveStart(adapterId, config));
    } catch (e) {
      setError(errorText(e));
      await refresh();
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    setError('');
    try {
      setStatus(await loraService.serveStop());
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function chat() {
    setError('');
    setChatting(true);
    setStreamed('');
    setChatStats(null);
    try {
      await loraService.serveChat(email, (e) => {
        if (e.type === 'delta') setStreamed((s) => s + e.text);
        else if (e.type === 'done') setChatStats(e);
        else setError(e.message);
      });
    } catch (e) {
      setError(errorText(e));
      await refresh();
    } finally {
      setChatting(false);
    }
  }

  async function replay() {
    setError('');
    setReplaying(true);
    setProgress('');
    const controller = new AbortController();
    abort.current = controller;
    try {
      await loraService.replay(
        requests,
        levels,
        (e) => {
          if (e.type === 'progress') setProgress(e.step);
          else if (e.type === 'request') setProgress(`C=${e.concurrency}: ${e.done} of ${e.of} answered`);
          else if (e.type === 'summary') {
            setCurves((c) => addPoint(c, e));
            setRows((r) => [...r, e]);
          } else if (e.type === 'done') setProgress('');
          else if (e.type === 'error') setError(e.message);
        },
        controller.signal,
      );
      await refresh();
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
      await refresh();
    } finally {
      setReplaying(false);
    }
  }

  const toggleLevel = (n: number) =>
    setLevels((l) => (l.includes(n) ? l.filter((v) => v !== n) : [...l, n].sort((a, b) => a - b)));

  if (adapters.length === 0) return null;

  return (
    <section className="card lr-step lr-serve">
      <h2>6. From checkpoint to endpoint</h2>
      <p className="small">
        A trained adapter is a checkpoint: files in a folder. An application needs an endpoint: an address that takes a
        request and streams back an answer, fast, for many people at once. Three steps get from one to the other.
        Everything runs on this machine, on its GPU, and costs nothing.
      </p>
      <label className="lr-publish-field">
        Adapter{' '}
        <select value={adapterId} onChange={(e) => setAdapterId(e.target.value)} disabled={busy}>
          {adapters.map((a) => (
            <option key={a.id} value={a.id}>
              {a.id.slice(0, 6)} · {a.model_id?.split('/')[1]} · r {a.config.r} · {Math.round(a.after.all_fields * 100)}
              % right
            </option>
          ))}
        </select>
      </label>
      {error && <p className="lr-bad small">{error}</p>}

      <h3>01 Package the checkpoint</h3>
      <p className="small">
        Fold the adapter into the base weights (so it runs at the base model’s speed), save the weights with the
        tokenizer and its chat template, and pin every file by its SHA-256 with the versions of the runtime. The server
        refuses a package whose files no longer match their pins. Then exercise what breaks first in serving: streaming,
        batching and parsing the output.
      </p>
      <button className="btn" onClick={() => void runPackage()} disabled={busy || !status?.ready}>
        {packing ? 'Packaging…' : pkg ? 'Package again' : 'Package'}
      </button>
      {packLog.length > 0 && (
        <ul className="lr-log small">
          {packLog.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {packChecks.length > 0 && <Checks checks={packChecks} />}
      {!packing && packChecks.length === 0 && pkg && (
        <>
          <p className="small">
            Packaged as <code>{pkg.model}</code>: {pkg.files.length} files,{' '}
            {bytesSI(pkg.files.reduce((s, f) => s + f.bytes, 0))}, on{' '}
            {Object.entries(pkg.runtime)
              .map(([k, v]) => `${k} ${v}`)
              .join(', ')}
            .
          </p>
          <Checks checks={pkg.checks} />
        </>
      )}

      <h3>02 Choose a serving configuration</h3>
      <p className="small">
        Precision, parallelism and the cache, for the hardware it runs on. Here one GPU serves the model, so parallelism
        is batching: requests that arrive together are decoded together, because a GPU does many sequences’ work in
        about the time of one. (A model too big for one GPU is also split across several: tensor or pipeline
        parallelism.)
      </p>
      <p className="small">
        Weights and activations can also be stored in 4 bits, as Nebius serves Kimi on Vera Rubin. Here each value is
        rounded as the format would round it, then computed at the chosen precision: Apple GPUs have no 4-bit or sparse
        arithmetic, so this shows what a format costs in quality, not the speed it buys on hardware built for it.
        Weights are rounded once, at load; activations at every layer, as each token passes. FP4 keeps 4 bits a value
        with one scale for every 16. The sparse formats keep two of every four activations: in adjacent pairs on
        Blackwell (6 possible masks per 8 values), each quartet its own two on Rubin (36). VR-SparseQuant adds a second
        sparse stream on a finer grid, so each quartet gets four 4-bit values where the rounding error is largest: our
        reading of the slides from Nebius’s manuscript, not its code. Fusing work to cut each token’s overhead is the
        other half of their changes; here PyTorch’s compiler made decoding no faster, because the KV cache grows every
        token and changes the shapes it compiles for. Serving engines keep a fixed-size cache and replay captured GPU
        work (CUDA graphs) for exactly this reason.
      </p>
      <QuartetFigure />
      <div className="lr-form">
        <label>
          Device
          <select
            value={config.device}
            onChange={(e) => setConfig({ ...config, device: e.target.value as ServeConfig['device'] })}
          >
            <option value="gpu">GPU</option>
            <option value="cpu">CPU</option>
          </select>
        </label>
        <label>
          Precision
          <select
            value={config.dtype}
            onChange={(e) => setConfig({ ...config, dtype: e.target.value as ServeConfig['dtype'] })}
          >
            <option value="float32">float32</option>
            <option value="bfloat16">bfloat16</option>
            <option value="float16" disabled={config.device === 'cpu'}>
              float16
            </option>
          </select>
        </label>
        <label>
          Batch up to
          <select
            value={config.max_batch}
            onChange={(e) => setConfig({ ...config, max_batch: Number(e.target.value) })}
          >
            {BATCHES.map((b) => (
              <option key={b} value={b}>
                {b === 1 ? '1 (no batching)' : b}
              </option>
            ))}
          </select>
        </label>
        <label>
          KV cache
          <select
            value={config.kv_cache}
            onChange={(e) => setConfig({ ...config, kv_cache: e.target.value as ServeConfig['kv_cache'] })}
          >
            <option value="full">on</option>
            <option value="off">off (recompute every token)</option>
          </select>
        </label>
        <label>
          Weights
          <select
            value={config.weights}
            onChange={(e) => setConfig({ ...config, weights: e.target.value as ServeConfig['weights'] })}
          >
            <option value="as-trained">as trained</option>
            <option value="fp4">FP4 (simulated)</option>
          </select>
        </label>
        <label>
          Activations
          <select
            value={config.activations}
            onChange={(e) => setConfig({ ...config, activations: e.target.value as ServeConfig['activations'] })}
          >
            {Object.entries(ACTIVATION_NAMES).map(([value, name]) => (
              <option key={value} value={value}>
                {value === 'as-trained' ? name : `${name} (simulated)`}
              </option>
            ))}
          </select>
        </label>
        {config.activations === 'vr-sparsequant' && (
          <label>
            VR-SparseQuant p
            <select value={config.p} onChange={(e) => setConfig({ ...config, p: Number(e.target.value) })}>
              {[0.25, 0.4, 0.5, 0.85].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="lr-row">
        <button
          className="btn primary"
          onClick={() => void start()}
          disabled={busy || !pkg || (config.device === 'cpu' && config.dtype === 'float16')}
        >
          {starting ? 'Starting…' : running ? 'Restart with this configuration' : 'Start the endpoint'}
        </button>
        {running && (
          <button className="btn" onClick={() => void stop()} disabled={busy}>
            Stop
          </button>
        )}
      </div>
      <p className="small" aria-live="polite">
        {running && status?.config ? (
          <>
            Serving <code>{status.model}</code> at <code>{status.base_url}</code> on {status.device?.toUpperCase()},{' '}
            {configLabel(status.config)}.
            {status.weight_error
              ? ` Rounding moved each layer’s weights by ${(status.weight_error * 100).toFixed(1)}% on average.`
              : ''}{' '}
            Only this machine may call it; a web page cannot.
          </>
        ) : status?.state === 'failed' ? (
          <span className="lr-bad">{status.message}</span>
        ) : status?.message ? (
          status.message
        ) : !pkg ? (
          'Package the adapter first.'
        ) : (
          'Stopped.'
        )}
      </p>
      {running && status?.model && (
        <>
          <p className="small">Any OpenAI-compatible client can call it. In Python, from the lab’s environment:</p>
          <div className="lr-code">
            <pre className="lr-pre">{snippet(status.base_url, status.model, system)}</pre>
            <CopyButton text={snippet(status.base_url, status.model, system)} />
          </div>
          <div className="lr-stream">
            <textarea
              className="lr-textarea"
              rows={3}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-label="Email to send to the endpoint"
            />
            <button className="btn" onClick={() => void chat()} disabled={busy || email.trim().length < 10}>
              {chatting ? 'Streaming…' : 'Stream it'}
            </button>
          </div>
          {(streamed || chatStats) && (
            <div className="lr-out">
              <pre aria-label="Streamed answer">{streamed}</pre>
              {chatStats && (
                <p className="small">
                  First token after {chatStats.ttft_ms} ms, then {chatStats.tok_s ?? '–'} tokens a second;{' '}
                  {chatStats.tokens} tokens written from a {chatStats.prompt_tokens}-token prompt, ended by “
                  {chatStats.finish_reason}”. {chatStats.parsed ? 'It parses as JSON.' : 'It does not parse as JSON.'}
                </p>
              )}
            </div>
          )}
        </>
      )}

      <h3>03 Replay representative traffic</h3>
      <p className="small">
        Send held-out emails at rising concurrency (C requests in flight at once) and measure each level as the AgentX
        benchmark does: <b>P90 interactivity</b>, one over the 90th percentile of each request’s time between tokens, so
        tokens a second for one user after the first token; and <b>total throughput</b>, prompt and generated tokens a
        second across every request. AgentX also divides by the power provisioned, in megawatts; a Mac’s power draw
        needs administrator rights to read, so it is left out here.
      </p>
      <div className="lr-form">
        <label>
          Emails per level
          <select value={requests} onChange={(e) => setRequests(Number(e.target.value))}>
            {[16, 32, 60].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="lr-levels">
          <legend>Concurrency levels</legend>
          {LEVELS.map((n) => (
            <label key={n}>
              <input type="checkbox" checked={levels.includes(n)} onChange={() => toggleLevel(n)} /> C={n}
            </label>
          ))}
        </fieldset>
      </div>
      <div className="lr-row">
        <button
          className="btn primary"
          onClick={() => void replay()}
          disabled={busy || !running || levels.length === 0 || curveFull}
        >
          {replaying ? 'Replaying…' : 'Replay'}
        </button>
        {replaying && (
          <button className="btn" onClick={() => abort.current?.abort()}>
            Cancel
          </button>
        )}
        {rows.length > 0 && !replaying && (
          <button
            className="lr-link small"
            onClick={() => {
              setCurves([]);
              setRows([]);
            }}
          >
            clear results
          </button>
        )}
      </div>
      {curveFull && (
        <p className="small muted">
          The chart holds {MAX_CURVES} configurations, one colour each. Clear the results to compare others.
        </p>
      )}
      {progress && (
        <p className="small" aria-live="polite">
          {progress}
        </p>
      )}
      {curves.length > 0 && (
        <>
          <ThroughputCurve curves={curves} />
          <p className="small muted">
            Read up for more tokens for everyone, right for a faster answer for one person. Batching moves the curve up:
            the GPU’s spare capacity serves more people at once, while each one waits a little longer between tokens.
            Past the batch limit, more requests only queue: throughput stops rising and first tokens wait.
          </p>
          <div className="table-wrap">
            <table className="t small">
              <thead>
                <tr>
                  <th>Configuration</th>
                  <th>C</th>
                  <th>P90 interactivity (tok/s/user)</th>
                  <th>Total tok/s</th>
                  <th>Output tok/s</th>
                  <th>First token p50 / p90</th>
                  <th>Mean batch</th>
                  <th>Every field right</th>
                  <th>Errors</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{configLabel(r.config)}</td>
                    <td className="mono">{r.concurrency}</td>
                    <td className="mono">{r.interactivity_p90 ?? '–'}</td>
                    <td className="mono">{r.tok_s_total?.toLocaleString('en-GB') ?? '–'}</td>
                    <td className="mono">{r.tok_s_output?.toLocaleString('en-GB') ?? '–'}</td>
                    <td className="mono">
                      {r.ttft_p50_ms ?? '–'} / {r.ttft_p90_ms ?? '–'} ms
                    </td>
                    <td className="mono">{r.mean_batch ?? '–'}</td>
                    <td className="mono">{Math.round(r.all_fields * 100)}%</td>
                    <td className="mono">{r.errors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.some((r) => r.config.activations !== 'as-trained') && (
            <p className="small muted">
              Simulated activation formats round every layer’s input as each token passes, extra work the real formats
              do in hardware, so their speeds here measure the simulation, not the format. Compare their accuracy, not
              their speed. FP4 weights are rounded once, at load, so they run at the normal speed.
            </p>
          )}
        </>
      )}
      <p className="small">
        This server batches the simple way: requests that arrive together decode together, and a request that arrives
        meanwhile waits for the whole batch to finish, which is why its first token slows under load. Engines built for
        serving, such as vLLM, SGLang and TensorRT-LLM, add a new request to the running batch at the next token
        (continuous batching), keep the KV cache in pages so memory is not wasted, reuse the cache for prompts that
        start the same way (prefix caching), and guess several tokens at once with a small draft model (speculative
        decoding). They run the same three steps, on many GPUs.
      </p>
    </section>
  );
}
