import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { errorText, n0 } from '@/lib/format';
import { ApiError } from '@/services/apiClient';
import {
  telemetryService,
  type DrillSettings,
  type RawTables,
  type TelemetryStatus,
} from '@/services/telemetryService';
import { CLEAN_TO_RESOLVE, evaluate, type Rule } from './alerts';
import { KqlError, runKql, show, type Result, type Row, type Tables } from './kql';
import { sampleTables } from './sample';
import './tracing.css';

/* Lab 129: tracing, KQL and alerts on the backend's own OpenTelemetry. Every API request is a server span and every
   model call a client span; a free answer API makes traffic to look at. Without the backend, a recorded sample. */

const PRESETS: [string, string][] = [
  [
    'Which endpoint fails, and how',
    'AppRequests\n| where TimeGenerated > ago(1h)\n| summarize total = count(), failed = countif(Success == false) by Name, ResultCode\n| order by failed desc',
  ],
  [
    'Failure rate, so a quiet endpoint cannot hide',
    'AppRequests\n| where TimeGenerated > ago(1h)\n| summarize total = count(), failed = countif(Success == false) by Name\n| extend failure_rate = round(100.0 * failed / total, 1)\n| order by failure_rate desc',
  ],
  [
    'Failures and slow calls by dependency',
    'AppDependencies\n| where TimeGenerated > ago(1h)\n| summarize failed = countif(Success == false), p95 = percentile(DurationMs, 95) by Target\n| order by failed desc',
  ],
  [
    'Requests a failing dependency took down',
    'AppRequests\n| where TimeGenerated > ago(1h) and Success == false\n| join kind=inner (AppDependencies | where Success == false) on OperationId\n| project TimeGenerated, Name, Target, ResultCode\n| take 20',
  ],
  [
    'Exceptions inside the app',
    'AppExceptions\n| where TimeGenerated > ago(1h)\n| summarize count() by ProblemId, OperationName\n| order by count_ desc',
  ],
  [
    'A custom metric over time, by model',
    'AppMetrics\n| where Name == "answers_served"\n| extend model = tostring(Properties["model"])\n| summarize answers = sum(Sum) by bin(TimeGenerated, 5m), model\n| render timechart with (series=model)',
  ],
  [
    'Failed dependencies every five minutes',
    'AppDependencies\n| where TimeGenerated > ago(2h) and Success == false\n| summarize failures = count() by bin(TimeGenerated, 5m), Target\n| render columnchart with (series=Target)',
  ],
  [
    'The slowest requests',
    'AppRequests\n| where TimeGenerated > ago(2h) and ParentId == ""\n| top 10 by DurationMs\n| project TimeGenerated, Name, DurationMs, OperationId',
  ],
];

/** The backend's rows, with times made into dates so KQL can compare them with ago(). */
function asTables(raw: RawTables): Tables {
  return Object.fromEntries(
    Object.entries(raw).map(([name, rows]) => [
      name,
      rows.map((r) => ({ ...(r as Row), TimeGenerated: new Date(r.TimeGenerated as number) })),
    ]),
  );
}

interface Span {
  id: string;
  parent: string;
  name: string;
  start: number;
  ms: number;
  ok: boolean;
  kind: 'request' | 'dependency';
  depth: number;
}

/** One trace's spans from both tables, each under its parent, in the order they started. */
export function spansOf(tables: Tables, op: string): Span[] {
  const all: Span[] = (['AppRequests', 'AppDependencies'] as const).flatMap((t) =>
    (tables[t] ?? [])
      .filter((r) => r.OperationId === op)
      .map((r) => ({
        id: String(r.Id),
        parent: String(r.ParentId ?? ''),
        name: String(r.Name),
        start: (r.TimeGenerated as Date).getTime(),
        ms: Number(r.DurationMs),
        ok: Boolean(r.Success),
        kind: t === 'AppRequests' ? ('request' as const) : ('dependency' as const),
        depth: 0,
      })),
  );
  const byId = new Map(all.map((s) => [s.id, s]));
  const depth = (s: Span, seen = 0): number =>
    byId.has(s.parent) && seen < 20 ? 1 + depth(byId.get(s.parent)!, seen + 1) : 0;
  const out: Span[] = [];
  const visit = (parent: string) =>
    all
      .filter((s) => s.parent === parent || (parent === '' && !byId.has(s.parent)))
      .sort((a, b) => a.start - b.start)
      .forEach((s) => {
        if (out.includes(s)) return;
        out.push({ ...s, depth: depth(s) });
        visit(s.id);
      });
  visit('');
  return out;
}

