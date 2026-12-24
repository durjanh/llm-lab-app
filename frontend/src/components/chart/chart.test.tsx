// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Viz } from '@/services';
import { Chart, Table } from './Chart';
import { amount, label, num, periods, series, short, ticks, wording } from './scale';

afterEach(cleanup);

const show = (rows: Record<string, string | number | null>[], viz: Viz) =>
  render(<Chart rows={rows} columns={Object.keys(rows[0] ?? { a: 1 })} viz={viz} />);
const drawing = () => screen.getByRole('img') as unknown as SVGSVGElement;
/** Points at a place in the drawing, given in its own units. */
function point(x: number, y: number) {
  const svg = drawing();
  const [, , width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number);
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width, height }) as DOMRect;
  fireEvent.pointerMove(svg, { clientX: x, clientY: y });
}
const tip = () => document.querySelector('.da-tip')?.textContent ?? null;

describe('numbers and names', () => {
  it('writes a column’s name with its unit, and numbers as people read them', () => {
    expect(label('sales_gbp')).toBe('Sales (£)');
    expect(label('late_pct')).toBe('Late (%)');
    expect(label('pull_requests.merged_at:week')).toBe('Merged At (week)');
    expect(label('gbp')).toBe('Gbp');
    expect(label('product_name')).toBe('Product Name');
    expect([num(1234.5), num(0.0144), num(0), num(12.345)]).toEqual(['1,235', '0.014', '0', '12.35']);
    expect([amount(-3, 'a_usd'), amount(8.5, 'late_pct'), amount(2)]).toEqual(['-$3', '8.5%', '2']);
    expect([2.5e9, 1.25e6, 25000, 900, -25000].map((v) => short(v, 'x_gbp'))).toEqual([
      '£2.5bn',
      '£1.3m',
      '£25k',
      '£900',
      '-£25k',
    ]);
  });

  it('puts tidy gridlines around the values, always with zero', () => {
    expect(ticks([10, 37])).toEqual([0, 10, 20, 30, 40]);
    expect(ticks([-5, 5])).toEqual([-5, -2.5, 0, 2.5, 5]);
    expect(ticks([0])).toEqual([0, 0.25]);
  });

  it('splits rows into series, the first eight of them', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ m: 'Jan', who: i ? `P${i}` : null, v: i || null }));
    const s = series(rows, { kind: 'line', title: '', x: 'm', y: ['v'], series: 'who' });
    expect(s.map((x) => x.name)).toEqual(['—', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7']);
    expect(s[0].points.get('Jan')).toBe(0);
    expect(series(rows, { kind: 'line', title: '', x: 'm' })).toEqual([]);
  });

  it('knows a period, and calls the last unfinished only when today is in it', () => {
    const today = new Date('2026-08-15T12:00:00Z');
    const at = (...values: (string | null)[]) =>
      periods(
        values.map((m) => ({ m })),
        'm',
        today,
      );
    expect(at('2026-08-01', '2026-07-01', null)).toEqual({
      xs: ['2026-07-01', '2026-08-01'],
      calendar: true,
      current: 'month',
    });
    expect(at('2025', '2026').current).toBe('year');
    expect(at('2026-Q2', '2026-Q3').current).toBe('quarter');
    expect(at('1998-04', '1998-05').current).toBe(''); // finished long ago
    expect(at(null).xs).toEqual([]);
    expect(at('UK', 'France').xs).toEqual(['UK', 'France']); // names keep the query's order
    expect(periods([{ 'a:week': 'x' }], 'a:week').current).toBe('week');
  });

  it('writes months as words when every value is one', () => {
    expect(['2026-01-01', '2026-02'].map(wording(['2026-01-01', '2026-02']))).toEqual(['Jan 2026', 'Feb 2026']);
    expect(wording(['2026-01-01', '2026-01-02'])('2026-01-01')).toBe('2026-01-01'); // days
    expect(wording([])('2026-01')).toBe('2026-01');
  });
});

