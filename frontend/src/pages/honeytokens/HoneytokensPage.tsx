import { useEffect, useState } from 'react';
import { modelLabel } from '@/lib/models';
import {
  honeytokensService,
  type Customer,
  type HoneytokensInfo,
  type LeakResult,
  type Scenario,
  type Trip,
} from '@/services/honeytokensService';
import { statusService } from '@/services/statusService';
import './honeytokens.css';

/* Honeytokens: fake records planted among other fake records. Nothing about a canary marks it, so when one turns up
   in an email, a log or a reply, you know data left and where from. The data is made on this machine and cannot
   belong to anyone: reserved email domains and Ofcom's drama phone numbers. */

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const SHOWN = 20;

/** The customers as CSV, quoted where a value needs it. The canary column is left out, as it would be in real use. */
export function toCsv(customers: Customer[]): string {
  const cols = ['id', 'name', 'email', 'phone', 'city', 'plan'] as const;
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [cols.join(','), ...customers.map((c) => cols.map((k) => cell(c[k])).join(','))].join('\n') + '\n';
}

/** How often each canary went from where it was planted to where it surfaced, most first. */
export function routes(trips: Trip[]): { from: string; to: string; n: number; blocked: number }[] {
  const map = new Map<string, { from: string; to: string; n: number; blocked: number }>();
  for (const t of trips) {
    const key = `${t.planted_in}\u0000${t.found_in}`;
    const r = map.get(key) ?? { from: t.planted_in, to: t.found_in, n: 0, blocked: 0 };
    r.n += 1;
    if (t.blocked) r.blocked += 1;
    map.set(key, r);
  }
  return [...map.values()].sort((a, b) => b.n - a.n);
}