/** Requests that started a trace of their own, though another service called them: their caller's trace is missing
 *  them. Found by a request that is a root, whose name some dependency in another trace calls. */
export function orphans(tables: Tables): Row[] {
  const called = new Set((tables.AppDependencies ?? []).map((d) => String(d.Name).replace(/^(\w+) \/api/, '$1 ')));
  return (tables.AppRequests ?? []).filter((r) => !r.ParentId && called.has(String(r.Name)));
}

function Waterfall({ spans }: { spans: Span[] }) {
  if (!spans.length) return null;
  const from = Math.min(...spans.map((s) => s.start));
  const to = Math.max(...spans.map((s) => s.start + s.ms));
  const scale = (v: number) => `${((v - from) / Math.max(1, to - from)) * 100}%`;
  return (
    <ol className="tr-waterfall" aria-label="Spans in this trace">
      {spans.map((s) => (
        <li key={s.id}>
          <span className="tr-span-name" style={{ paddingLeft: `${s.depth * 14}px` }}>
            {s.name} <span className="muted">({s.kind})</span>
          </span>
          <span className="tr-track">
            <span
              className={`tr-bar ${s.ok ? '' : 'bad'} ${s.kind}`}
              style={{ left: scale(s.start), width: `max(2px, ${scale(from + s.ms)})` }}
            />
          </span>
          <span className="tr-ms">{show(s.ms)} ms</span>
        </li>
      ))}
    </ol>
  );
}

/** A line or column chart for a rendered result: the first time column across, a line or bar per series. */
const Chart = memo(function Chart({ result }: { result: Result }) {
  const { rows, columns, render } = result;
  const x = columns.find((c) => rows.some((r) => r[c] instanceof Date)) ?? columns[0];
  const y = columns.find((c) => c !== x && c !== render?.series && rows.some((r) => typeof r[c] === 'number'));
  if (!y) return <p className="small muted">There is no number to chart.</p>;
  const series = render?.series && columns.includes(render.series) ? render.series : null;
  const keys = [...new Set(rows.map((r) => (series ? show(r[series]) : y)))];
  const xs = [...new Set(rows.map((r) => (r[x] instanceof Date ? (r[x] as Date).getTime() : show(r[x]))))].sort(
    (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))),
  );
  const top = Math.max(1, ...rows.map((r) => Number(r[y]) || 0));
  const [w, h] = [640, 220];
  const at = (i: number) => 30 + (i / Math.max(1, xs.length - 1)) * (w - 40);
  const colour = (k: number) => ['#60a5fa', '#f59e0b', '#34d399', '#f472b6', '#a78bfa', '#94a3b8'][k % 6];
  const values = new Map<string, number>(); // the first row for each series and x, as the chart has always shown
  for (const r of rows) {
    const id = `${series ? show(r[series]) : y}\u0000${r[x] instanceof Date ? (r[x] as Date).getTime() : show(r[x])}`;
    if (!values.has(id)) values.set(id, Number(r[y] ?? 0));
  }
  const value = (key: string, xv: unknown) => values.get(`${key}\u0000${xv}`) ?? 0;
  const columnsChart = render?.kind !== 'timechart' && render?.kind !== 'linechart';
  const slot = (w - 40) / Math.max(1, xs.length);
  return (
    <figure className="tr-chart">
      <svg
        viewBox={`0 0 ${w} ${h + 20}`}
        role="img"
        aria-label={`${y} by ${x}${series ? `, one series per ${series}` : ''}`}
      >
        <line x1="30" y1={h} x2={w - 10} y2={h} stroke="currentColor" opacity="0.3" />
        <text x="2" y="12" fontSize="11" fill="currentColor">
          {show(top)}
        </text>
        {keys.map((key, k) =>
          columnsChart ? (
            xs.map((xv, i) => {
              const v = value(key, xv);
              const bw = Math.max(1, (slot - 4) / keys.length);
              return (
                <rect
                  key={`${key}${i}`}
                  x={30 + i * slot + k * bw}
                  y={h - (v / top) * (h - 20)}
                  width={bw}
                  height={(v / top) * (h - 20)}
                  fill={colour(k)}
                />
              );
            })
          ) : (
            <g key={key} fill={colour(k)} stroke={colour(k)}>
              <polyline
                fill="none"
                strokeWidth="2"
                points={xs.map((xv, i) => `${at(i)},${h - (value(key, xv) / top) * (h - 20)}`).join(' ')}
              />
              {xs.map((xv, i) => (
                <circle key={i} cx={at(i)} cy={h - (value(key, xv) / top) * (h - 20)} r="3" /> // one point still shows
              ))}
            </g>
          ),
        )}
      </svg>
      <figcaption className="small">
        {keys.map((key, k) => (
          <span key={key} className="tr-key">
            <i style={{ background: colour(k) }} /> {key}
          </span>
        ))}
      </figcaption>
    </figure>
  );
});

