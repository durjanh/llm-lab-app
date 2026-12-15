import { useState } from 'react';
import { errorText } from '@/lib/format';
import type { VectorSearchResult } from '@/services/vectorDbService';

/* How PostgreSQL ran the search by meaning: the plan it chose, and the plan watched changing. A small table is read
   straight through and sorted whatever its indexes, so the backend also asks for the plans a large table gets: with
   the index ranking the rows, with the filters' indexes narrowing them first, and sorted by Euclidean distance, which
   the cosine index cannot serve. The plan with no HNSW index is asked for with a button, not every search: getting
   it drops the index inside a transaction that is always rolled back, which locks the table for a moment. */

function Plan({ title, plan, children }: { title: string; plan: string; children: React.ReactNode }) {
  return (
    <div className="vd-plan">
      <h3>{title}</h3>
      <p className="small muted">{children}</p>
      <pre>{plan}</pre>
    </div>
  );
}

export function Plans({
  found,
  before,
}: {
  found: VectorSearchResult;
  before: () => Promise<{ plan: string | null }>;
}) {
  const index = `chunks_${found.dims}_embedding`;
  const [shown, setShown] = useState<{ plan?: string | null; busy?: boolean; error?: string }>({});
  async function showBefore() {
    setShown({ busy: true });
    try {
      setShown({ plan: (await before()).plan });
    } catch (e) {
      setShown({ error: errorText(e) });
    }
  }
  return (
    <>
      <details className="vd-sql">
        <summary>How PostgreSQL ran the search by meaning (EXPLAIN)</summary>
        <pre>{found.plan}</pre>
        <p className="small muted">
          With a few hundred chunks, Postgres usually finds the collection’s rows by an ordinary index and sorts them by
          distance: exact, and quick enough. With many thousands, the plan switches to{' '}
          <span className="mono">Index Scan using {index}</span>, the HNSW graph, which looks at a small part of the
          table and is approximate: it can miss a close match now and then in exchange for speed.
        </p>
      </details>
      {found.plan_ranked && (
        <details className="vd-sql vd-plans">
          <summary>Watching the plan change: before and after the HNSW index</summary>
          <p className="small">
            The same search, planned as on a large table, where reading every row and sorting it costs too much. A cost
            of 10,000,000,000 or more is PostgreSQL pricing a step it was told to avoid: it had no other way.
          </p>
          <div className="vd-plan-grid">
            <div className="vd-plan">
              <h3>Before the index</h3>
              {shown.plan ? (
                <>
                  <p className="small muted">
                    No index can give the rows in order of distance, so every candidate is read and sorted.
                  </p>
                  <pre>{shown.plan}</pre>
                </>
              ) : (
                <>
                  <p className="small muted">
                    {shown.plan === null
                      ? 'The table was busy, or its index could not be dropped for a moment. Try again.'
                      : 'The index is dropped inside a transaction that is always rolled back, so it is never really gone; the table is locked for a moment while it is.'}
                  </p>
                  {shown.error && <p className="vd-bad small">{shown.error}</p>}
                  <button type="button" className="btn" disabled={shown.busy} onClick={() => void showBefore()}>
                    {shown.busy ? 'Planning…' : 'Show the plan without the index'}
                  </button>
                </>
              )}
            </div>
            <Plan title="After: HNSW ranks the rows" plan={found.plan_ranked}>
              <span className="mono">Index Scan using {index}</span> with <span className="mono">Order By</span>: the
              graph hands rows over nearest first, and any filter is checked as they come.
            </Plan>
            {found.plan_filtered && (
              <Plan title="Or: the filters’ indexes first" plan={found.plan_filtered}>
                The B-tree (region, date) or GIN (tags, metadata) narrows the rows, then the few left are sorted
                exactly. A planner picks this when the filter keeps only a few rows.
              </Plan>
            )}
            {found.plan_euclidean && (
              <Plan title="Sorted by Euclidean distance (<->)" plan={found.plan_euclidean}>
                The index was built with <span className="mono">vector_cosine_ops</span>, so it serves{' '}
                <span className="mono">&lt;=&gt;</span> only. Sorting by <span className="mono">&lt;-&gt;</span> falls
                back to a sort. Match the operator class to the query, and confirm the plan with EXPLAIN.
              </Plan>
            )}
          </div>
        </details>
      )}
    </>
  );
}