describe('a chart', () => {
  const months = [
    { month: '1998-01-01', sales_usd: 100, cost_usd: 40 },
    { month: '1998-02-01', sales_usd: 300, cost_usd: 50 },
    { month: '1998-03-01', sales_usd: 200, cost_usd: 60 },
  ];

  it('shows the values under the pointer on a line, and hides them when it leaves', () => {
    show(months, { kind: 'line', title: '', x: 'month', y: ['sales_usd', 'cost_usd'] });
    expect(drawing().getAttribute('aria-label')).toBe('Sales ($), Cost ($) by Month');
    point(745, 100);
    expect(tip()).toBe('Mar 1998Sales ($) $200Cost ($) $60');
    expect(document.querySelector('.da-tip')!.className).toContain('left'); // room only on that side
    fireEvent.pointerLeave(drawing());
    expect(tip()).toBeNull();
    point(5, 100);
    expect(tip()).toBe('Jan 1998Sales ($) $100Cost ($) $40');
    point(-900, 100);
    expect(tip()).toBeNull();
  });

  it('dashes the period that has not finished', () => {
    const now = new Date().toISOString().slice(0, 7);
    const rows = ['2001-01', '2001-02', now].map((m, i) => ({ m, v: i + 1 }));
    show(rows, { kind: 'area', title: 'T', x: 'm', y: ['v'] });
    expect(screen.getByText('Dashed: the current month, not finished yet')).toBeTruthy();
    expect(document.querySelector('[stroke-dasharray]')).toBeTruthy();
    expect(document.querySelector('polygon')).toBeTruthy();
  });

  it('draws a single point where there is one period', () => {
    show([{ m: '1998-01', v: 4 }], { kind: 'line', title: '', x: 'm', y: ['v'] });
    expect(document.querySelectorAll('circle').length).toBe(1);
    point(400, 100);
    expect(tip()).toBe('Jan 1998V 4');
  });

  it('stands bars side by side, below the axis for what is negative', () => {
    show(
      [
        { c: 'A name longer than its place', v: 10 },
        { c: 'B', v: -10 },
      ],
      { kind: 'bar', title: '', x: 'c', y: ['v'] },
    );
    const [up, down] = [...document.querySelectorAll('rect.grow-y')].map((r) => Number(r.getAttribute('y')));
    expect(down).toBeGreaterThan(up);
    expect(screen.getByText('A name long…')).toBeTruthy();
    point(700, 100);
    expect(tip()).toBe('BV -10');
    expect(document.querySelector('.da-band')).toBeTruthy();
  });

  it('stacks the parts of each bar on one another', () => {
    const rows = ['N', 'S'].flatMap((r) => ['x', 'y'].map((k) => ({ r, k, v: k === 'x' ? 10 : 30 })));
    show(rows, { kind: 'stacked', title: '', x: 'r', y: ['v'], series: 'k' });
    const bars = [...document.querySelectorAll('svg rect')].map((b) => [
      Number(b.getAttribute('y')),
      Number(b.getAttribute('height')),
    ]);
    expect(bars.length).toBe(4);
    expect(bars[2][0] + bars[2][1]).toBeCloseTo(bars[0][0]); // y sits on x
    expect([...document.querySelectorAll('.da-legend span')].map((s) => s.textContent)).toEqual(['x', 'y']);
  });

  it('leaves out names that would run into each other', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ c: `Country ${i}`, v: i }));
    show(rows, { kind: 'bar', title: '', x: 'c', y: ['v'] });
    expect(screen.getByText('Country 0')).toBeTruthy();
    expect(screen.queryByText('Country 1')).toBeNull();
  });

  it('lays bars down for long names, the first thirty', () => {
    const rows = Array.from({ length: 32 }, (_, i) => ({
      c: `Item ${i}${i ? '' : ' with a very long name indeed'}`,
      v: i,
    }));
    show(rows, { kind: 'hbar', title: '', x: 'c', y: ['v'] });
    expect(drawing().getAttribute('aria-label')).toBe('V by C');
    expect(document.querySelectorAll('rect.grow-x').length).toBe(30);
    expect(screen.getByText('The first 30 of 32')).toBeTruthy();
    expect(screen.getByText(/^Item 0 with a very long name i.*…$/)).toBeTruthy();
    point(300, 30);
    expect(tip()).toBe('Item 1V 1');
    expect(document.querySelectorAll('g.dim').length).toBe(29);
    point(300, 5000);
    expect(tip()).toBeNull();
    point(300, 30);
    fireEvent.pointerLeave(drawing());
    expect(tip()).toBeNull();
  });

  it('says when it leaves series or categories out, and keeps a stack’s total right', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ c: 'A', who_name: `P${i}`, v: 1 }));
    const viz = { title: '', x: 'c', y: ['v'], series: 'who_name' };
    show(rows, { ...viz, kind: 'bar' });
    expect(screen.getByText('2 more who name not drawn')).toBeTruthy();
    cleanup();
    show([...rows, { c: 'B', who_name: 'P9', v: 1 }], { ...viz, kind: 'stacked' });
    expect([...document.querySelectorAll('.da-legend span')].map((s) => s.textContent)).toEqual([
      ...Array.from({ length: 7 }, (_, i) => `P${i}`),
      'Other',
    ]);
    point(200, 100);
    expect(tip()).toContain('Other 3');
    cleanup();
    show(
      Array.from({ length: 31 }, (_, i) => ({ c: `C${i}`, who_name: `P${i % 9}`, v: 1 })),
      { ...viz, kind: 'hbar' },
    );
    expect(screen.getByText('The first 30 of 31. 1 more who name not drawn')).toBeTruthy();
  });

  it('names each measure when lying bars have two', () => {
    show([{ c: 'A', x_gbp: 5, y_gbp: null }], { kind: 'hbar', title: 'Both', x: 'c', y: ['x_gbp', 'y_gbp'] });
    expect([...document.querySelectorAll('.da-legend span')].map((s) => s.textContent)).toEqual(['X (£)', 'Y (£)']);
    cleanup();
    show([{ c: 'A' }], { kind: 'hbar', title: '', x: 'c' });
    expect(drawing().getAttribute('aria-label')).toBe(' by C');
  });

  it('puts a point for each row, and names the one nearest the pointer', () => {
    const rows = [
      { name: 'Tea', price_usd: 0, sold: 0 },
      { name: 'Ham', price_usd: 40, sold: 100 },
    ];
    show(rows, { kind: 'scatter', title: '', x: 'price_usd', y: ['sold'] });
    expect(drawing().getAttribute('aria-label')).toBe('Sold against Price ($)');
    point(745, 26);
    expect(tip()).toBe('HamPrice ($) $40Sold 100');
    point(400, 150); // nothing near
    expect(tip()).toBeNull();
    point(745, 26);
    fireEvent.pointerLeave(drawing());
    expect(tip()).toBeNull();
    cleanup();
    show([{ a: 1, b: null }], { kind: 'scatter', title: '', x: 'a', y: ['b'] });
    point(745, 258);
    expect(tip()).toBe('Row 1A 1B 0');
    cleanup();
    show([{ a: 'x', b: 1 }], { kind: 'scatter', title: '', x: 'a', y: ['b'] }); // no number to put along the bottom
    expect(screen.getByRole('table')).toBeTruthy();
    cleanup();
    show([{ a: 1 }], { kind: 'scatter', title: 'S', x: 'a' });
    expect(drawing()).toBeTruthy();
  });

  it('shows a slice’s value in the middle of the ring when it is pointed at', () => {
    show(
      [
        { c: 'A name longer than the middle', v_gbp: 75 },
        { c: 'B', v_gbp: 25 },
      ],
      { kind: 'pie', title: '', x: 'c', y: ['v_gbp'] },
    );
    const middle = () => document.querySelector('.da-mid')!.textContent;
    expect(middle()).toBe('£100');
    fireEvent.pointerEnter(document.querySelectorAll('path')[0]);
    expect(middle()).toBe('£75');
    expect(screen.getByText('A name longer tha…')).toBeTruthy();
    expect(document.querySelectorAll('path.dim').length).toBe(1);
    fireEvent.pointerLeave(drawing());
    expect(middle()).toBe('£100');
    const second = screen.getByText('B: £25 (25.0%)');
    fireEvent.pointerEnter(second);
    expect(middle()).toBe('£25');
    fireEvent.pointerLeave(second);
    expect(middle()).toBe('£100');
  });

  it('enlarges, and closes with Escape, Close or a click outside', () => {
    show(months, { kind: 'line', title: 'Sales', x: 'month', y: ['sales_usd'] });
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Enlarge the chart' }));
    open();
    const dialog = screen.getByRole('dialog', { name: 'Sales' });
    expect(within(dialog).getByRole('img').getAttribute('viewBox')).toBe('0 0 760 420');
    fireEvent.click(dialog); // inside: stays
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Enlarge the chart');
    open();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    open();
    fireEvent.click(document.querySelector('.da-big')!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows one number, and a table when there is nothing to draw', () => {
    show([{ total_gbp: 1250 }], { kind: 'number', title: '' });
    expect(screen.getByText('£1,250')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    show([{ c: 'A', v: null }], { kind: 'bar', title: '' });
    expect(screen.getByText('∅')).toBeTruthy();
    cleanup();
    render(<Table rows={[{ a: 1 }, { a: 2 }]} columns={['a']} max={1} />);
    expect(screen.getByText('First 1 of 2 rows.')).toBeTruthy();
  });
});