export default function TracingPage() {
  const [status, setStatus] = useState<TelemetryStatus | null>(null);
  const [tables, setTables] = useState<Tables | null>(null);
  const [live, setLive] = useState(false);
  const [drill, setDrill] = useState<DrillSettings>({
    requests: 20,
    model: 'stub-small',
    fail_rate: 0.2,
    slow_every: 5,
    slow_ms: 1500,
    propagate: true,
  });
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState(PRESETS[0][1]);
  const [result, setResult] = useState<Result | null>(null);
  const [queryError, setQueryError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [rule, setRule] = useState<Rule>({ threshold: 5, lookbackMs: 300_000, frequencyMs: 300_000 });
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const [s, raw] = await Promise.all([telemetryService.status(), telemetryService.tables(120)]);
      setStatus(s);
      setTables(asTables(raw));
      setLive(true);
    } catch (e) {
      if (e instanceof ApiError && e.status) {
        setError(errorText(e)); // the backend answered with an error: say so, never show invented data as its own
        return;
      }
      setTables(sampleTables(Date.now())); // no backend at all, as on the public site: a recorded sample
      setLive(false);
    }
    setNow(Date.now());
  }, []);
  useEffect(() => void load(), [load]);

  const run = useCallback(
    (q: string) => {
      if (!tables) return;
      try {
        setResult(runKql(q, tables, now));
        setQueryError('');
      } catch (e) {
        setResult(null);
        setQueryError(e instanceof KqlError ? e.message : errorText(e));
      }
    },
    [tables, now],
  );
  useEffect(() => run(query), [tables]); // eslint-disable-line react-hooks/exhaustive-deps -- rerun on new data only

  async function send() {
    setBusy(true);
    setError('');
    try {
      const got = await telemetryService.drill(drill);
      setSent(
        Object.entries(got.codes)
          .map(([code, n]) => `${n} answered ${code}`)
          .join(', '),
      );
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function clear() {
    setError('');
    try {
      setStatus(await telemetryService.clear());
      setSent('');
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  }

  const roots = useMemo(
    () =>
      (tables?.AppRequests ?? [])
        .filter((r) => !r.ParentId)
        .sort((a, b) => Number(b.DurationMs) - Number(a.DurationMs)),
    [tables],
  );
  const lost = useMemo(() => (tables ? orphans(tables) : []), [tables]);
  const failures = useMemo(
    () => (tables?.AppDependencies ?? []).filter((d) => !d.Success).map((d) => (d.TimeGenerated as Date).getTime()),
    [tables],
  );
  const evaluations = useMemo(
    () => evaluate(failures, rule, now - 7_200_000, now + rule.frequencyMs, now),
    [failures, rule, now],
  );
  const puzzle = useMemo(() => {
    const base = Date.UTC(2026, 0, 1, 12, 0);
    const six = [2.5, 3, 4, 5.5, 6, 6.5].map((m) => base + m * 60_000); // three either side of 12:05, all within four
    return [300_000, 60_000].map((frequencyMs) =>
      evaluate(six, { threshold: 5, lookbackMs: 300_000, frequencyMs }, base, base + 600_000),
    );
  }, []);

  return (
    <main className="page-tracing">
      <div className="kicker">Cost and operations · Monitoring</div>
      <h1>Tracing, KQL and alerts, on this backend’s own telemetry</h1>
      <p className="lede">
        Every API request to this backend is an OpenTelemetry span, and every model call a span inside it. Here they are
        as the tables Application Insights keeps, to follow one request across services, ask questions in KQL and turn
        the important answers into alerts.
      </p>
      {!live && tables && (
        <p className="tr-note small">
          The backend is not running here, so this is a recorded sample of two hours of an answer API. Run the backend
          to trace your own.
        </p>
      )}
      {error && <p className="tr-bad small">{error}</p>}

      <section className="card">
        <h2>1. Make some traffic</h2>
        <p className="small">
          A practice answer API on this backend calls a retrieval service over HTTP, then a stand-in model. No real
          model is called, so it costs nothing. Each request is its own trace, as separate users’ would be.
        </p>
        <div className="tr-form">
          <label>
            Requests{' '}
            <input
              type="number"
              min={1}
              max={60}
              value={drill.requests}
              onChange={(e) => setDrill({ ...drill, requests: Number(e.target.value) })}
            />
          </label>
          <label>
            Model{' '}
            <select value={drill.model} onChange={(e) => setDrill({ ...drill, model: e.target.value })}>
              {(status?.models ?? ['stub-small', 'stub-large']).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            Model failures: {Math.round(drill.fail_rate * 100)}%
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={drill.fail_rate}
              onChange={(e) => setDrill({ ...drill, fail_rate: Number(e.target.value) })}
            />
          </label>
          <label>
            Every{' '}
            <input
              type="number"
              min={0}
              max={60}
              value={drill.slow_every}
              onChange={(e) => setDrill({ ...drill, slow_every: Number(e.target.value) })}
            />{' '}
            th request’s retrieval is slow by{' '}
            <input
              type="number"
              min={0}
              max={5000}
              step={100}
              value={drill.slow_ms}
              onChange={(e) => setDrill({ ...drill, slow_ms: Number(e.target.value) })}
            />{' '}
            ms
          </label>
          <label className="tr-check">
            <input
              type="checkbox"
              checked={drill.propagate}
              onChange={(e) => setDrill({ ...drill, propagate: e.target.checked })}
            />{' '}
            Pass the trace on to retrieval (the traceparent header)
          </label>
        </div>
        <div className="tr-row">
          <button className="btn primary" onClick={() => void send()} disabled={busy || !live}>
            {busy ? 'Sending…' : 'Send the requests'}
          </button>
          <button className="btn" onClick={() => void load()} disabled={busy}>
            Refresh
          </button>
          <button className="btn" onClick={() => void clear()} disabled={busy || !live}>
            Clear the telemetry
          </button>
          {sent && <span className="small">{sent}.</span>}
        </div>
        {status && (
          <p className="small muted">
            Service name <code>{status.service}</code>, {n0(status.spans)} spans kept in memory. Application Insights:{' '}
            {status.azure}
          </p>
        )}
      </section>

      {tables && (
        <section className="card">
          <h2>2. Follow one request</h2>
          <p className="small">
            The slowest requests first: open one to see its waterfall. Every span in it shares one operation id (the
            trace id); each knows its parent. The longest bar is the first suspect.
          </p>
          {lost.length > 0 && (
            <p className="tr-bad small" role="status">
              {lost.length} request{lost.length === 1 ? '' : 's'} to retrieval started a trace of{' '}
              {lost.length === 1 ? 'its' : 'their'} own: the caller did not pass the context on, so its trace looks
              shorter than it was. Nothing failed, which is why these are easy to miss.
            </p>
          )}
          <ul className="tr-traces">
            {roots.slice(0, 10).map((r) => (
              <li key={String(r.Id)}>
                <button
                  onClick={() => setOpen(open === r.OperationId ? null : String(r.OperationId))}
                  aria-expanded={open === r.OperationId}
                >
                  <span className={r.Success ? '' : 'tr-bad'}>{String(r.Name)}</span> <b>{show(r.DurationMs)} ms</b>{' '}
                  <span className="muted">{String(r.OperationId).slice(0, 12)}…</span>
                </button>
                {open === r.OperationId && <Waterfall spans={spansOf(tables, String(r.OperationId))} />}
              </li>
            ))}
            {!roots.length && <li className="muted">No requests yet: send some above.</li>}
          </ul>
        </section>
      )}

      {tables && (
        <section className="card">
          <h2>3. Ask it in KQL</h2>
          <p className="small">
            Requests, the calls they made, exceptions and metrics are rows in five tables. A query is a table, then
            steps after pipes; filter on time first, so every later step works on fewer rows. This runs a part of KQL in
            your browser, over the same tables Log Analytics would hold. It differs from Log Analytics in places:{' '}
            <code>/</code> always divides exactly, and <code>==</code> does not turn text into numbers.
          </p>
          <div className="tr-presets">
            {PRESETS.map(([name, q]) => (
              <button
                key={name}
                className="btn small"
                onClick={() => {
                  setQuery(q);
                  run(q);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <textarea
            className="tr-query"
            aria-label="KQL query"
            rows={6}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          <div className="tr-row">
            <button className="btn primary" onClick={() => run(query)}>
              Run
            </button>
            <span className="small muted">
              Tables:{' '}
              {Object.entries(tables)
                .map(([name, rows]) => `${name} (${n0(rows.length)})`)
                .join(', ')}
            </span>
          </div>
          {queryError && <p className="tr-bad small">{queryError}</p>}
          {result && (
            <>
              {result.render && <Chart result={result} />}
              <div className="table-wrap">
                <table className="small tr-results">
                  <thead>
                    <tr>
                      {result.columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.slice(0, 50).map((r, i) => (
                      <tr key={i}>
                        {result.columns.map((c) => (
                          <td key={c}>{show(r[c])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted">
                {n0(result.rows.length)} row{result.rows.length === 1 ? '' : 's'}
                {result.rows.length > 50 ? ', the first 50 shown' : ''}.
              </p>
            </>
          )}
        </section>
      )}

      {tables && (
        <section className="card">
          <h2>4. Turn it into an alert</h2>
          <p className="small">
            A log search alert rule runs a query on a schedule: every <i>frequency</i>, it counts the matching rows in
            the last <i>lookback</i>, and fires when the count is over the threshold. This one counts failed dependency
            calls, here over the last two hours of your own telemetry. A fired alert resolves itself after{' '}
            {CLEAN_TO_RESOLVE} quiet checks.
          </p>
          <div className="tr-form">
            <label>
              Fire when more than{' '}
              <input
                type="number"
                min={0}
                max={500}
                value={rule.threshold}
                onChange={(e) => setRule({ ...rule, threshold: Number(e.target.value) })}
              />{' '}
              failures
            </label>
            {(['lookbackMs', 'frequencyMs'] as const).map((k) => (
              <label key={k}>
                {k === 'lookbackMs' ? 'in the last' : 'checked every'}{' '}
                <select value={rule[k]} onChange={(e) => setRule({ ...rule, [k]: Number(e.target.value) })}>
                  {[1, 5, 10, 15, 30, 60].map((m) => (
                    <option key={m} value={m * 60_000}>
                      {m} minute{m === 1 ? '' : 's'}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <ol className="tr-evals" aria-label="Evaluations of the rule">
            {evaluations.map((e) => (
              <li
                key={e.at}
                className={`${e.state}${e.next ? ' next' : ''}`}
                title={`${new Date(e.at).toISOString().slice(11, 16)}: ${e.count} in the window, ${e.next ? 'the next check' : e.state}`}
              >
                <span style={{ height: `${Math.min(100, (e.count / Math.max(1, rule.threshold + 1)) * 60)}%` }} />
              </li>
            ))}
          </ol>
          <p className="small">
            {(() => {
              const done = evaluations.filter((e) => !e.next);
              const first = done.find((e) => e.over);
              const coming = evaluations.find((e) => e.next);
              return (
                <>
                  {done.filter((e) => e.over).length} of {done.length} checks were over the threshold
                  {first ? `, the first at ${new Date(first.at).toISOString().slice(11, 16)} UTC` : ''}.
                  {coming &&
                    ` The next check, at ${new Date(coming.at).toISOString().slice(11, 16)} UTC, would see ${coming.count} so far${coming.over ? ' and fire' : ''}.`}
                </>
              );
            })()}
          </p>
          <h3>Six failures, and a rule for more than five in five minutes</h3>
          <p className="small">
            Three failures fall either side of 12:05. Checked every five minutes, each check sees three, so it never
            fires: <b>{puzzle[0].some((e) => e.over) ? 'it fired' : 'it stays quiet'}</b>. Checked every minute over the
            same five minutes, one window holds all six:{' '}
            <b>{puzzle[1].some((e) => e.over) ? 'it fires' : 'it stays quiet'}</b>. Checking more often costs more, so
            keep it for where minutes matter.
          </p>
        </section>
      )}

      <section className="card">
        <h2>5. How this backend does it, and how to send it to Azure</h2>
        <ul className="small">
          <li>
            <b>Spans and tables.</b> A request the backend serves is a server span (<code>AppRequests</code>); a call it
            makes is a client span (<code>AppDependencies</code>), as are spans you add yourself, such as{' '}
            <code>retrieve</code>; exceptions land in <code>AppExceptions</code> and counters in <code>AppMetrics</code>
            . The code is in <code>backend/app/core/otel.py</code> and <code>core/telemetry.py</code>.
          </li>
          <li>
            <b>Crossing a service.</b> The trace travels in one W3C header, <code>traceparent</code>: a version, the
            32-character trace id, the caller’s span id and a sampled flag. The caller writes it; the receiver must read
            it. Each response from this backend carries its own, so you can find a request by the id it sends back.
          </li>
          <li>
            <b>Name every service.</b> <code>OTEL_SERVICE_NAME</code> becomes the role name. Unnamed, every Python
            service shows as <code>unknown_service</code>, and in a shared workspace you cannot tell yours apart.
          </li>
          <li>
            <b>Record facts, not content.</b> Model names, counts and timings: anyone who can query the telemetry reads
            every attribute, so never a prompt, a reply or a secret. Keep attribute values few, because each distinct
            value is a separate series on a chart.
          </li>
          <li>
            <b>Sampling.</b> A busy service may keep only some traces. Before deciding a request was never traced, check
            the sampler. This backend keeps them all, in memory.
          </li>
          <li>
            <b>Sending it to Application Insights.</b> Set <code>APPLICATIONINSIGHTS_CONNECTION_STRING</code> and
            install <code>azure-monitor-opentelemetry-exporter</code>; the export signs in with your Azure login (Entra
            ID), so give it the Monitoring Metrics Publisher role instead of relying on the key in the string. In a new
            app the Azure Monitor distro does the same in one call:{' '}
            <code>configure_azure_monitor(credential=DefaultAzureCredential())</code>.
          </li>
        </ul>
      </section>
    </main>
  );
}
