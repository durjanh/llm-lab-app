import { useEffect, useRef, useState } from 'react';
import { errorText, usd } from '@/lib/format';
import { modelOption, startingModel } from '@/lib/models';
import {
  kernelsService,
  type BoardId,
  type KernelEvent,
  type KernelsInfo,
  type LeaderboardEntry,
  type SizeTiming,
  type Step,
} from '@/services/kernelsService';
import { statusService } from '@/services/statusService';
import './kernels.css';

/* Lab 125: GPU kernels, written by you or by the model, checked at every position and timed on this machine's GPU.
   The workflow Nebius described for its GPU MODE submissions, on four of GPU MODE's beginner boards. */

/** What the harness found for one kernel: compile errors, a wrong position, or each size's timing. */
interface Verdict {
  compile?: string;
  rejected?: string[];
  wrong?: { n: number; position: number; expected: number; got: number; wrong: number };
  sizes: SizeTiming[];
  correct?: boolean;
  score?: number | null;
  error?: string;
}

/** Folds the harness's events into one verdict. */
export function fold(v: Verdict, e: KernelEvent): Verdict {
  switch (e.type) {
    case 'check-compile':
      return e.ok ? v : { ...v, compile: e.message ?? 'It did not compile.' };
    case 'check-rejected':
      return { ...v, rejected: e.problems };
    case 'check-wrong':
      return { ...v, wrong: e };
    case 'check-size':
      return { ...v, sizes: [...v.sizes, e] };
    case 'check-result':
      return { ...v, correct: e.correct, score: e.score };
    case 'check-error':
      return { ...v, error: e.message };
    default:
      return v;
  }
}

