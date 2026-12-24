import { useState } from 'react';
import { downloadBlob } from '@/lib/download';
import type { GenieResult, Viz } from '@/services';
import { Chart } from '@/components/chart/Chart';
import { period } from './period';
import { Star } from './Star';

/* One query result: a chart by default (the one the model chose, or one picked for it), any other kind on demand, the
   table, the SQL that made it, and a CSV of the rows. */

export const KINDS: [Viz['kind'], string][] = [
  ['bar', 'Bar'],
  ['hbar', 'Horizontal'],
  ['stacked', 'Stacked'],
  ['line', 'Line'],
  ['area', 'Area'],
  ['pie', 'Pie'],
  ['scatter', 'Scatter'],
  ['number', 'Number'],
  ['table', 'Table'],
];

const numeric = (result: GenieResult, c: string) =>
  result.rows.some((r) => typeof r[c] === 'number') &&
  result.rows.every((r) => r[c] === null || typeof r[c] === 'number');

/** The chart asked for, with x and y filled in from the result when the chart did not name them. */
export function vizFor(kind: Viz['kind'], result: GenieResult, base: Viz | null): Viz {
  const values = result.columns.filter((c) => numeric(result, c));
  const labels = result.columns.filter((c) => !values.includes(c));
  const x = base?.x && result.columns.includes(base.x) ? base.x : (labels[0] ?? null);
  if (kind === 'scatter' && values.length > 1) {
    return { kind, title: base?.title ?? '', x: values[0], y: [values[1]], series: null }; // two measures, a point a row
  }
  const y = base?.y?.length ? base.y : values.slice(0, kind === 'pie' || kind === 'number' ? 1 : 3);
  return { kind, title: base?.title ?? '', x, y, series: kind === 'pie' ? null : (base?.series ?? null) };
}

/** The rows as CSV: every value quoted when it holds a comma, a quote or a line break. */
export function toCsv(result: GenieResult): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    result.columns.map(cell).join(','),
    ...result.rows.map((r) => result.columns.map((c) => cell(r[c])).join(',')),
  ].join('\n');
}

export function ResultCard({
  result,
  chart,
  trusted,
  name = 'genie-result',
  onAdd,
}: {
  result: GenieResult;
  chart: Viz | null;
  trusted?: string | null;
  name?: string;
  onAdd?: (viz: Viz) => Promise<boolean>; // keeps it on the dashboard as it is shown; whether it was added
}) {
  const [kind, setKind] = useState<Viz['kind'] | null>(null);
  const [added, setAdded] = useState<Viz['kind'][]>([]);
  const [adding, setAdding] = useState(false);
  const rows = `${result.row_count} row${result.row_count === 1 ? '' : 's'}`;
  const columns = `${result.columns.length} column${result.columns.length === 1 ? '' : 's'}`;
  const shown = vizFor(kind ?? chart?.kind ?? 'table', result, chart);
  const kept = added.includes(shown.kind);
  const covers = shown.kind === 'number' ? '' : period(result, chart?.x);
  return (
    <div className="gn-result">
      <div className="gn-result-bar">
        <span className="small muted">
          {rows}
          {result.truncated && ', first ones only'}
        </span>
        {trusted && (
          <span className="gn-trusted" title="From a query the space's authors checked">
            Trusted: {trusted}
          </span>
        )}
        <span className="gn-result-do">
          {onAdd && (
            <button
              className={`btn small gn-star${kept ? ' on' : ''}`}
              disabled={adding || kept}
              onClick={async () => {
                setAdding(true);
                if (await onAdd(shown)) setAdded((all) => [...all, shown.kind]);
                setAdding(false);
              }}
            >
              <Star size={14} />
              {kept ? 'On the dashboard' : 'Add to dashboard'}
            </button>
          )}
          <button
            className="btn small"
            onClick={() => downloadBlob(new Blob([toCsv(result)], { type: 'text/csv' }), `${name}.csv`)}
          >
            Download CSV
          </button>
        </span>
        <span className="gn-kinds" role="group" aria-label="Show as">
          {KINDS.map(([k, name]) => (
            <button
              key={k}
              className={shown.kind === k ? 'on' : ''}
              aria-pressed={shown.kind === k}
              onClick={() => setKind(k)}
            >
              {name}
            </button>
          ))}
        </span>
      </div>
      {covers && <p className="gn-period">{covers}</p>}
      <Chart rows={result.rows} columns={result.columns} viz={shown} />
      <details className="gn-sql">
        <summary className="small">Show the SQL</summary>
        <p className="small muted">
          {trusted && 'The space’s authors checked this query. '}
          {result.truncated ? 'The first ' : 'All '}
          {rows} and {columns} above came from this one query, and every chart type draws those same rows. PostgreSQL
          also leaves out any rows you may not see, so that is not in the SQL.
        </p>
        <pre>{result.sql}</pre>
      </details>
    </div>
  );
}
