import { useEffect, useRef, useState } from 'react';
import {
  caseworkService,
  type AuditEntry,
  type CaseEvent,
  type CaseworkInfo,
  type Checks,
  type Draft,
  type EvalEvent,
  type EvalRow,
} from '@/services';
import { FlowDiagram, TOUR, type Stage } from './FlowDiagram';
import './casework.css';

type Tab = 'cases' | 'audit' | 'gate';

interface Intake {
  summary: string;
  category: string;
  issues: string[];
  resident_wants: string[];
  vulnerability_mentioned: string;
}
interface Evidence {
  calls: { tool: string; args: Record<string, string>; result: unknown }[];
  facts: { id: string; fact: string; source: string }[];
}
interface Policy {
  queries: { query: string; hits: { id: string; section: string; score: number; reranker: number }[] }[];
  policies: { id: string; title: string; section: string; content: string }[];
}
interface RunState {
  intake?: Intake;
  evidence?: Evidence;
  policy?: Policy;
  drafts: Draft[];
  checks: Checks[];
  runId?: string;
  status?: string;
  cost?: number;
}

const STEPS = [
  'Intake agent',
  'Evidence agent (3 systems)',
  'Policy search (Azure AI Search)',
  'Drafting agent',
  'Checks',
];
const money = (n: number) => `£${n.toLocaleString('en-GB')}`;
const label = (d: string) => d.replace('_', ' ');

export default function CaseworkPage() {
  const [info, setInfo] = useState<CaseworkInfo | null>(null);
  const [problem, setProblem] = useState('');
  const [tab, setTab] = useState<Tab>('cases');
  const refresh = () =>
    caseworkService
      .info()
      .then(setInfo)
      .catch((e: Error) =>
        setProblem(e.message.includes('404') ? 'Restart the lab backend: this page is newer than it.' : e.message),
      );
  useEffect(() => void refresh(), []);

  return (
    <main className="page-casework">
      <div className="kicker">Lab 25 · Case handling on Azure</div>
      <h1>Agents draft, a person decides, everything is audited</h1>
      <p className="lede">
        A council's housing-repair complaints, handled by agents on Azure. They gather evidence from three systems of
        record, find the rules in the council's policies with Azure AI Search, and draft a decision and letter. Then a
        separate check tests every claim against its sources and code recalculates the compensation. Nothing is sent
        until a named caseworker approves it, and every step goes into a tamper-evident audit trail.
      </p>
      {info && (
        <div className="cw-stack small">
          <span>
            <b>Model</b> {info.model ?? 'not configured'} (Azure OpenAI)
          </span>
          <span>
            <b>Embeddings</b> {info.embedding || '—'}
          </span>
          <span>
            <b>Search</b>{' '}
            {info.search
              ? `${new URL(info.search).hostname}, index ${info.index}, hybrid + semantic ranker`
              : 'not configured'}
          </span>
          <span>
            <b>Prompt versions</b>{' '}
            {Object.entries(info.prompts)
              .map(([k, v]) => `${k} ${v}`)
              .join(' · ')}
          </span>
        </div>
      )}
      {problem && <p className="cw-bad small">{problem}</p>}
      {info && !info.ready && (
        <p className="cw-bad small">
          Needs Azure: set AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENTS, AZURE_OPENAI_EMBEDDING_DEPLOYMENT and
          AZURE_SEARCH_ENDPOINT in .env, run az login, and restart the backend.
        </p>
      )}

      <div className="cw-tabs" role="tablist">
        {(
          [
            ['cases', 'Cases'],
            ['audit', 'Audit trail'],
            ['gate', 'Release gate'],
          ] as [Tab, string][]
        ).map(([id, name]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {name}
          </button>
        ))}
      </div>

      {tab === 'cases' && info && <Cases info={info} onChange={refresh} />}
      {tab === 'audit' && info && <Audit info={info} />}
      {tab === 'gate' && info && <Gate info={info} />}
    </main>
  );
}

