import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  evalHarnessService as svc,
  type CaseResult,
  type Check,
  type CheckType,
  type Dataset,
  type DatasetListing,
  type EvalCase,
  type EvalEvent,
  type EvalInfo,
  type RunListing,
  type RunOutcome,
  type Variant,
} from '@/services/evalHarnessService';
import { pct } from '@/lib/format';
import {
  CHECK_TYPES,
  FIELDS,
  blankCheck,
  chance,
  exportDataset,
  mark,
  newCase,
  parseDataset,
  seconds,
  span,
} from './logic';
import './eval-harness.css';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export default function EvalHarnessPage() {
  const [info, setInfo] = useState<EvalInfo | null>(null);
  const [listings, setListings] = useState<DatasetListing[]>([]);
  const [ds, setDs] = useState<Dataset | null>(null);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [judge, setJudge] = useState('');
  const [threshold, setThreshold] = useState(80);
  const [budget, setBudget] = useState(0.5);
  const [baseline, setBaseline] = useState('');
  const [history, setHistory] = useState<RunListing[]>([]);
  const [results, setResults] = useState<CaseResult[]>([]);
  const [outcome, setOutcome] = useState<RunOutcome | null>(null);
  // The cases and variant labels of the run on screen, live or kept; the grid, the count and the spend follow from it.
  const [shown, setShown] = useState<{ cases: EvalCase[]; variants: string[] }>({ cases: [], variants: [] });
  const [open, setOpen] = useState('');
  const [json, setJson] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const stop = useRef<AbortController | null>(null);

  async function load(id: string, m?: string) {
    try {
      const d = await svc.dataset(id);
      setDs(d);
      const model = m ?? variants[0]?.model ?? '';
      setVariants([{ label: 'A', model, system: d.system ?? '' }]);
      setJson(null);
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  async function refresh() {
    const [l, h] = await Promise.all([svc.datasets(), svc.runs()]);
    setListings(l);
    setHistory(h);
  }

  useEffect(() => {
    (async () => {
      try {
        const [i] = await Promise.all([svc.info(), refresh()]);
        setInfo(i);
        setJudge(i.default_model);
        await load('sample-facts', i.default_model);
      } catch (err) {
        setProblem(errorText(err));
      }
    })();
    return () => stop.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const editCase = (i: number, change: Partial<EvalCase>) =>
    setDs((d) => d && { ...d, cases: d.cases.map((c, j) => (j === i ? { ...c, ...change } : c)) });
  const editCheck = (i: number, k: number, change: Partial<Check>) =>
    setDs(
      (d) =>
        d && {
          ...d,
          cases: d.cases.map((c, j) =>
            j === i ? { ...c, checks: c.checks.map((ch, n) => (n === k ? { ...ch, ...change } : ch)) } : c,
          ),
        },
    );
  const editVariant = (i: number, change: Partial<Variant>) =>
    setVariants((vs) => vs.map((v, j) => (j === i ? { ...v, ...change } : v)));

  async function save() {
    if (!ds) return;
    setProblem('');
    try {
      const saved = await svc.saveDataset(ds);
      setDs(saved);
      setNote(`Saved “${saved.name}”.`);
      await refresh();
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  async function remove() {
    if (!ds?.id || ds.builtin) return;
    try {
      await svc.deleteDataset(ds.id);
      await refresh();
      await load('sample-facts');
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  function applyJson() {
    try {
      setDs(parseDataset(json ?? ''));
      setJson(null);
      setProblem('');
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  function onEvent(e: EvalEvent) {
    if (e.type === 'case') setResults((r) => [...r, e.result]);
    else if (e.type === 'done') setOutcome(e);
    else if (e.type === 'error') setProblem(e.message);
  }

  async function run() {
    if (!ds || busy) return;
    const controller = new AbortController();
    stop.current = controller;
    setBusy(true);
    setProblem('');
    setNote('');
    setResults([]);
    setOutcome(null);
    setOpen('');
    setShown({ cases: ds.cases, variants: variants.map((v, i) => v.label.trim() || 'ABC'[i]) });
    try {
      await svc.run(
        {
          dataset: ds,
          variants,
          judge_model: judge,
          threshold: threshold / 100,
          baseline_run_id: baseline,
          budget_usd: budget,
        },
        onEvent,
        controller.signal,
      );
      setHistory(await svc.runs());
    } catch (err) {
      if (!controller.signal.aborted) setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function openRun(id: string) {
    try {
      const r = await svc.runRecord(id);
      setResults(r.results);
      setOutcome(r);
      setShown({ cases: r.dataset.cases, variants: r.variants.map((v) => v.label) });
      setOpen('');
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  const limits = info?.limits;
  const models = info?.models ?? [];
  const usesJudge = !!ds?.cases.some((c) => c.checks.some((ch) => ch.type === 'judge'));
  const cell = (caseId: string, label: string) => results.find((r) => r.case_id === caseId && r.variant === label);
  const openResult = results.find((r) => `${r.case_id}|${r.variant}` === open);
  const planned = shown.cases.length * shown.variants.length;
  const spent = results.reduce((sum, r) => sum + r.cost_usd, 0);

  return (
    <main className="page-eval-harness">
      <div className="kicker">Quality and safety · Eval harness</div>
      <h1>An eval harness: the same tests, every time you change something</h1>
      <p className="lede">
        A prompt or model change that fixes one answer often breaks another. An eval harness runs a fixed set of cases
        on each version, grades every answer the same way, and says what changed since the last run. The{' '}
        <Link to="/evals">Evals lab</Link> teaches the ideas in the browser; this runs them on the lab&apos;s real
        models and keeps every run.
      </p>

      <div className="eh-parts">
        <div className="card">
          <b>Dataset</b>
          <p className="small">Cases: an input and the checks its answer must pass.</p>
        </div>
        <div className="card">
          <b>Graders</b>
          <p className="small">
            Code checks first. A judge model only where code cannot tell, and its reason is shown.
          </p>
        </div>
        <div className="card">
          <b>Variants</b>
          <p className="small">Up to three model and prompt pairs, run side by side on the same cases.</p>
        </div>
        <div className="card">
          <b>Baseline and gate</b>
          <p className="small">Compare with a kept run; fail on a low pass rate, an ungraded case or a regression.</p>
        </div>
      </div>

      {problem && <p className="eh-error">{problem}</p>}
      {note && <p className="small muted">{note}</p>}

      {ds && info && (
        <>
          <h2>1. The dataset</h2>
          <section className="card eh-dataset" aria-label="Dataset">
            <div className="eh-row">
              <label>
                Open{' '}
                <select value={ds.id ?? ''} onChange={(e) => void load(e.target.value)} aria-label="Open a dataset">
                  {!listings.some((l) => l.id === ds.id) && <option value={ds.id ?? ''}>(unsaved)</option>}
                  {listings.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.cases}){l.builtin ? ' · sample' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name <input value={ds.name} maxLength={80} onChange={(e) => setDs({ ...ds, name: e.target.value })} />
              </label>
              <button type="button" className="btn" onClick={() => void save()}>
                {ds.builtin ? 'Save a copy' : 'Save'}
              </button>
              {ds.id && !ds.builtin && (
                <button type="button" className="btn" onClick={() => void remove()}>
                  Delete
                </button>
              )}
              <button type="button" className="btn" onClick={() => setJson(json === null ? exportDataset(ds) : null)}>
                {json === null ? 'As JSON' : 'Close JSON'}
              </button>
            </div>

            {json !== null && (
              <div className="eh-json">
                <textarea
                  rows={10}
                  value={json}
                  aria-label="Dataset as JSON"
                  onChange={(e) => setJson(e.target.value)}
                />
                <p className="small muted">
                  Copy this to keep the dataset in your repo and run it in CI, or paste one in and apply it.
                </p>
                <button type="button" className="btn" onClick={applyJson}>
                  Apply JSON
                </button>
              </div>
            )}

            {ds.cases.map((c, i) => (
              <div className="eh-case" key={i}>
                <div className="eh-row">
                  <input
                    className="eh-id"
                    value={c.id}
                    maxLength={40}
                    aria-label={`Case ${i + 1} id`}
                    onChange={(e) => editCase(i, { id: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setDs({ ...ds, cases: ds.cases.filter((_, j) => j !== i) })}
                  >
                    Remove case
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={c.input}
                  maxLength={4000}
                  aria-label={`Case ${c.id} input`}
                  onChange={(e) => editCase(i, { input: e.target.value })}
                />
                {c.checks.map((ch, k) => (
                  <div className="eh-check" key={k}>
                    <select
                      value={ch.type}
                      aria-label={`Case ${c.id} check ${k + 1} type`}
                      title={info.check_types[ch.type]}
                      onChange={(e) => editCheck(i, k, { type: e.target.value as CheckType })}
                    >
                      {CHECK_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    {FIELDS[ch.type].path && (
                      <input
                        placeholder="Path, such as a.b.0"
                        value={ch.path ?? ''}
                        aria-label={`Case ${c.id} check ${k + 1} path`}
                        onChange={(e) => editCheck(i, k, { path: e.target.value })}
                      />
                    )}
                    <input
                      className="eh-value"
                      placeholder={FIELDS[ch.type].value}
                      value={ch.value}
                      maxLength={1000}
                      aria-label={`Case ${c.id} check ${k + 1} value`}
                      onChange={(e) => editCheck(i, k, { value: e.target.value })}
                    />
                    {FIELDS[ch.type].tolerance && (
                      <input
                        type="number"
                        min={0}
                        step="any"
                        className="eh-num"
                        value={ch.tolerance ?? 0}
                        aria-label={`Case ${c.id} check ${k + 1} tolerance`}
                        onChange={(e) => editCheck(i, k, { tolerance: Number(e.target.value) })}
                      />
                    )}
                    <button
                      type="button"
                      className="btn small"
                      aria-label={`Remove check ${k + 1} of ${c.id}`}
                      onClick={() => editCase(i, { checks: c.checks.filter((_, n) => n !== k) })}
                    >
                      ×
                    </button>
                  </div>
                ))}
                {c.checks.length < (limits?.checks ?? 6) && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => editCase(i, { checks: [...c.checks, blankCheck()] })}
                  >
                    Add a check
                  </button>
                )}
              </div>
            ))}
            {ds.cases.length < (limits?.cases ?? 50) && (
              <button
                type="button"
                className="btn"
                onClick={() => setDs({ ...ds, cases: [...ds.cases, newCase(ds.cases)] })}
              >
                Add a case
              </button>
            )}
          </section>

          <h2>2. What to compare</h2>
          <section className="card eh-variants" aria-label="Variants">
            {variants.map((v, i) => (
              <div className="eh-variant" key={i}>
                <div className="eh-row">
                  <input
                    className="eh-id"
                    value={v.label}
                    maxLength={40}
                    aria-label={`Variant ${i + 1} label`}
                    onChange={(e) => editVariant(i, { label: e.target.value })}
                  />
                  <select
                    value={v.model}
                    aria-label={`Variant ${i + 1} model`}
                    onChange={(e) => editVariant(i, { model: e.target.value })}
                  >
                    {models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                  {variants.length > 1 && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setVariants(variants.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  placeholder="System prompt (optional)"
                  value={v.system}
                  maxLength={4000}
                  aria-label={`Variant ${i + 1} system prompt`}
                  onChange={(e) => editVariant(i, { system: e.target.value })}
                />
              </div>
            ))}
            {variants.length < (limits?.variants ?? 3) && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  setVariants([...variants, { ...variants[variants.length - 1], label: 'ABC'[variants.length] }])
                }
              >
                Add a variant
              </button>
            )}

            <div className="eh-row eh-settings">
              {usesJudge && (
                <label>
                  Judge{' '}
                  <select value={judge} aria-label="Judge model" onChange={(e) => setJudge(e.target.value)}>
                    {models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Gate at{' '}
                <input
                  type="number"
                  min={0}
                  max={100}
                  className="eh-num"
                  value={threshold}
                  aria-label="Pass rate needed, in per cent"
                  onChange={(e) => setThreshold(Math.min(100, Math.max(0, Number(e.target.value))))}
                />
                %
              </label>
              <label>
                Budget $
                <input
                  type="number"
                  min={0.01}
                  max={limits?.budget_usd ?? 2}
                  step={0.05}
                  className="eh-num"
                  value={budget}
                  aria-label="Budget for this run, in dollars"
                  onChange={(e) => setBudget(Number(e.target.value))}
                />
              </label>
              <label>
                Baseline{' '}
                <select value={baseline} aria-label="Baseline run" onChange={(e) => setBaseline(e.target.value)}>
                  <option value="">None</option>
                  {history.map((h) => (
                    <option key={h.run_id} value={h.run_id}>
                      {h.at.replace('T', ' ')} · {h.dataset}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="eh-row">
              <button
                type="button"
                className="btn primary"
                disabled={busy || !ds.cases.length || !variants.length || !(budget > 0)}
                onClick={() => void run()}
              >
                {busy
                  ? `Running… ${results.length} of ${planned}`
                  : `Run ${ds.cases.length} case${ds.cases.length === 1 ? '' : 's'} on ${variants.length} variant${variants.length === 1 ? '' : 's'}`}
              </button>
              {busy && (
                <button type="button" className="btn" onClick={() => stop.current?.abort()}>
                  Stop
                </button>
              )}
              {(busy || outcome) && <span className="small muted">${spent.toFixed(4)} spent</span>}
            </div>
          </section>
        </>
      )}

      {shown.cases.length > 0 && (results.length > 0 || busy) && (
        <>
          <h2>3. Results</h2>
          <div className="table-wrap">
            <table className="t eh-grid">
              <thead>
                <tr>
                  <th>Case</th>
                  {shown.variants.map((l) => (
                    <th key={l}>{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.cases.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <code>{c.id}</code>
                    </td>
                    {shown.variants.map((l) => {
                      const r = cell(c.id, l);
                      const m = mark(r);
                      return (
                        <td key={l}>
                          <button
                            type="button"
                            className={`eh-mark ${m.tone}`}
                            disabled={!r}
                            aria-label={`${c.id} on ${l}: ${m.label}`}
                            onClick={() => setOpen(`${c.id}|${l}`)}
                          >
                            {m.text}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {openResult && (
            <section className="card eh-detail" aria-label="Case detail">
              <header>
                <code>{openResult.case_id}</code> on <b>{openResult.variant}</b> ({openResult.model}) ·{' '}
                {seconds(openResult.ms)} · ${openResult.cost_usd.toFixed(4)}
                {openResult.stop === 'refusal' && <span className="eh-tag">refused</span>}
                {openResult.stop === 'max_tokens' && <span className="eh-tag">cut off</span>}
              </header>
              {openResult.error && <p className="eh-error">{openResult.error}</p>}
              <pre className="eh-output">{openResult.output || '(no answer)'}</pre>
              <ul>
                {openResult.checks.map((ch, i) => (
                  <li key={i} className={mark(ch).tone}>
                    {mark(ch).text} <code>{ch.type}</code> {ch.why}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {outcome && (
            <>
              <div className="eh-summary">
                {outcome.summary.map((s) => {
                  const g = outcome.gates[s.label];
                  const d = outcome.diffs[s.label];
                  return (
                    <article key={s.label} className={`card eh-variant-sum ${g?.passed ? 'pass' : 'fail'}`}>
                      <header>
                        <b>{s.label}</b> <span className="small muted">{s.model}</span>
                        <span className={`eh-gate ${g?.passed ? 'pass' : 'fail'}`}>
                          Gate {g?.passed ? 'passed' : 'failed'}
                        </span>
                      </header>
                      <p className="eh-rate">
                        {pct(s.pass_rate)}{' '}
                        <span className="small muted">
                          {s.passed} of {s.graded} graded · likely {span(s.interval)}
                        </span>
                      </p>
                      <p className="small">
                        {s.errors} error{s.errors === 1 ? '' : 's'} · {s.refused} refused · {s.cut_off} cut off · $
                        {s.cost_usd.toFixed(4)} · median {seconds(s.p50_ms)}, slowest 5% {seconds(s.p95_ms)}
                      </p>
                      {g && g.reasons.length > 0 && (
                        <ul className="small">
                          {g.reasons.map((r) => (
                            <li key={r}>{r}</li>
                          ))}
                        </ul>
                      )}
                      {d && (
                        <p className="small">
                          Against {d.against}: fixed {d.fixed.length ? d.fixed.join(', ') : 'none'}; regressed{' '}
                          {d.regressed.length ? d.regressed.join(', ') : 'none'}.{' '}
                          {chance(d.p_value, d.fixed.length + d.regressed.length)}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
              {outcome.pairs.map((p) => (
                <p key={p.b} className="small">
                  <b>
                    {p.b} against {p.a}:
                  </b>{' '}
                  better on {p.fixed.length ? p.fixed.join(', ') : 'no case'}, worse on{' '}
                  {p.regressed.length ? p.regressed.join(', ') : 'no case'}.{' '}
                  {chance(p.p_value, p.fixed.length + p.regressed.length)}
                </p>
              ))}
              {outcome.stopped && <p className="eh-error">{outcome.stopped}</p>}
            </>
          )}
        </>
      )}

      {history.length > 0 && (
        <>
          <h2>Kept runs</h2>
          <div className="table-wrap">
            <table className="t eh-history">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Dataset</th>
                  <th>Variants</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.run_id}>
                    <td>{h.at.replace('T', ' ')}</td>
                    <td>{h.dataset}</td>
                    <td>
                      {h.variants.map((v) => (
                        <span key={v.label} className={`eh-gate ${h.gates[v.label]?.passed ? 'pass' : 'fail'}`}>
                          {v.label} {pct(v.pass_rate)}
                        </span>
                      ))}
                    </td>
                    <td>
                      <button type="button" className="btn small" onClick={() => void openRun(h.run_id)}>
                        Show
                      </button>{' '}
                      <button type="button" className="btn small" onClick={() => setBaseline(h.run_id)}>
                        Use as baseline
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h2>Run it in CI</h2>
      <p>
        Keep the dataset&apos;s JSON in your repo and run the same harness from the command line. It exits with 1 when
        the gate fails, so a pipeline stops a change that makes answers worse:
      </p>
      <pre className="eh-output">
        python tools/eval_gate.py my-dataset.json --model claude-haiku-5-5 --threshold 0.9 --baseline RUN_ID
      </pre>

      <h2>What to trust</h2>
      <ul>
        <li>
          <b>Code decides pass or fail.</b> Only a judge check asks a model, and its reason is shown so you can disagree
          with it. A judge can be talked round by the answer it is grading; a code check cannot.
        </li>
        <li>
          <b>Errors are not fails.</b> A model that is down, or a judge that gives no verdict, is counted apart, and
          fails the gate, so an outage never looks like a drop in quality.
        </li>
        <li>
          <b>Small datasets say little.</b> The range under each pass rate is where the true rate probably lies. With 10
          cases, 80% means anywhere from about half to nearly all. A difference between two runs is only worth acting on
          when enough cases changed sides.
        </li>
      </ul>
    </main>
  );
}
