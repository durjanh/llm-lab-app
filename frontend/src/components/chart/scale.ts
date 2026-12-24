/* What the charts share: a column's name and unit, numbers as people read them, axis ticks, and rows as series. */
import type { DataQueryResult as QueryResult, Viz } from '@/services';

export type Rows = QueryResult['rows'];
export const COLOURS = [
  'var(--s1)',
  'var(--s2)',
  'var(--s3)',
  'var(--s4)',
  'var(--s5)',
  '#a855f7',
  '#14b8a6',
  '#eab308',
];
export const colour = (i: number) => COLOURS[i % COLOURS.length];

/** A column's unit, from how its name ends: sales_gbp is in pounds, late_pct a percentage. */
const UNITS: Record<string, [string, string]> = { gbp: ['£', ''], usd: ['$', ''], pct: ['', '%'] };
const unitOf = (col: string | undefined) => UNITS[col?.split(/[_.]/).pop() ?? ''] ?? ['', ''];

/** "sales_gbp" as "Sales (£)", "pull_requests.merged_at:week" as "Merged At (week)". */
export const label = (col: string) => {
  const [name, tf] = col.split(':');
  const last = name.split('.').pop() ?? name;
  const unit = unitOf(last).join('');
  const words = (unit && last.includes('_') ? last.replace(/_[a-z]+$/, '') : last)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  const note = tf ? tf.replace('_', ' ') : last.includes('_') ? unit : '';
  return note ? `${words} (${note})` : words;
};

/** Whole numbers with separators; small ratios keep two significant figures, so 0.014 does not read as 0.01. */
export const num = (v: number) =>
  Math.abs(v) >= 1000
    ? v.toLocaleString('en-GB', { maximumFractionDigits: 0 })
    : Math.abs(v) < 1 && v !== 0
      ? String(+v.toPrecision(2))
      : String(+v.toFixed(2));

/** A number with its column's unit: £1,250, -$3, 8.5%. */
export const amount = (v: number, col?: string) => {
  const [before, after] = unitOf(col);
  return `${v < 0 ? '-' : ''}${before}${num(Math.abs(v))}${after}`;
};

/** The same, short enough for an axis: £1.2m, 250k. */
export const short = (v: number, col?: string) => {
  const [before, after] = unitOf(col);
  const size = Math.abs(v);
  const text =
    size >= 1e9
      ? `${+(size / 1e9).toFixed(1)}bn`
      : size >= 1e6
        ? `${+(size / 1e6).toFixed(1)}m`
        : size >= 1e4
          ? `${+(size / 1e3).toFixed(1)}k`
          : num(size);
  return `${v < 0 ? '-' : ''}${before}${text}${after}`;
};

/** Tidy gridlines (steps of 1, 2, 2.5 or 5 times a power of ten) from at or below the least value to at or above the
 *  greatest, always with zero among them. */
export function ticks(values: number[]): number[] {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const raw = (hi - lo || 1) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999)!;
  const from = Math.floor(lo / step + 1e-9);
  const to = Math.max(from + 1, Math.ceil(hi / step - 1e-9));
  return Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
}

export interface Series {
  name: string;
  col: string;
  points: Map<string, number>;
}

const MOST_SERIES = 8;

/** How many of the series column's values a chart of separate lines or bars leaves out. */
export const unseen = (rows: Rows, viz: Viz) =>
  viz.series && !stacks(viz) ? Math.max(0, new Set(rows.map((r) => r[viz.series!])).size - MOST_SERIES) : 0;

/** Whether each series sits on the ones before it, so that together they show a total. */
export const stacks = (viz: Viz) => viz.kind === 'stacked' || (viz.kind === 'area' && !!viz.series);

/** Rows as series: one per measure, or one per value of the series column. Past the eighth, separate lines or bars are
 *  left out (`unseen` says how many); in a stack they are added up as Other, so its total stays right. */
export function series(rows: Rows, viz: Viz): Series[] {
  const x = viz.x!;
  const ys = viz.y ?? [];
  if (!viz.series) {
    return ys.map((y) => ({
      name: label(y),
      col: y,
      points: new Map(rows.map((r) => [String(r[x]), Number(r[y] ?? 0)])),
    }));
  }
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const key = String(r[viz.series] ?? '—');
    if (!out.has(key)) out.set(key, new Map());
    out.get(key)!.set(String(r[x]), Number(r[ys[0]] ?? 0));
  }
  let all = [...out];
  if (stacks(viz) && all.length > MOST_SERIES) {
    const rest = new Map<string, number>();
    for (const [, points] of all.slice(MOST_SERIES - 1))
      points.forEach((v, at) => rest.set(at, (rest.get(at) ?? 0) + v));
    all = [...all.slice(0, MOST_SERIES - 1), ['Other', rest]];
  }
  return all.slice(0, MOST_SERIES).map(([name, points]) => ({ name, col: ys[0], points }));
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])(-01)?$/;
/** How to write the values along an axis: months as "Jan 2026" when every value is one, anything else as it is. */
export function wording(xs: string[]): (x: string) => string {
  if (!xs.length || !xs.every((x) => MONTH.test(x))) return (x) => x;
  return (x) =>
    new Date(`${x.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-GB', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
}

const PERIOD = /^\d{4}(-\d{2}|-Q\d)?(-\d{2})?$/;
/** Calendar timeframes a semantic column can name (merged_at:month). */
const CALENDAR = ['date', 'week', 'month', 'quarter', 'year'];

/** The x values in order, and the unfinished period at the end if there is one. A semantic column says its timeframe;
 *  an SQL column is a period if its values look like one, and its last is unfinished only if today falls in it. */
export function periods(
  rows: Rows,
  x: string,
  today = new Date(),
): { xs: string[]; calendar: boolean; current: string } {
  const named = x.split(':')[1];
  const dated = rows.every((r) => r[x] === null || PERIOD.test(String(r[x])));
  const calendar = CALENDAR.includes(named) || dated;
  const xs = [...new Set(rows.filter((r) => !calendar || r[x] !== null).map((r) => String(r[x])))];
  if (!calendar) return { xs, calendar, current: '' };
  xs.sort(); // no null period on a time axis; the table still shows that row
  if (CALENDAR.includes(named)) return { xs, calendar, current: named };
  const last = xs[xs.length - 1] ?? '';
  const month = today.toISOString().slice(0, 7);
  const quarter = `${month.slice(0, 4)}-Q${Math.floor(today.getMonth() / 3) + 1}`;
  const now =
    last === month.slice(0, 4)
      ? 'year'
      : last === quarter
        ? 'quarter'
        : last === month || last === `${month}-01`
          ? 'month'
          : '';
  return { xs, calendar, current: now };
}
