import { useCallback, useEffect, useState } from 'react';
import { errorText, fileSize, n0 } from '@/lib/format';
import { genieService as svc, type GenieSize } from '@/services';
import { when } from './retrieved';

/* How much data is behind the answers: records and size on disk, so an answer's time can be read against them. The
   figures are measured at most twice a day and stored, because counting millions of rows for every visitor would slow
   down the questions it is there to explain. */

/** 6,804,000 as "6.8 million"; smaller numbers in full. */
export const roughly = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n0(n));

function took(ms: number): string {
  if (ms < 1) return 'under 1 ms';
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function SizeLine() {
  const [found, setFound] = useState<GenieSize | null>(null);
  const [error, setError] = useState('');
  const [measuring, setMeasuring] = useState(false);
  const load = useCallback(async (measure: boolean) => {
    setMeasuring(true);
    setError('');
    try {
      setFound(await svc.size(measure));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setMeasuring(false);
    }
  }, []);
  useEffect(() => void load(false), [load]);

  if (!found)
    return (
      <p className="small muted">
        {error || 'Reading how much data there is…'}{' '}
        {error && (
          <button className="btn small" onClick={() => void load(false)}>
            Try again
          </button>
        )}
      </p>
    );
  return (
    <details className="gn-size small">
      <summary>
        <b>{roughly(found.rows)} records</b>, {fileSize(found.data_bytes + found.index_bytes)} on disk{' '}
        <span className="muted">
          measured {when(found.at)}
          {found.stale && ', and the data has changed since'}
        </span>
      </summary>
      <div className="gn-size-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Table</th>
              <th scope="col">Records</th>
              <th scope="col">Data</th>
              <th scope="col">Indexes</th>
              <th scope="col">Time to count</th>
            </tr>
          </thead>
          <tbody>
            {found.tables.map((t) => (
              <tr key={t.table}>
                <th scope="row">
                  <code>{t.table}</code>
                </th>
                <td>{n0(t.rows)}</td>
                <td>{fileSize(t.data_bytes)}</td>
                <td>{fileSize(t.index_bytes)}</td>
                <td>{took(t.count_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Every record in the source tables, whoever may see it. The whole database, with the lab’s other data, is{' '}
        {fileSize(found.database_bytes)}. Counted again at most twice a day; each answer’s Activity log has the time its
        own queries took.
      </p>
      <button className="btn small" disabled={measuring} onClick={() => void load(true)}>
        {measuring ? 'Measuring…' : 'Measure now'}
      </button>{' '}
      {error && <span className="err">{error}</span>}
    </details>
  );
}