function Cases({ info, onChange }: { info: CaseworkInfo; onChange: () => void }) {
  const [selected, setSelected] = useState(info.cases[0]?.case_id ?? '');
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  const current = info.cases.find((c) => c.case_id === selected);
  const run = runs[selected];
  const [tour, setTour] = useState(-1); // index into TOUR while the explanation plays
  useEffect(() => {
    if (tour < 0) return;
    const timer = window.setTimeout(() => setTour((t) => (t + 1 < TOUR.length ? t + 1 : -1)), 4200);
    return () => window.clearTimeout(timer);
  }, [tour]);
  const live = stageOf(run, busy);
  const stage: Stage = tour >= 0 ? TOUR[tour].stage : live;
  const results =
    tour >= 0
      ? {}
      : {
          intake: run?.intake ? run.intake.category : undefined,
          evidence: run?.evidence
            ? `${run.evidence.calls.length} reads · ${run.evidence.facts.length} facts`
            : undefined,
          policy: run?.policy ? `${run.policy.policies.length} rules found` : undefined,
          draft: run?.drafts.length
            ? `${label(run.drafts[run.drafts.length - 1].decision)} · ${money(run.drafts[run.drafts.length - 1].compensation.total_gbp)}`
            : undefined,
          checks: run?.checks.length
            ? `${run.checks[run.checks.length - 1].supported}/${run.checks[run.checks.length - 1].claims} grounded · ${run.checks[run.checks.length - 1].mismatches.length ? 'rules differ' : 'rules match'}`
            : undefined,
        };
  const auditCount = tour >= 0 ? [1, 5, 6, 7, 9, 11, 11, 12][tour] : auditEntries(run);

  async function start() {
    if (!current) return;
    setBusy(true);
    setError('');
    const id = current.case_id;
    setRuns((r) => ({ ...r, [id]: { drafts: [], checks: [] } }));
    const update = (fn: (s: RunState) => RunState) =>
      setRuns((r) => ({ ...r, [id]: fn(r[id] ?? { drafts: [], checks: [] }) }));
    abort.current = new AbortController();
    try {
      await caseworkService.run(
        id,
        (e: CaseEvent) => {
          if (e.type === 'error') setError(e.message);
          else if (e.type === 'done') update((s) => ({ ...s, runId: e.run_id, status: e.status, cost: e.cost }));
          else if (e.step === 'draft') update((s) => ({ ...s, drafts: [...s.drafts, e.data as Draft] }));
          else if (e.step === 'checks') update((s) => ({ ...s, checks: [...s.checks, e.data as Checks] }));
          else update((s) => ({ ...s, [e.step]: e.data }));
        },
        abort.current.signal,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      onChange();
    }
  }

  const reached = !run
    ? 0
    : run.checks.length
      ? 5
      : run.drafts.length
        ? 4
        : run.policy
          ? 3
          : run.evidence
            ? 2
            : run.intake
              ? 1
              : 0;

  return (
    <div className="cw-layout">
      <aside className="cw-cases">
        {info.cases.map((c) => (
          <button
            key={c.case_id}
            className={`cw-case ${c.case_id === selected ? 'on' : ''}`}
            onClick={() => setSelected(c.case_id)}
            disabled={busy}
          >
            <span className="cw-case-head">
              <b>{c.case_id}</b> <span className={`cw-pill ${c.status.replace(' ', '-')}`}>{c.status}</span>
            </span>
            <span>{c.tenant}</span>
            <span className="small muted">{c.complaint.slice(0, 80)}…</span>
          </button>
        ))}
      </aside>
      {current && (
        <section className="cw-work">
          <div className="card cw-flow-card">
            <FlowDiagram
              stage={stage}
              revised={tour >= 0 ? tour >= 5 : (run?.drafts.length ?? 0) > 1}
              auditCount={auditCount}
              results={Object.fromEntries(Object.entries(results).filter(([, v]) => v)) as Record<string, string>}
            />
            <div className="cw-flow-foot">
              <p className="small cw-caption">
                {tour >= 0
                  ? TOUR[tour].caption
                  : busy
                    ? 'Live: following the agents as each step finishes.'
                    : run
                      ? 'The last run on this case. Expand any step below for the detail.'
                      : 'Press Explain the flow for a guided tour (no Azure calls), or run the agents on this case.'}
              </p>
              <button className="btn small" disabled={busy} onClick={() => setTour(tour >= 0 ? -1 : 0)}>
                {tour >= 0 ? `■ Stop (${tour + 1}/${TOUR.length})` : '▶ Explain the flow'}
              </button>
            </div>
          </div>
          <div className="card">
            <div className="small muted">
              {current.case_id} · {current.tenant} ({current.tenant_id}) · received {current.received} by{' '}
              {current.channel}
            </div>
            <p className="cw-complaint">“{current.complaint}”</p>
            <div className="row">
              <button
                className="btn primary"
                disabled={busy || !info.ready}
                onClick={() => (setTour(-1), void start())}
              >
                {busy ? 'Agents working…' : run ? 'Run the agents again' : 'Run the agents'}
              </button>
              {busy && (
                <button className="btn" onClick={() => abort.current?.abort()}>
                  Stop
                </button>
              )}
              {run?.cost !== undefined && (
                <span className="small muted">Azure OpenAI cost about ${run.cost.toFixed(4)}</span>
              )}
            </div>
            {error && <p className="cw-bad small">{error}</p>}
          </div>

          {run && (
            <ol className="cw-progress">
              {STEPS.map((s, i) => (
                <li key={s} className={i < reached ? 'done' : busy && i === reached ? 'active' : ''}>
                  {s}
                </li>
              ))}
            </ol>
          )}

          {run?.intake && (
            <details className="cw-step" open>
              <summary>1. Intake agent: what the complaint is about</summary>
              <p>{run.intake.summary}</p>
              <p className="small">
                <b>Issues:</b> {run.intake.issues.join('; ')}
                <br />
                <b>Resident wants:</b> {run.intake.resident_wants.join('; ')}
                <br />
                <b>Vulnerability mentioned:</b> {run.intake.vulnerability_mentioned || 'none'}
              </p>
            </details>
          )}
          {run?.evidence && (
            <details className="cw-step">
              <summary>
                2. Evidence agent: {run.evidence.calls.length} tool calls, {run.evidence.facts.length} facts
              </summary>
              {run.evidence.calls.map((c, i) => (
                <details key={i} className="cw-inner">
                  <summary>
                    <code>
                      {c.tool}({Object.values(c.args).join(', ')})
                    </code>{' '}
                    <span className="small muted">read-only system of record</span>
                  </summary>
                  <pre>{JSON.stringify(c.result, null, 2)}</pre>
                </details>
              ))}
              <ul className="cw-facts">
                {run.evidence.facts.map((f) => (
                  <li key={f.id}>
                    <code>{f.id}</code> {f.fact} <span className="cw-src">{f.source}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {run?.policy && (
            <details className="cw-step">
              <summary>3. Policy search: {run.policy.policies.length} rules found by hybrid search</summary>
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Query (planned by the model)</th>
                      <th>Top results (semantic reranker score)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.policy.queries.map((q) => (
                      <tr key={q.query}>
                        <td>{q.query}</td>
                        <td>{q.hits.map((h) => `${h.id} ${h.section} (${h.reranker})`).join(' · ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {run.policy.policies.map((p) => (
                <details key={p.id} className="cw-inner">
                  <summary>
                    <code>{p.id}</code> {p.title}: {p.section}
                  </summary>
                  <p className="small">{p.content}</p>
                </details>
              ))}
            </details>
          )}
          {run?.drafts.map((d, i) => (
            <div key={i}>
              <DraftView draft={d} round={i + 1} />
              {run.checks[i] && (
                <ChecksView checks={run.checks[i]} draft={d} round={i + 1} revised={!!run.drafts[i + 1]} />
              )}
            </div>
          ))}
          {run?.runId && run.status && run.drafts.length > 0 && (
            <Approval
              key={run.runId}
              runId={run.runId}
              status={run.status}
              draft={run.drafts[run.drafts.length - 1]}
              checks={run.checks[run.checks.length - 1]}
              tenant={current.tenant}
              onDone={(status) => {
                setRuns((r) => ({ ...r, [selected]: { ...r[selected], status } }));
                onChange();
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}

/** Where a run is in the flow, from the steps it has finished. */
function stageOf(run: RunState | undefined, busy: boolean): Stage {
  if (!run) return 'idle';
  if (run.status === 'sent') return 'sent';
  if (run.status === 'rejected') return 'rejected';
  if (!busy && run.status === 'awaiting approval') return 'approval';
  if (!run.intake) return busy ? 'intake' : 'idle';
  if (!run.evidence) return 'evidence';
  if (!run.policy) return 'policy';
  if (!run.drafts.length) return 'draft';
  if (run.checks.length < run.drafts.length) return 'checks';
  return run.checks[run.checks.length - 1].problems && run.drafts.length === 1 ? 'revise' : 'approval';
}

/** Audit entries written so far, matching what the backend logs at each step. */
function auditEntries(run: RunState | undefined): number {
  if (!run) return 0;
  let n = run.intake ? 2 : 1;
  if (run.evidence) n += run.evidence.calls.length + 1;
  if (run.policy) n += 1;
  n += run.drafts.length + run.checks.length * 2;
  if (run.status === 'sent' || run.status === 'rejected') n += 1;
  return n;
}

function DraftView({ draft, round }: { draft: Draft; round: number }) {
  const c = draft.compensation;
  return (
    <details className="cw-step" open={round > 1}>
      <summary>
        4. Drafting agent{round > 1 ? ', revised after the checks' : ''}:{' '}
        <span className={`cw-pill ${draft.decision}`}>{label(draft.decision)}</span> {money(c.total_gbp)}
      </summary>
      <p className="small">{draft.reasons}</p>
      <p className="small muted">{c.working}</p>
      {draft.goodwill && (
        <p className="small">
          <b>Goodwill:</b> {draft.goodwill}
        </p>
      )}
      <details className="cw-inner">
        <summary>The letter</summary>
        <pre className="cw-letter">{draft.letter}</pre>
      </details>
    </details>
  );
}

function ChecksView({
  checks,
  draft,
  round,
  revised,
}: {
  checks: Checks;
  draft: Draft;
  round: number;
  revised: boolean;
}) {
  const fields: [string, string][] = [
    ['decision', 'Decision'],
    ['days_late', 'Days late'],
    ['delay_gbp', 'Delay payment'],
    ['service_failure_gbp', 'Service failure'],
    ['vulnerability_gbp', 'Vulnerability'],
    ['total_gbp', 'Total'],
  ];
  const mine = (k: string) =>
    k === 'decision' ? label(draft.decision) : String(draft.compensation[k as keyof Draft['compensation']]);
  const unsupported = checks.groundedness.filter((g) => !g.supported);
  return (
    <details className={`cw-step ${checks.problems ? 'warn' : 'ok'}`} open>
      <summary>
        5. Checks{round > 1 ? ' on the revision' : ''}: {checks.supported} of {checks.claims} claims grounded ·{' '}
        {checks.mismatches.length ? `rule check differs on ${checks.mismatches.length}` : 'rule check matches'}
      </summary>
      <div className="cw-checks">
        <div>
          <b className="small">Rule check: the model proposes, code recalculates</b>
          <table className="t">
            <thead>
              <tr>
                <th>Field</th>
                <th>Draft</th>
                <th>Policy, by code</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(([k, name]) => (
                <tr key={k} className={checks.mismatches.includes(k) ? 'cw-miss' : ''}>
                  <td>{name}</td>
                  <td>{mine(k)}</td>
                  <td>{k === 'decision' ? label(String(checks.rules[k])) : String(checks.rules[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <b className="small">Groundedness: each claim against what it cites (a separate model call)</b>
          {unsupported.length === 0 ? (
            <p className="small cw-good">Every claim is supported by its cited facts and policy.</p>
          ) : (
            <ul className="small">
              {unsupported.map((g, i) => (
                <li key={i} className="cw-bad">
                  {g.claim}: {g.note}
                </li>
              ))}
            </ul>
          )}
          {checks.unknown_sources.length > 0 && (
            <p className="small cw-bad">Cites unknown sources: {checks.unknown_sources.join(', ')}</p>
          )}
        </div>
      </div>
      {checks.problems && revised && (
        <p className="small muted">The findings went back to the drafting agent for one revision.</p>
      )}
    </details>
  );
}

function Approval({
  runId,
  status,
  draft,
  checks,
  tenant,
  onDone,
}: {
  runId: string;
  status: string;
  draft: Draft;
  checks?: Checks;
  tenant: string;
  onDone: (status: string) => void;
}) {
  const [letter, setLetter] = useState(draft.letter);
  const [reviewer, setReviewer] = useState(() => {
    try {
      return localStorage.getItem('casework-reviewer') ?? '';
    } catch {
      return '';
    }
  });
  const [note, setNote] = useState('');
  const [result, setResult] = useState<string>(status === 'awaiting approval' ? '' : status);
  const [error, setError] = useState('');

  async function decide(action: 'approve' | 'reject') {
    setError('');
    try {
      localStorage.setItem('casework-reviewer', reviewer);
    } catch {
      /* storage unavailable */
    }
    try {
      const r = await caseworkService.decide(runId, action, reviewer, letter, note);
      setResult(r.status + (r.edited ? ' (edited by the caseworker)' : ''));
      onDone(r.status);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (result) {
    return (
      <div className={`card cw-decided ${result.startsWith('sent') ? 'ok' : ''}`}>
        <b>{result.startsWith('sent') ? `Sent to ${tenant}` : 'Rejected'}</b> · {result}. Recorded in the audit trail.
      </div>
    );
  }
  return (
    <div className="card cw-approval">
      <h3>Caseworker approval</h3>
      <p className="small muted">
        The agents can only draft. Read the letter, edit it if needed, and approve or reject it under your name.
        {checks?.problems && ' The checks still found problems, so approving needs a reason.'}
      </p>
      <textarea className="cw-text" rows={12} value={letter} onChange={(e) => setLetter(e.target.value)} />
      <div className="row">
        <label className="small">
          Your name{' '}
          <input
            className="cw-input"
            value={reviewer}
            maxLength={80}
            onChange={(e) => setReviewer(e.target.value)}
            placeholder="Caseworker name"
          />
        </label>
        <label className="small" style={{ flex: 1 }}>
          Note {checks?.problems ? '(required)' : '(optional)'}{' '}
          <input
            className="cw-input"
            style={{ width: '100%' }}
            value={note}
            maxLength={2000}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </div>
      <div className="row">
        <button className="btn primary" disabled={reviewer.trim().length < 2} onClick={() => void decide('approve')}>
          Approve and send
        </button>
        <button className="btn" disabled={reviewer.trim().length < 2} onClick={() => void decide('reject')}>
          Reject
        </button>
      </div>
      {error && <p className="small cw-bad">{error}</p>}
    </div>
  );
}

function Audit({ info }: { info: CaseworkInfo }) {
  const [caseId, setCaseId] = useState('');
  const [data, setData] = useState<{
    entries: AuditEntry[];
    chain: { intact: boolean; broken_at: number | null };
  } | null>(null);
  useEffect(() => {
    caseworkService
      .audit(caseId || undefined)
      .then(setData)
      .catch(() => setData(null));
  }, [caseId]);
  const detail = (e: AuditEntry) => {
    const { seq, at, case_id, run_id, actor, action, hash, prev, ...rest } = e; // eslint-disable-line @typescript-eslint/no-unused-vars
    return rest;
  };
  return (
    <section>
      <div className="row">
        <select className="cw-input" value={caseId} onChange={(e) => setCaseId(e.target.value)} aria-label="Case">
          <option value="">All cases</option>
          {info.cases.map((c) => (
            <option key={c.case_id} value={c.case_id}>
              {c.case_id} · {c.tenant}
            </option>
          ))}
        </select>
        {data && (
          <span className={`cw-chain ${data.chain.intact ? 'ok' : 'bad'}`}>
            {data.chain.intact
              ? '✓ Hash chain intact: no entry has been changed or removed'
              : `✗ Chain broken at entry ${data.chain.broken_at}`}
          </span>
        )}
      </div>
      <p className="small muted">
        Append-only. Each entry stores the hash of the one before it, so editing or deleting any earlier entry breaks
        the chain. Every model step records the model and the prompt version; every tool call records what it read.
      </p>
      <div className="table-wrap">
        <table className="t cw-audit">
          <thead>
            <tr>
              <th>#</th>
              <th>Time (UTC)</th>
              <th>Case</th>
              <th>Who</th>
              <th>What</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {(data?.entries ?? [])
              .slice()
              .reverse()
              .map((e) => (
                <tr key={e.seq}>
                  <td>{e.seq}</td>
                  <td className="small">{e.at.replace('T', ' ').slice(0, 19)}</td>
                  <td>{e.case_id ?? '—'}</td>
                  <td>
                    <code>{e.actor}</code>
                  </td>
                  <td>
                    {e.action}
                    {e.prompt_version && <span className="small muted"> · prompt {e.prompt_version}</span>}
                  </td>
                  <td>
                    <details>
                      <summary className="small">hash {e.hash}</summary>
                      <pre>{JSON.stringify(detail(e), null, 2)}</pre>
                    </details>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {data && data.entries.length === 0 && <p className="small muted">No entries yet. Run the agents on a case.</p>}
    </section>
  );
}

function Gate({ info }: { info: CaseworkInfo }) {
  const [rows, setRows] = useState<EvalRow[]>([]);
  const [done, setDone] = useState<Extract<EvalEvent, { type: 'done' }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run() {
    setBusy(true);
    setRows([]);
    setDone(null);
    setError('');
    try {
      await caseworkService.evaluate((e) => {
        if (e.type === 'case') setRows((r) => [...r, e.row]);
        else if (e.type === 'done') setDone(e);
        else setError(e.message);
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const names: Record<string, string> = {
    first_draft_accuracy: 'First drafts fully correct (before the checks)',
    decision_accuracy: 'Decision correct',
    compensation_accuracy: 'Compensation correct',
    groundedness: 'Claims grounded in their sources',
  };
  return (
    <section>
      <p>
        A release is allowed only when the pipeline, run over the gold set of five cases with hand-worked outcomes,
        meets every threshold. Change a prompt, the model or the retrieval, and this decides whether it ships.
      </p>
      <div className="row">
        <button className="btn primary" disabled={busy || !info.ready} onClick={() => void run()}>
          {busy ? `Evaluating… ${rows.length} of ${info.cases.length}` : 'Run the evaluation'}
        </button>
        <span className="small muted">About two minutes and 10 to 15 cents on Azure OpenAI.</span>
      </div>
      {error && <p className="small cw-bad">{error}</p>}
      {done && (
        <div className={`cw-verdict ${done.passed ? 'ok' : 'bad'}`}>
          <b>{done.passed ? 'PASS: release allowed' : 'FAIL: release blocked'}</b>
          <ul>
            {Object.entries(done.metrics).map(([k, v]) => (
              <li key={k}>
                {names[k] ?? k}: <b>{Math.round(v * 100)}%</b>
                {done.gate[k] !== undefined && (
                  <span className={v >= done.gate[k] ? 'cw-good' : 'cw-bad'}>
                    {' '}
                    (needs {Math.round(done.gate[k] * 100)}%)
                  </span>
                )}
                {done.gate[k] === undefined && <span className="small muted"> (reported, not gated)</span>}
              </li>
            ))}
          </ul>
          <span className="small muted">
            Cost ${done.cost.toFixed(4)}. Recorded in the audit trail with the prompt versions.
          </span>
        </div>
      )}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Case</th>
                <th>Expected</th>
                <th>First draft</th>
                <th>Final</th>
                <th>Grounded</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.case_id}>
                  <td>{r.case_id}</td>
                  <td>
                    {label(r.expected.decision)}, {money(r.expected.compensation_gbp)}
                  </td>
                  <td className={r.first_ok ? 'cw-good' : 'cw-bad'}>
                    {label(r.first.decision)}, {money(r.first.total_gbp)}
                  </td>
                  <td className={r.decision_ok && r.compensation_ok ? 'cw-good' : 'cw-bad'}>
                    {label(r.decision)}, {money(r.total_gbp)}
                    {r.revised && <span className="small muted"> (revised)</span>}
                  </td>
                  <td>
                    {r.supported}/{r.claims}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
