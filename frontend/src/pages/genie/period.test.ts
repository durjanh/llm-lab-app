import { describe, expect, it } from 'vitest';
import { period } from './period';

const of = (column: string, values: (string | number | null)[], x?: string) =>
  period({ columns: [column, 'n'], rows: values.map((v) => ({ [column]: v, n: 1 })), truncated: false }, x);

describe('the period a result covers', () => {
  it('comes from the rows, in whatever order they are', () => {
    expect(of('month', ['2026-11-01', '2026-01-01', '2026-04-01'])).toBe('January to November 2026');
    expect(of('month', ['1996-07', '1998-05'])).toBe('July 1996 to May 1998');
    expect(of('month', ['2026-03-01T00:00:00', null])).toBe('March 2026');
  });

  it('says days, weeks, quarters and years as what they are', () => {
    expect(of('order_date', ['2026-01-01', '2026-03-09'])).toBe('1 January to 9 March 2026');
    expect(of('placed_at', ['2025-12-30T10:15:00', '2026-01-02T09:00:00'])).toBe('30 December 2025 to 2 January 2026');
    expect(of('week', ['2026-01-05', '2026-02-02'])).toBe('Weeks starting 5 January to 2 February 2026');
    expect(of('week', ['2026-01-05'])).toBe('Week starting 5 January 2026');
    expect(of('quarter', ['2026-01-01', '2026-10-01'])).toBe('Q1 to Q4 2026');
    expect(of('q', ['2025-Q4', '2026-Q1'])).toBe('Q4 2025 to Q1 2026');
    expect(of('order_year', [1996, 1998])).toBe('1996 to 1998');
    expect(of('year', ['1997-01-01', '1997-01-01'])).toBe('1997');
  });

  it('knows week endings, and a weekday is not a week', () => {
    expect(of('week_ending', ['2026-01-11', '2026-02-01'])).toBe('Weeks ending 11 January to 1 February 2026');
    expect(of('week_end', ['2026-01-11'])).toBe('Week ending 11 January 2026');
    expect(of('weekday_month', ['2026-01-01'])).toBe('January 2026');
  });

  it('does not take the start of a month, quarter or year for the last day covered', () => {
    expect(of('order_date', ['2026-01-01', '2026-02-01'])).toBe('January to February 2026');
    expect(of('month_end', ['2026-01-31', '2026-02-28'])).toBe('January to February 2026');
    expect(of('quarter_end', ['2026-03-31', '2026-09-30'])).toBe('Q1 to Q3 2026');
    expect(of('period', ['2025-01', '2026-01'])).toBe('January 2025 to January 2026');
    expect(of('day', ['2026-01-01', '2026-02-01'])).toBe('1 January to 1 February 2026');
    expect(of('placed_at', ['2026-01-05T09:30:00', '2026-01-12T11:00:00'])).toBe('5 January to 12 January 2026');
    expect(of('period', ['2025-01-01', '2026-01-01'])).toBe(''); // years, quarters or months
    expect(of('period', ['2026-01-01', '2026-04-01', '2026-07-01'])).toBe('');
    expect(of('period', ['2026-01-05', '2026-01-12'])).toBe(''); // both Mondays: days or weeks
    expect(of('financial_year', ['2025-04-01', '2026-04-01'])).toBe('');
    expect(of('fiscal_quarter', ['2026-Q1', '2026-Q4'])).toBe('');
    expect(of('fiscal_year', ['2026'])).toBe('');
    expect(of('fiscal_quarter', ['2026-04-01', '2026-07-01'])).toBe(''); // the April one is Q1 to some
  });

  it('says nothing for the best few, whose dates are not the period asked about', () => {
    const rows = ['2026-11-01', '2026-03-01', '2026-06-01'].map((month) => ({ month, n: 1 }));
    const best = (sql: string) => period({ columns: ['month', 'n'], rows, truncated: false, sql });
    expect(best('SELECT month, n FROM m ORDER BY n DESC LIMIT 3')).toBe('');
    expect(best('SELECT month, n FROM m ORDER BY n DESC\nlimit 3 offset 0;')).toBe('');
    expect(best('SELECT month, n FROM m ORDER BY month LIMIT 100')).toBe('March to November 2026'); // all came back
    expect(best('SELECT month, n FROM (SELECT * FROM p LIMIT 3) t')).toBe('March to November 2026');
  });

  it('uses the dates the chart runs along, and not one that only describes each row', () => {
    const rows = [
      { brand: 'Vantro', month: '2026-01', last_order: '2026-11-20' },
      { brand: 'Tamsel', month: '2026-02', last_order: '2026-11-21' },
    ];
    const result = { columns: ['brand', 'month', 'last_order'], rows, truncated: false };
    expect(period(result, 'month')).toBe('January to February 2026');
    expect(period(result, 'brand')).toBe('');
    expect(period(result)).toBe('');
  });

  it('says nothing when it cannot know', () => {
    expect(of('model', ['2000', '2090'])).toBe(''); // a product, not a year
    expect(of('season', ['2024-25', '2025-26'])).toBe(''); // not months
    expect(of('month', [])).toBe('');
    expect(of('month', ['2026-01-01', 'Total'])).toBe('');
    expect(period({ columns: ['month'], rows: [{ month: '2026-01' }], truncated: true })).toBe(''); // the last may be missing
    expect(period({})).toBe(''); // a widget with no rows yet
  });
});