function VerdictView({ v }: { v: Verdict }) {
  return (
    <div className="kn-verdict small" aria-live="polite">
      {v.rejected && <p className="kn-bad">Plan rejected: {v.rejected.join(' ')}</p>}
      {v.compile && (
        <>
          <p className="kn-bad">It did not compile:</p>
          <pre className="kn-pre">{v.compile}</pre>
        </>
      )}
      {v.wrong && (
        <p className="kn-bad">
          Wrong at n = {v.wrong.n.toLocaleString('en-GB')}: position {v.wrong.position} should be {v.wrong.expected} but
          was {v.wrong.got} ({v.wrong.wrong.toLocaleString('en-GB')} positions wrong).
        </p>
      )}
      {v.error && <p className="kn-bad">{v.error}</p>}
      {v.sizes.length > 0 && (
        <table className="t small">
          <thead>
            <tr>
              <th>n</th>
              <th>This kernel</th>
              <th>PyTorch</th>
              <th>Speed-up</th>
            </tr>
          </thead>
          <tbody>
            {v.sizes.map((s) => (
              <tr key={s.n}>
                <td className="mono">{s.n.toLocaleString('en-GB')}</td>
                <td className="mono">{s.us} µs</td>
                <td className="mono">{s.reference_us} µs</td>
                <td className="mono">{s.speedup}×</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {v.correct && (
        <p>
          <b>Correct at every position.</b> Score {v.score}× PyTorch (geometric mean over the sizes).
        </p>
      )}
    </div>
  );
}

interface Attempt {
  attempt: number;
  explanation: string;
  source: string;
  plan: Step[];
  verdict: Verdict;
  feedback?: string;
}

export default function KernelsPage() {
  const [info, setInfo] = useState<KernelsInfo | null>(null);
  const [error, setError] = useState('');
  const [board, setBoard] = useState<BoardId>('prefixsum');
  const [source, setSource] = useState('');
  const [plan, setPlan] = useState('');
  const [busy, setBusy] = useState<'' | 'check' | 'agent'>('');
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [rounds, setRounds] = useState(3);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [summary, setSummary] = useState('');
  const abort = useRef<AbortController | null>(null);

  const refresh = () =>
    kernelsService
      .info()
      .then(setInfo)
      .catch((e) => setError(errorText(e)));

  useEffect(() => {
    Promise.all([kernelsService.info(), statusService.status()])
      .then(([i, s]) => {
        setInfo(i);
        const offered = s.claude_models?.length ? s.claude_models : s.models || [];
        setModels(offered);
        setModel(startingModel(s.default_model, offered));
      })
      .catch((e) => setError(errorText(e)));
    return () => abort.current?.abort();
  }, []);

  const spec = info?.boards.find((b) => b.id === board);
  const leaders: LeaderboardEntry[] = info?.leaderboard[board] ?? [];
  useEffect(() => {
    if (!spec) return;
    setSource(spec.starter.source);
    setPlan(JSON.stringify(spec.starter.plan, null, 1));
    setVerdict(null);
    setAttempts([]);
    setSummary('');
  }, [spec?.id]);

  async function stream(kind: 'check' | 'agent', go: (signal: AbortSignal) => Promise<void>) {
    setError('');
    setBusy(kind);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await go(controller.signal);
      await refresh();
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  function check() {
    let steps: Step[];
    try {
      steps = JSON.parse(plan);
    } catch {
      setError('The plan is not valid JSON: a list of {"kernel", "threads", "group"}.');
      return;
    }
    setVerdict({ sizes: [] });
    void stream('check', (signal) =>
      kernelsService.check(
        { board, source, plan: steps },
        (e) => {
          if (e.type === 'error') setError(e.message);
          else setVerdict((v) => fold(v ?? { sizes: [] }, e));
        },
        signal,
      ),
    );
  }

  function agent() {
    setAttempts([]);
    setSummary('');
    void stream('agent', (signal) =>
      kernelsService.agent(
        { board, rounds, model },
        (e) => {
          if (e.type === 'candidate')
            setAttempts((a) => [
              ...a,
              {
                attempt: e.attempt,
                explanation: e.explanation,
                source: e.source,
                plan: e.plan,
                verdict: { sizes: [] },
              },
            ]);
          else if (e.type === 'verdict')
            setAttempts((a) => a.map((t) => (t.attempt === e.attempt ? { ...t, feedback: e.feedback } : t)));
          else if (e.type.startsWith('check-'))
            setAttempts((a) => a.map((t, i) => (i === a.length - 1 ? { ...t, verdict: fold(t.verdict, e) } : t)));
          else if (e.type === 'done')
            setSummary(
              `${e.best ? `Best this run: ${e.best}× PyTorch.` : 'No correct kernel this run.'} ${rounds} rounds on ${modelOption(e.model ?? model)}, ${usd(e.cost_usd ?? 0)}.`,
            );
          else if (e.type === 'error') setError(e.message);
        },
        signal,
      ),
    );
  }

  function load(entry: LeaderboardEntry) {
    setSource(entry.source);
    setPlan(JSON.stringify(entry.plan, null, 1));
    setVerdict(null);
  }

  return (
    <main className="page-kernels">
      <div className="kicker">Building · GPU kernels</div>
      <h1>GPU kernels, written by an agent and checked on your GPU</h1>
      <p className="lede">
        A kernel is the code one GPU operation runs on thousands of threads at once. Teams now let agents write
        candidates and keep only what a fixed harness proves correct and fast, as Nebius did for four first places on
        GPU MODE’s B200 leaderboards. Here the same loop runs on four of those boards, on your Mac’s GPU, in Metal.
      </p>
      {error && <p className="kn-bad small">{error}</p>}
      {info && !info.ready && (
        <p className="small">
          The harness needs PyTorch, from the LoRA environment. From the repo root run <code>{info.setup}</code>.
        </p>
      )}

      <div className="kn-boards" role="tablist" aria-label="Boards">
        {info?.boards.map((b) => (
          <button
            key={b.id}
            role="tab"
            aria-selected={b.id === board}
            className={`kn-board${b.id === board ? ' on' : ''}`}
            onClick={() => setBoard(b.id)}
            disabled={!!busy}
          >
            <b>{b.title}</b>
            <span className="small">{b.pattern}</span>
            <span className="small muted">
              {info.leaderboard[b.id]?.[0] ? `best ${info.leaderboard[b.id]![0].score}×` : 'no kernel yet'}
            </span>
          </button>
        ))}
      </div>

      {spec && (
        <>
          <section className="card kn-step">
            <h2>01 Define the operation</h2>
            <p>{spec.operation}</p>
            <ul className="small kn-facts">
              <li>
                <b>Input:</b> {spec.input}
              </li>
              <li>
                <b>Output:</b> {spec.output}
              </li>
              <li>
                <b>Sizes:</b> {spec.sizes.map((n) => n.toLocaleString('en-GB')).join(', ')}
              </li>
              <li>
                <b>Checked:</b> {spec.check}
              </li>
              <li>
                <b>Scored:</b> PyTorch’s time divided by the kernel’s, at each size, run in turn on the same GPU; the
                geometric mean over the sizes.
              </li>
            </ul>
            <p className="small muted">
              Every kernel takes the same four buffers: the input, the output, n, and a scratch buffer of n + 4,096
              elements. The plan lists the kernels to run in order, each with its thread count (an expression in n) and
              its threadgroup size. A kernel is only Metal source: it can read and write those buffers and nothing else,
              and the harness runs it in a separate process with a time limit.
            </p>
          </section>

          <section className="card kn-step">
            <h2>02 Generate candidates</h2>
            <p className="small">
              The model is given the board, the kernel to beat and the rules. Each round it writes Metal source and a
              plan; the harness compiles, checks and times it; and the model reads what was found (a compile error, the
              first wrong position, or the timings) before the next try. Each round is a paid model call.
            </p>
            <div className="kn-row">
              <label>
                Model{' '}
                <select value={model} onChange={(e) => setModel(e.target.value)} disabled={!!busy}>
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {modelOption(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Rounds{' '}
                <select value={rounds} onChange={(e) => setRounds(Number(e.target.value))} disabled={!!busy}>
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn primary" onClick={agent} disabled={!!busy || !info?.ready || !model}>
                {busy === 'agent' ? 'Writing and checking…' : 'Ask the model for a faster kernel'}
              </button>
              {busy && (
                <button className="btn" onClick={() => void kernelsService.cancel().then(() => abort.current?.abort())}>
                  Cancel
                </button>
              )}
            </div>
            {attempts.map((a) => (
              <div key={a.attempt} className="kn-attempt">
                <h3>Round {a.attempt}</h3>
                <p className="small">{a.explanation}</p>
                {a.source && (
                  <details>
                    <summary className="small">Source and plan</summary>
                    <pre className="kn-pre">{a.source}</pre>
                    <pre className="kn-pre">{JSON.stringify(a.plan)}</pre>
                  </details>
                )}
                <VerdictView v={a.verdict} />
                {a.feedback && <p className="small muted">Told the model: {a.feedback}</p>}
              </div>
            ))}
            {summary && <p className="small">{summary}</p>}
          </section>

          <section className="card kn-step">
            <h2>03 Check and submit</h2>
            <p className="small">
              Write or edit a kernel yourself and check it on this GPU. Checking is free. Correct kernels join the
              board’s leaderboard, fastest first.
            </p>
            <label className="kn-field">
              Metal source
              <textarea
                className="kn-code"
                rows={14}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                spellCheck={false}
              />
            </label>
            <label className="kn-field">
              Plan
              <textarea
                className="kn-code"
                rows={4}
                value={plan}
                onChange={(e) => setPlan(e.target.value)}
                spellCheck={false}
              />
            </label>
            <div className="kn-row">
              <button className="btn primary" onClick={check} disabled={!!busy || !info?.ready}>
                {busy === 'check' ? 'Checking…' : 'Check on this GPU'}
              </button>
              <button
                className="lr-link small"
                onClick={() => {
                  setSource(spec.starter.source);
                  setPlan(JSON.stringify(spec.starter.plan, null, 1));
                }}
                disabled={!!busy}
              >
                back to the starter
              </button>
            </div>
            {verdict && <VerdictView v={verdict} />}
            <h3>Leaderboard: {spec.title}</h3>
            {leaders.length === 0 ? (
              <p className="small muted">No correct kernel yet.</p>
            ) : (
              <table className="t small">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Score</th>
                    <th>By</th>
                    <th>Largest size</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {leaders.map((e, i) => (
                    <tr key={i}>
                      <td className="mono">{i + 1}</td>
                      <td className="mono">{e.score}×</td>
                      <td>{e.by === 'you' ? 'you' : modelOption(e.by)}</td>
                      <td className="mono">{e.sizes.at(-1) ? `${e.sizes.at(-1)!.us} µs` : '–'}</td>
                      <td>
                        <button className="lr-link small" onClick={() => load(e)} disabled={!!busy}>
                          load
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}

      <h2>How the four patterns go fast</h2>
      <ul className="kn-facts">
        <li>
          <b>VectorSum (reduction):</b> each SIMD group of 32 sums with simd_sum, each threadgroup combines its groups,
          and a second dispatch (or an atomic add) combines the threadgroups. Memory bandwidth sets the limit.
        </li>
        <li>
          <b>PrefixSum (scan):</b> scan within each SIMD group and threadgroup, then each block needs the totals of the
          blocks before it. NVIDIA kernels pass them along in one pass (decoupled look-back); Apple GPUs do not promise
          that threadgroups run together, so a reduce-then-scan in two or three dispatches is the safe design.
        </li>
        <li>
          <b>Grayscale (per-pixel):</b> pure memory traffic. Read wider (several pixels a thread), keep neighbouring
          threads on neighbouring pixels, and let the GPU hide the waiting.
        </li>
        <li>
          <b>Histogram (counting into bins):</b> threads collide on the hot bins. Give each threadgroup its own 256 bins
          in threadgroup memory, count there, then add each group’s bins to the total once.
        </li>
      </ul>
    </main>
  );
}
