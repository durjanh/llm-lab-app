import { useEffect, useRef, useState } from 'react';
import { errorText } from '@/lib/format';
import { genieService as svc, type GenieBenchmark, type GenieEvent, type GenieSpace } from '@/services';
import { Activity } from './Activity';
import { Locked } from './Locked';

/* Benchmarks: questions whose right SQL is known. A run asks Genie each one in a fresh conversation and compares its
   result with the benchmark's, so a change to the space can be measured before and after. */

type Outcome = Extract<GenieEvent, { type: 'benchmark' }>;

const VERDICT = { good: 'Good', bad: 'Bad', error: 'Error' } as const;

export function BenchmarksTab({
  space,
  onSaved,
  model,
}: {
  space: GenieSpace;
  onSaved: (s: GenieSpace) => void;
  model?: string;
}) {
  const [items, setItems] = useState<GenieBenchmark[]>(space.benchmarks);
  const [results, setResults] = useState<Record<string, Outcome>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [doing, setDoing] = useState('');
  const [score, setScore] = useState('');
  const [said, setSaid] = useState('');
  const busy = useRef(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function save() {
    setSaid('');
    try {
      const s = await svc.saveSpace({ benchmarks: items.filter((b) => b.question.trim() && b.sql.trim()) });
      onSaved(s);
      setItems(s.benchmarks);
      setSaid('Saved.');
    } catch (err) {
      setSaid(errorText(err));
    }
  }

  async function run() {
    if (busy.current) return;
    busy.current = true;
    setResults({});
    setScore('');
    setSaid('');
    abort.current = new AbortController();
    try {
      await svc.runBenchmarks(
        model,
        (e) => {
          if (e.type === 'running') setRunning(e.id);
          else if (e.type === 'working') setDoing(e.label);
          else if (e.type === 'benchmark') setResults((r) => ({ ...r, [e.id]: e }));
          else if (e.type === 'done') setScore(`${e.good} of ${e.total} good, for $${e.cost_usd.toFixed(4)}.`);
          else if (e.type === 'error') setSaid(e.message);
        },
        abort.current.signal,
      );
    } catch (err) {
      setSaid(errorText(err));
    } finally {
      busy.current = false;
      setRunning(null);
      setDoing('');
    }
  }

  return (
    <div className="gn-bench">
      <p className="small">
        Each benchmark is a question and the SQL that answers it correctly. A run asks Genie every question with the
        space as it is saved, runs both queries, and calls an answer good when its result has the same rows and values
        (column names and order aside). Run it before and after changing an instruction to see what the change did. It
        asks the model at least once per question.
      </p>
      {!space.editable && <Locked />}
      <div className="gn-save">
        <button className="btn primary" disabled={!!running} onClick={() => void run()}>
          Run the benchmarks
        </button>
        {space.editable && (
          <>
            <button className="btn" onClick={() => void save()}>
              Save the benchmarks
            </button>
            <button className="btn" onClick={() => setItems([...items, { question: '', sql: '' }])}>
              Add a benchmark
            </button>
          </>
        )}
        {score && <b role="status">{score}</b>}
        {said && <span className="small">{said}</span>}
      </div>
      <fieldset className="gn-fields" disabled={!space.editable}>
        {items.map((b, i) => {
          const r = b.id ? results[b.id] : undefined;
          return (
            <div key={b.id ?? `new-${i}`} className={`gn-bench-item ${r?.verdict ?? ''}`}>
              <div className="gn-row">
                <input
                  aria-label={`Benchmark ${i + 1} question`}
                  value={b.question}
                  maxLength={500}
                  onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))}
                />
                <span className="gn-verdict">
                  {running === b.id ? `${doing || 'Running'}…` : r ? VERDICT[r.verdict] : ''}
                </span>
                <button
                  className="gn-x"
                  aria-label={`Remove benchmark ${i + 1}`}
                  onClick={() => setItems(items.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
              <textarea
                aria-label={`Benchmark ${i + 1} SQL`}
                rows={2}
                value={b.sql}
                onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, sql: e.target.value } : x)))}
              />
              {r && (
                <details className="small">
                  <summary>What Genie did</summary>
                  {r.detail && <p>{r.detail}</p>}
                  {r.answer && <p>{r.answer}</p>}
                  {r.steps && <Activity steps={r.steps} />}
                  <p>
                    <b>Genie's SQL:</b>
                  </p>
                  <pre>{r.got?.sql ?? 'none: it ran no query'}</pre>
                  {r.got && r.expected && (
                    <p>
                      Genie returned {r.got.rows.length} row{r.got.rows.length === 1 ? '' : 's'} (
                      {r.got.columns.join(', ')}); the benchmark expects
                      {` ${r.expected.rows.length}`} ({r.expected.columns.join(', ')}).
                    </p>
                  )}
                </details>
              )}
            </div>
          );
        })}
      </fieldset>
    </div>
  );
}
