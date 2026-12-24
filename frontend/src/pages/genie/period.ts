import type { GenieResult, GenieWidget } from '@/services';

/* The period a result covers, in words, worked out from its own rows. The model says it too, but a small one sometimes
   gets it wrong ("April to November" for rows that begin in January), so the page never leaves it to the model alone. */

const DAY = /^\d{4}-(0[1-9]|1[0-2])-\d{2}([T ].*)?$/;
const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/; // not 2024-25, a season or a financial year
const QUARTER = /^\d{4}-Q[1-4]$/;
const YEAR = /^(19|20)\d{2}$/;
const TIMED = /[T ](?!00:00(:00|$))/; // a moment, not the start of a day
const WEEK = /week(?!day)/i;
const WEEK_END = /week[_ ]end|weekending|end[_ ]of[_ ]week/i;
const OWN_YEAR = /financ|fiscal|^fy|_fy/i; // a year that need not begin in January
const CUT_AT = /\blimit\s+(\d+)(\s+offset\s+\d+)?\s*;?\s*$/i;

const words = (iso: string, day: boolean) =>
  new Date(`${iso.slice(0, 7)}-${day ? iso.slice(8, 10) : '01'}T00:00:00Z`).toLocaleDateString('en-GB', {
    ...(day ? { day: 'numeric' } : {}),
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const quarter = (v: string) => `${v.includes('Q') ? v.slice(5) : `Q${Math.ceil(+v.slice(5, 7) / 3)}`} ${v.slice(0, 4)}`;

const byDay = (v: string) => words(v, true);
const byMonth = (v: string) => words(v, false);
const monday = (v: string) => new Date(`${v.slice(0, 10)}T00:00:00Z`).getUTCDay() === 1;

/** How to write one of a column's values, or null when the column does not hold dates or they could be read two ways.
    2026-01-01 may be a day, a month, a quarter or a year: the column's name settles it, else the other values may. */
function wording(column: string, values: string[]): ((v: string) => string) | null {
  const all = (kind: RegExp) => values.every((v) => kind.test(v));
  const named = (kind: RegExp) => kind.test(column);
  if (named(OWN_YEAR)) return null; // its Q1 or 2026 is not the calendar's
  if (all(QUARTER)) return quarter;
  if (named(/year/i) && all(YEAR)) return (v) => v;
  const days = all(DAY);
  if (!days && !all(YEAR_MONTH)) return null;
  if (named(WEEK)) return days ? byDay : null;
  if (named(/month/i)) return byMonth;
  if (named(/quarter/i)) return quarter;
  if (named(/year/i)) return all(/^\d{4}-01(-01|$)/) || all(/-12-31/) ? (v) => v.slice(0, 4) : null;
  if (!days) return byMonth;
  if (named(/(^|_)day/i) || values.some((v) => TIMED.test(v))) return byDay;
  // Every date starts a month: months, unless every one starts a quarter too. Every date a Monday: days or weeks.
  if (all(/^\d{4}-\d{2}-01/)) return all(/^\d{4}-(01|04|07|10)/) ? null : byMonth;
  return values.every(monday) ? null : byDay;
}

/** "January to November 2026", or "" when the rows are not listed by date, or were cut short (by the lab, or by the
    SQL's own LIMIT, as in the best three months), so that the first or last may be missing. The dates are those the chart runs along (`x`), else the first column's: a date further along, such as
    each customer's last order, is not the period covered. */
export function period(
  { columns, rows, truncated, sql }: Partial<Pick<GenieResult | GenieWidget, 'columns' | 'rows' | 'truncated' | 'sql'>>,
  x?: string | null,
): string {
  const limit = CUT_AT.exec(sql ?? '');
  if (truncated || (limit && (rows ?? []).length >= +limit[1])) return '';
  for (const column of [x, columns?.[0]]) {
    if (!column) continue;
    const values = (rows ?? []).map((r) => r[column]).filter((v) => v !== null && v !== undefined);
    const sorted = values.map(String).sort();
    const say = sorted.length ? wording(column, sorted) : null;
    if (!say) continue;
    const [first, last] = [say(sorted[0]), say(sorted[sorted.length - 1])];
    const weeks = WEEK.test(column)
      ? `${first === last ? 'Week' : 'Weeks'} ${WEEK_END.test(column) ? 'ending' : 'starting'} `
      : '';
    if (first === last) return weeks + first;
    const year = last.slice(-4);
    const once = first.length > 4 && first.endsWith(year); // the year is said once when both are in it
    return `${weeks}${once ? first.slice(0, -5) : first} to ${last}`;
  }
  return '';
}
