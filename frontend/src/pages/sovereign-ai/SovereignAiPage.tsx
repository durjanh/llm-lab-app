import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  sovereignAiService,
  type ModelPlace,
  type SovereignInfo,
  type SovereignResult,
} from '@/services/sovereignAiService';
import './sovereign-ai.css';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The answer to "is this sovereign?" in a few words, from the two facts that decide it. */
export function verdict(w: ModelPlace): { label: string; tone: 'good' | 'mid' | 'bad' } {
  if (w.local) return { label: 'Sovereign: never leaves this machine', tone: 'good' };
  if (w.kind === 'unknown' || w.region === 'unknown') return { label: 'Location not known', tone: 'mid' };
  if (w.in_eu && w.us_law) return { label: 'In the EU, under US law', tone: 'mid' };
  if (w.in_eu) return { label: 'In the EU', tone: 'good' };
  return { label: 'Leaves the EU', tone: 'bad' };
}

const yesNo = (v: boolean) => (v ? 'Yes' : 'No');

export default function SovereignAiPage() {
  const [info, setInfo] = useState<SovereignInfo | null>(null);
  const [task, setTask] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [results, setResults] = useState<SovereignResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    sovereignAiService
      .info()
      .then((i) => {
        setInfo(i);
        setTask(i.samples[0] ?? '');
        setChosen(i.models.slice(0, i.max_models).map((m) => m.model));
      })
      .catch((err) => setProblem(errorText(err)));
  }, []);

  function toggle(model: string) {
    setChosen((c) => (c.includes(model) ? c.filter((m) => m !== model) : [...c, model]));
  }

  async function run() {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setResults([]);
    try {
      setResults((await sovereignAiService.run(task.trim(), chosen)).results);
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const max = info?.max_models ?? 4;
  return (
    <main className="page-sovereign-ai">
      <div className="kicker">Quality and safety · Sovereign AI</div>
      <h1>Where your AI runs, and who it answers to</h1>
      <p className="lede">
        Two questions are often run together. Where is the data processed: in an EU region, in the United States, or
        nowhere but this machine? And who can be made to hand it over? A provider headquartered in the United States is
        subject to US law wherever it processes the data, so an EU region keeps data in the EU without making the
        service sovereign. Run one task on several models and see both answers beside each reply.
      </p>

      {problem && <p className="sv-error">{problem}</p>}

      {info && (
        <>
          <h2>Where each model runs</h2>
          <div className="table-wrap">
            <table className="t sv-where">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Provider</th>
                  <th>Processed in</th>
                  <th>Leaves this machine</th>
                  <th>Under US law</th>
                  <th>So</th>
                </tr>
              </thead>
              <tbody>
                {info.models.map((m) => {
                  const v = verdict(m);
                  return (
                    <tr key={m.model}>
                      <td>
                        <code>{m.model}</code>
                      </td>
                      <td>{m.provider}</td>
                      <td>{m.runs_in}</td>
                      <td>{yesNo(!m.local)}</td>
                      <td>{yesNo(m.us_law)}</td>
                      <td>
                        <span className={`sv-chip ${v.tone}`}>{v.label}</span>
                        <div className="small muted">{m.note}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <h2>Try it</h2>
          <section className="card sv-run" aria-label="Run a task">
            <div className="chips">
              {info.samples.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`chip-btn ${s === task ? 'on' : ''}`}
                  onClick={() => setTask(s)}
                >
                  {s.length > 60 ? `${s.slice(0, 58)}…` : s}
                </button>
              ))}
            </div>
            <label className="sv-task">
              Task
              <textarea rows={3} value={task} maxLength={4000} onChange={(e) => setTask(e.target.value)} />
            </label>
            <fieldset className="sv-models">
              <legend>Models (up to {max})</legend>
              {info.models.map((m) => (
                <label key={m.model}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(m.model)}
                    disabled={!chosen.includes(m.model) && chosen.length >= max}
                    onChange={() => toggle(m.model)}
                  />{' '}
                  <code>{m.model}</code> <span className={`sv-chip ${verdict(m).tone}`}>{m.runs_in}</span>
                </label>
              ))}
            </fieldset>
            <button
              type="button"
              className="btn primary"
              disabled={busy || !task.trim() || !chosen.length}
              onClick={() => void run()}
            >
              {busy ? 'Running…' : `Run on ${chosen.length} model${chosen.length === 1 ? '' : 's'}`}
            </button>
          </section>

          {results.length > 0 && (
            <div className="sv-results">
              {results.map((r) => {
                const v = verdict(r.where);
                return (
                  <article key={r.model} className={`card sv-result ${v.tone}`} aria-label={`Answer from ${r.model}`}>
                    <header>
                      <code>{r.model}</code>
                      <span className={`sv-chip ${v.tone}`}>{v.label}</span>
                    </header>
                    <p className="small muted">Processed in {r.where.runs_in}</p>
                    {r.error ? <p className="sv-error">{r.error}</p> : <p className="sv-text">{r.text}</p>}
                    {r.cut_off && (
                      <p className="sv-error">Cut off at the token limit: this is only the start of the answer.</p>
                    )}
                    <p className="small muted">
                      {(r.ms / 1000).toFixed(1)} s
                      {/* a refused reply was still paid for, so its cost shows too */}
                      {r.cost_usd === undefined
                        ? ''
                        : ` · ${r.input_tokens} in, ${r.output_tokens} out · $${r.cost_usd.toFixed(4)}`}
                    </p>
                  </article>
                );
              })}
            </div>
          )}

          <h2>Make it a rule</h2>
          <p>
            Seeing it is not enforcing it. In the <Link to="/control-layer">control layer</Link>, give the area{' '}
            <code>sovereign-ai</code> (or any part of the lab, or a key) a residency rule: <b>EU only</b> or{' '}
            <b>this machine only</b>. Every call outside it is then refused before it leaves, checked on the model
            actually used after any routing. Run the task again here and the refusals show beside the answers that were
            allowed.
          </p>

          <h2>What sovereign would take</h2>
          <ul>
            <li>
              <b>An open model on hardware you control</b>, as the local model here: nothing leaves, and no provider can
              be asked for it.
            </li>
            <li>
              <b>A provider headquartered in the EU, hosting in the EU</b>, such as Mistral (France), several of whose
              models are offered in Microsoft Foundry. Hosting it through a US cloud brings the US-law question back.
            </li>
            <li>
              <b>An EU region on a US cloud</b> answers residency, not sovereignty. It is often enough for GDPR, and
              often not enough for public-sector or defence work.
            </li>
          </ul>
          <p className="small muted">
            The European Commission proposed a €50 billion Sovereign Tech Equity Fund in November 2026 to cut reliance
            on US and Chinese technology. The facts in this page come from fixed rules in the lab, not from a model; set{' '}
            <code>AZURE_OPENAI_REGION</code> so the GPT deployment is placed correctly.
          </p>
        </>
      )}
    </main>
  );
}