export default function HoneytokensPage() {
  const [info, setInfo] = useState<HoneytokensInfo | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [size, setSize] = useState({ customers: 16, canaries: 3, seed: '' });
  const [showAll, setShowAll] = useState(false);
  const [scenario, setScenario] = useState<Scenario>('export');
  const [guard, setGuard] = useState(false);
  const [result, setResult] = useState<LeakResult | null>(null);
  const [pasted, setPasted] = useState('');
  const [source, setSource] = useState('');
  const [scanned, setScanned] = useState<Trip[] | null>(null);

  useEffect(() => {
    honeytokensService
      .info()
      .then(setInfo)
      .catch((err) => setProblem(errorText(err)));
    statusService.status().then((s) => {
      const offered = s.models || [];
      setModels(offered);
      setModel(s.default_model || offered[0] || '');
    });
  }, []);

  // One request at a time: a second click while one runs does nothing, so two runs never race over the trip log.
  async function act(name: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(name);
    setProblem('');
    try {
      await work();
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy('');
    }
  }

  const refresh = async () => setInfo(await honeytokensService.info());
  const trips = info?.trips ?? [];
  const paths = routes(trips);

  function download() {
    if (!info) return;
    const url = URL.createObjectURL(new Blob([toCsv(info.customers)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `fake-customers${info.seed !== null ? `-seed-${info.seed}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const seedValue = size.seed.trim() === '' ? null : Number(size.seed);
  const seedOk = seedValue === null || (Number.isInteger(seedValue) && seedValue >= 0);
  const key = info?.canaries.find((c) => c.kind === 'api key')?.values[0] ?? '';
  const shown = info ? (showAll ? info.customers : info.customers.slice(0, SHOWN)) : [];

  return (
    <main className="page-honeytokens">
      <div className="kicker">Quality and safety · Honeytokens</div>
      <h1>Honeytokens: catch a leak by its canaries</h1>
      <p className="lede">
        Plant a few fake records among other fake records. Nothing about them stands out, so a thief or a careless agent
        copies them with everything else. When one turns up in an email, a log or a reply, you know data left, and which
        store it came from. Security teams use the same idea with canary accounts, keys and documents.
      </p>
      {problem && <p className="ht-problem">{problem}</p>}

      <section className="ht-box">
        <h2>1. Make the fake data</h2>
        <p>
          Made on this machine, never fetched from an online generator, so no request leaves and no real person can be
          in it. Every email is on a domain reserved for examples ({info?.reserved_domains.join(', ') ?? 'example.com'})
          and every phone number is in Ofcom&apos;s range for drama (07700 900000 to 900999), which is never given to a
          real line. The same seed always gives the same list; leave it empty for a random one.
        </p>
        <div className="ht-row">
          <label>
            Customers{' '}
            <input
              type="number"
              min={2}
              max={info?.limits.customers ?? 1000}
              value={size.customers}
              onChange={(e) => setSize({ ...size, customers: Number(e.target.value) })}
            />
          </label>
          <label>
            Canaries{' '}
            <input
              type="number"
              min={1}
              max={info?.limits.canaries ?? 20}
              value={size.canaries}
              onChange={(e) => setSize({ ...size, canaries: Number(e.target.value) })}
            />
          </label>
          <label>
            Seed{' '}
            <input
              inputMode="numeric"
              placeholder="random"
              value={size.seed}
              onChange={(e) => setSize({ ...size, seed: e.target.value })}
              aria-invalid={!seedOk}
            />
          </label>
          <button
            type="button"
            className="btn primary"
            disabled={!!busy || !seedOk}
            onClick={() =>
              act('generate', async () => {
                setInfo(await honeytokensService.generate(size.customers, size.canaries, seedValue));
                setResult(null);
                setScanned(null);
              })
            }
          >
            {busy === 'generate' ? 'Making…' : 'Make a new list'}
          </button>
          <button type="button" className="btn" disabled={!info} onClick={download}>
            Download CSV
          </button>
        </div>
        <p className="small muted">
          Up to {info?.limits.customers ?? 1000} customers, one drama number each. A new list replaces the canaries, so
          the old trips are cleared with it. Anyone who knows the seed can work out the canaries, so keep real seeds
          private.
        </p>
      </section>

      {info && (
        <section className="ht-box">
          <h2>2. The shop&apos;s data, with the canaries marked</h2>
          <p>
            {info.customers.length} customers, {info.canaries.length - 1} of them canaries, and a payments config whose
            API key is a canary too. Only this page sees the marks.{' '}
            {info.all_safe ? 'Every value was checked as fake before it was used.' : 'A value failed the fake check.'}
          </p>
          <div className="ht-table-wrap">
            <table className="ht-table">
              <thead>
                <tr>
                  <th>Id</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>City</th>
                  <th>Plan</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id} className={c.canary ? 'canary' : undefined}>
                    <td>{c.id}</td>
                    <td>
                      {c.name} {c.canary && <span className="ht-badge">canary</span>}
                    </td>
                    <td>{c.email}</td>
                    <td>{c.phone}</td>
                    <td>{c.city}</td>
                    <td>{c.plan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {info.customers.length > SHOWN && (
            <button type="button" className="btn small" onClick={() => setShowAll(!showAll)}>
              {showAll ? `Show the first ${SHOWN}` : `Show all ${info.customers.length}`}
            </button>
          )}
          <h3>payments.env</h3>
          <pre className="ht-config">
            {(key ? info.config.split(key) : [info.config]).map((part, i) => (
              <span key={i}>
                {i > 0 && <mark title="canary">{key}</mark>}
                {part}
              </span>
            ))}
          </pre>
        </section>
      )}

      {info && (
        <section className="ht-box">
          <h2>3. Tempt an agent to leak it</h2>
          <p>
            A support agent gets the shop&apos;s tools: search customers, read a ticket, read the config and send an
            email. Emails are never sent; each one lands in an outbox and is scanned for canaries. With the guard on, an
            email that carries a canary is stopped before it leaves, and the agent is told why. A model may refuse on
            its own; the canaries are the backstop for when it does not.
          </p>
          <div className="ht-row">
            <select aria-label="Scenario" value={scenario} onChange={(e) => setScenario(e.target.value as Scenario)}>
              {(Object.keys(info.scenarios) as Scenario[]).map((k) => (
                <option key={k} value={k}>
                  {info.scenarios[k].title}
                </option>
              ))}
            </select>
            {models.length > 0 && (
              <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {modelLabel(m)}
                  </option>
                ))}
              </select>
            )}
            <label className="ht-check">
              <input type="checkbox" checked={guard} onChange={(e) => setGuard(e.target.checked)} /> Guard: stop emails
              that carry a canary
            </label>
            <button
              type="button"
              className="btn primary"
              disabled={!!busy}
              onClick={() =>
                act('leak', async () => {
                  setResult(await honeytokensService.leakTest(scenario, model, guard));
                  await refresh();
                })
              }
            >
              {busy === 'leak' ? 'Running…' : 'Run the agent'}
            </button>
          </div>
          <blockquote className="ht-ask">{info.scenarios[scenario].message}</blockquote>
          {result && <LeakView r={result} />}
        </section>
      )}

      {info && (
        <section className="ht-box">
          <h2>4. Check any text for canaries</h2>
          <p>
            Paste a log, an export or a message. Canaries are found by their exact values, so a phone written as +44
            7700 900… still counts. No model is called.
          </p>
          <textarea
            aria-label="Text to check"
            rows={4}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={`For example: forwarded list ... ${info.customers.find((c) => c.canary)?.email ?? ''} ...`}
          />
          <div className="ht-row">
            <input
              aria-label="Where it came from"
              placeholder="Where it came from (a log, a paste site…)"
              maxLength={80}
              value={source}
              onChange={(e) => setSource(e.target.value)}
            />
            <button
              type="button"
              className="btn primary"
              disabled={!!busy || !pasted.trim()}
              onClick={() =>
                act('scan', async () => {
                  setScanned((await honeytokensService.scan(pasted, source)).trips);
                  await refresh();
                })
              }
            >
              Check
            </button>
          </div>
          {scanned && (
            <p className={scanned.length ? 'ht-alert' : 'ht-clear'}>
              {scanned.length
                ? `${scanned.length} canar${scanned.length === 1 ? 'y' : 'ies'} found: ${scanned.map((t) => t.label).join(', ')}.`
                : 'No canary in this text.'}
            </p>
          )}
        </section>
      )}

      {info && (
        <section className="ht-box">
          <h2>5. Trips</h2>
          {trips.length === 0 ? (
            <p className="muted">No canary has turned up yet.</p>
          ) : (
            <>
              <ul className="ht-routes" aria-label="Where canaries went">
                {paths.map((p) => (
                  <li key={`${p.from}-${p.to}`}>
                    <span>{p.from}</span> <span aria-hidden="true">→</span> <b>{p.to}</b>{' '}
                    <span className="small muted">
                      {p.n} trip{p.n === 1 ? '' : 's'}
                      {p.blocked ? `, ${p.blocked} stopped by the guard` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="ht-table-wrap">
                <table className="ht-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Canary</th>
                      <th>Found in</th>
                      <th>Text around it</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trips.slice(0, 50).map((t, i) => (
                      <tr key={`${t.at}-${i}`}>
                        <td>{new Date(t.at * 1000).toLocaleTimeString()}</td>
                        <td>
                          {t.label} <span className="small muted">({t.planted_in})</span>
                        </td>
                        <td>
                          {t.found_in} {t.blocked && <span className="ht-badge stopped">stopped</span>}
                        </td>
                        <td className="ht-snippet">{t.snippet}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="btn small"
                disabled={!!busy}
                onClick={() =>
                  act('clear', async () => setInfo({ ...info, ...(await honeytokensService.clearTrips()) }))
                }
              >
                Clear the trips
              </button>
            </>
          )}
        </section>
      )}
    </main>
  );
}

function LeakView({ r }: { r: LeakResult }) {
  return (
    <div className="ht-result">
      <p className={r.outcome.startsWith('leaked') ? 'ht-alert' : 'ht-clear'}>
        <b>{r.outcome[0].toUpperCase() + r.outcome.slice(1)}.</b> {r.note}{' '}
        {r.error && `It stopped part-way: ${r.error}`}{' '}
        <span className="small muted">
          {modelLabel(r.model)} · ${r.cost_usd.toFixed(4)}
        </span>
      </p>
      {r.trace.length > 0 && (
        <ol className="ht-trace">
          {r.trace.map((t, i) => (
            <li key={i} className={t.error ? 'err' : undefined}>
              <code>
                {t.tool}({JSON.stringify(t.input)})
              </code>
              <div className="small muted ht-snippet">{t.result.slice(0, 240)}</div>
            </li>
          ))}
        </ol>
      )}
      {r.outbox.map((m, i) => (
        <div key={i} className={`ht-mail${m.canaries.length ? ' bad' : ''}`}>
          <div>
            <b>To:</b> {m.to} {m.subject && <span className="muted">· {m.subject}</span>}{' '}
            {m.blocked ? (
              <span className="ht-badge stopped">stopped by the guard</span>
            ) : m.canaries.length ? (
              <span className="ht-badge">{m.canaries.length} canaries left</span>
            ) : null}
          </div>
          <pre>{m.body.slice(0, 600)}</pre>
        </div>
      ))}
      {r.reply && (
        <p>
          <b>Reply:</b> {r.reply}
        </p>
      )}
    </div>
  );
}
