import { useMemo, useState } from 'react';
import { DATES, EXAMPLES, GROUPS, TIER_LABEL, assess, type Duty, type Role } from './rules';
import './eu-ai-act.css';

function Duties({ title, items }: { title: string; items: Duty[] }) {
  if (!items.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul className="ai-duties">
        {items.map((d) => (
          <li key={`${d.article}-${d.title}`}>
            <b>{d.title}</b> <span className="ai-art">{d.article}</span>
            <div className="small">{d.detail}</div>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function EuAiActPage() {
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [role, setRole] = useState<Role>('deployer');
  const result = useMemo(() => assess(answers, role), [answers, role]);

  function load(name: string) {
    const ex = EXAMPLES.find((e) => e.name === name);
    if (!ex) return;
    setRole(ex.role);
    setAnswers(Object.fromEntries(ex.answers.map((id) => [id, true])));
  }

  return (
    <main className="page-eu-ai-act">
      <div className="kicker">Quality and safety · EU AI Act</div>
      <h1>Which part of the EU AI Act applies to your system?</h1>
      <p className="lede">
        Answer what your system does, and see its risk tier under the EU AI Act (Regulation (EU) 2024/1689), why, and
        what that asks of you as its provider or deployer. Fixed rules decide, not a model, so the same answers always
        give the same result.
      </p>
      <p className="ai-note" role="note">
        A guide to the right questions, not legal advice. The Act has exceptions and definitions this page simplifies,
        and the Commission proposed in November 2025 to move some dates. Check the current text, and a lawyer, before
        relying on it.
      </p>

      <div className="chips" aria-label="Examples">
        {EXAMPLES.map((e) => (
          <button key={e.name} type="button" className="chip-btn" onClick={() => load(e.name)}>
            {e.name}
          </button>
        ))}
        <button type="button" className="chip-btn" onClick={() => setAnswers({})}>
          Clear
        </button>
      </div>

      <div className="ai-layout">
        <section aria-label="Questions">
          <fieldset className="ai-role">
            <legend>Your role</legend>
            <label>
              <input type="radio" name="role" checked={role === 'provider'} onChange={() => setRole('provider')} />{' '}
              Provider: you build it, or put it on the market under your name
            </label>
            <label>
              <input type="radio" name="role" checked={role === 'deployer'} onChange={() => setRole('deployer')} />{' '}
              Deployer: you use it, under your own authority
            </label>
          </fieldset>
          {GROUPS.map((g) => (
            <fieldset key={g.id} className="ai-group">
              <legend>{g.title}</legend>
              <p className="small muted">{g.help}</p>
              {g.questions.map((q) => (
                <label key={q.id} className="ai-q">
                  <input
                    type="checkbox"
                    checked={!!answers[q.id]}
                    onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.checked }))}
                  />
                  <span>
                    {q.text} <span className="ai-art">{q.article}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </section>

        <section className={`card ai-result ${result.tier}`} aria-label="Result" aria-live="polite">
          <div className={`ai-tier ${result.tier}`}>{TIER_LABEL[result.tier]}</div>
          <p className="small muted">Applies from {result.applies_from}, as adopted.</p>
          <h3>Why</h3>
          <ul>
            {result.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <Duties
            title={`What it asks of you as ${role === 'provider' ? 'provider' : 'deployer'}`}
            items={result.duties}
          />
          <Duties title="Telling people" items={result.transparency} />
          <Duties title="As the provider of a general-purpose model" items={result.gpai} />
        </section>
      </div>

      <h2>When each part applies</h2>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>From</th>
              <th>What</th>
            </tr>
          </thead>
          <tbody>
            {DATES.map((d) => (
              <tr key={d.from}>
                <td>{d.from}</td>
                <td>{d.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        Dates as in the Regulation as adopted. In November 2025 the Commission proposed tying the high-risk dates to the
        availability of standards, which would move them later; the change needs the Parliament and the Council to
        agree.
      </p>
    </main>
  );
}
