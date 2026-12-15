import { useEffect, useState } from 'react';
import { errorText, pct } from '@/lib/format';
import { type HalfIndexResult, type IndexLabResult, vectorDbService } from '@/services/vectorDbService';
import { size } from './memory';

/* The index lab: shrink the HNSW index to half precision, check the exact answers agree at both precisions, and
   measure recall against an exact search as hnsw.ef_search rises. Every number is measured on this database. */

function Bar({ value, label, kind }: { value: number; label: string; kind: 'full' | 'half' }) {
  const [shown, setShown] = useState(0); // grows from nothing when the numbers arrive
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(value));
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <div className={`vd-recall-bar ${kind}`} title={`${label}: ${pct(value)}`}>
      <div style={{ width: `${shown * 100}%` }} />
      <span>{pct(value)}</span>
    </div>
  );
}

/** What a build or drop came to, in words. */
export function builtMessage(r: HalfIndexResult): string {
  if (r.busy) return 'Another build is running (the page or tools/vector-index.sh). Try again when it ends.';
  if (r.error) return r.error;
  if (r.dropped) return 'The half-precision index is dropped.';
  return `Built in ${r.ms} ms: ${size(r.bytes ?? 0)}, against ${size(r.full_bytes ?? 0)} for the full index.`;
}

export function IndexLab({
  collections,
  initial,
  dims,
  onChanged,
}: {
  collections: string[];
  initial: string;
  dims: number;
  onChanged: () => void;
}) {
  const [chosen, setChosen] = useState(initial);
  // What is shown is what is measured: a choice no longer stored (or an initial one never was) falls to the first.
  const collection = collections.includes(chosen) ? chosen : (collections[0] ?? chosen);
  const [k, setK] = useState(5);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [built, setBuilt] = useState<HalfIndexResult | null>(null);
  const [lab, setLab] = useState<IndexLabResult | null>(null);

  async function run<T>(label: string, task: () => Promise<T>): Promise<T | undefined> {
    setBusy(label);
    setError('');
    try {
      return await task();
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy('');
    }
  }
  async function half(action: 'build' | 'drop') {
    const r = await run(action === 'build' ? 'Building the half-precision index…' : 'Dropping it…', () =>
      vectorDbService.halfIndex(action),
    );
    if (r) {
      setBuilt(r);
      setLab(null);
      onChanged();
    }
  }
  async function measure() {
    const r = await run('Measuring recall…', () => vectorDbService.indexLab(collection, k));
    if (r) setLab(r);
  }

  return (
    <section className="vd-lab" id="index-lab">
      <h2>Index lab: shrink, verify, tune</h2>
      <ol className="vd-facts">
        <li>
          <b>Shrink the index.</b> A half-precision index stores each number in 2 bytes (
          <span className="mono">halfvec</span>) instead of 4, beside the full one:{' '}
          <span className="mono">
            CREATE INDEX CONCURRENTLY … USING hnsw ((embedding::halfvec({dims})) halfvec_cosine_ops)
          </span>
          . CONCURRENTLY lets searches carry on while it builds.
        </li>
        <li>
          <b>Verify the answers.</b> Compare the exact top k at both precisions: if they agree, half precision loses
          nothing that matters here.
        </li>
        <li>
          <b>Tune the search.</b> Recall is the share of the exact top k an index returns. Raise{' '}
          <span className="mono">hnsw.ef_search</span> (40 by default) and it finds more of them, at more work per
          search. Here each of the collection’s own chunks is a question.
        </li>
      </ol>
      <div className="vd-row">
        <button type="button" className="btn" disabled={!!busy} onClick={() => void half('build')}>
          Build the half-precision index
        </button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => void half('drop')}>
          Drop it
        </button>
        <select value={collection} onChange={(e) => setChosen(e.target.value)} aria-label="Collection to measure">
          {(collections.length ? collections : [collection]).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select value={k} onChange={(e) => setK(Number(e.target.value))} aria-label="Top k to measure">
          {[3, 5, 10].map((n) => (
            <option key={n} value={n}>
              top {n}
            </option>
          ))}
        </select>
        <button type="button" className="btn primary" disabled={!!busy} onClick={() => void measure()}>
          Measure recall
        </button>
      </div>
      {busy && <p className="small muted">{busy}</p>}
      {error && <p className="vd-bad small">{error}</p>}
      {built && <p className="small">{builtMessage(built)}</p>}
      {lab?.busy && <p className="small">Another measurement is running (another tab, or the script). Try again.</p>}
      {lab && !lab.busy && !lab.questions && (
        <p className="small">No chunks in collection {collection} to measure: add documents or load a sample first.</p>
      )}
      {lab && lab.questions > 0 && (
        <div className="vd-lab-result">
          <p className="small">
            {lab.questions} questions, top {lab.k}. The exact answers at half and full precision agree{' '}
            <b>{pct(lab.precision_overlap ?? 0)}</b>. Index sizes: full {size(lab.sizes.full ?? 0)}
            {lab.sizes.half ? `, half ${size(lab.sizes.half)}` : ' (no half-precision index yet: build it to compare)'}.
          </p>
          <div className="table-wrap">
            <table className="t vd-recall">
              <thead>
                <tr>
                  <th className="num">ef_search</th>
                  <th>Full precision recall</th>
                  {lab.half_index && <th>Half precision recall</th>}
                  <th className="num">{lab.half_index ? 'Rows back (full / half)' : 'Rows back'}</th>
                </tr>
              </thead>
              <tbody>
                {lab.recall.map((r) => (
                  <tr key={r.ef_search}>
                    <td className="num mono">{r.ef_search}</td>
                    <td>
                      <Bar value={r.full} label={`ef_search ${r.ef_search}, full`} kind="full" />
                    </td>
                    {lab.half_index && (
                      <td>
                        {r.half !== undefined && (
                          <Bar value={r.half} label={`ef_search ${r.ef_search}, half`} kind="half" />
                        )}
                      </td>
                    )}
                    <td className="num">
                      {r.full_returned}
                      {lab.half_index && ` / ${r.half_returned ?? '–'}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">
            With iterative scans off, the index hands over at most ef_search rows before the WHERE clause runs, so a
            small ef_search on a table shared by several collections returns fewer than k: “rows back” counts them. That
            is what <span className="mono">hnsw.iterative_scan</span> fixes, and why the search above turns it on.
          </p>
        </div>
      )}
    </section>
  );
}
