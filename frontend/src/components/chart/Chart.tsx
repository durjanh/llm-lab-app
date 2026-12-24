import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useEscape } from '@/lib/useEscape';
import type { Viz } from '@/services';
import { amount, colour, label, num, periods, series, short, stacks, ticks, unseen, wording, type Rows } from './scale';
import './chart.css';

/* Charts drawn straight from a query's rows, for the data agent and Genie: bars (upright, lying or stacked), lines,
   areas, points, a ring, one number or a table. Pointing at a chart shows the exact values; Enlarge fills the window. */

export { label } from './scale';

const W = 760;
const H = 300;
const PAD = { l: 58, r: 28, t: 24, b: 40 };
const MOST_BARS = 30; // lying bars are read one by one: more than this is a table's job

interface Props {
  rows: Rows;
  columns: string[];
  viz: Viz;
  height?: number;
}

function Grid({ rows, columns, max = 200 }: { rows: Rows; columns: string[]; max?: number }) {
  return (
    <div className="da-table-wrap">
      <table className="da-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{label(c)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, max).map((r, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c} className={typeof r[c] === 'number' ? 'n' : ''}>
                  {r[c] === null ? '∅' : typeof r[c] === 'number' ? num(r[c] as number) : String(r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > max && (
        <p className="small muted">
          First {max} of {rows.length} rows.
        </p>
      )}
    </div>
  );
}

/** Where the pointer is, in the drawing's own units. */
function at(e: PointerEvent<SVGSVGElement>, width: number, height: number): [number, number] {
  const box = e.currentTarget.getBoundingClientRect();
  return [((e.clientX - box.left) / (box.width || 1)) * width, ((e.clientY - box.top) / (box.height || 1)) * height];
}

/** The box beside the pointer: what is pointed at, and each value there. Placed in shares of the drawing, on the side
 *  with room. */
function Tip({
  x,
  y,
  title,
  lines,
}: {
  x: number;
  y: number;
  title: string;
  lines: { name: string; value: string; fill: string }[];
}) {
  return (
    <div className={`da-tip${x > 0.6 ? ' left' : ''}`} style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>
      <b>{title}</b>
      {lines.map((l) => (
        <span key={l.name}>
          <i style={{ background: l.fill }} />
          {l.name} <em>{l.value}</em>
        </span>
      ))}
    </div>
  );
}

const Legend = ({ items, note }: { items: { name: string; fill: string }[]; note?: string }) => (
  <div className="da-legend">
    {items.map((s) => (
      <span key={s.name}>
        <i style={{ background: s.fill }} />
        {s.name}
      </span>
    ))}
    {note && <span className="muted">{note}</span>}
  </div>
);

/** Says so when a chart leaves some series out. */
const more = (rows: Rows, viz: Viz) => {
  const n = unseen(rows, viz);
  return n ? `${n} more ${label(viz.series!).toLowerCase()} not drawn` : '';
};

/** Shares of a whole as a ring: the seven largest slices, the rest together as Other, each with its percentage. The
 *  middle shows the total, or the slice pointed at. */
function Pie({ rows, viz }: Props) {
  const [over, setOver] = useState<number | null>(null);
  const y = viz.y?.[0] ?? '';
  const say = wording(rows.map((r) => String(r[viz.x!] ?? '∅')));
  const all = rows
    .map((r) => ({ name: say(String(r[viz.x!] ?? '∅')), value: Math.max(0, Number(r[y] ?? 0)) }))
    .sort((a, b) => b.value - a.value);
  const slices =
    all.length > 8
      ? [...all.slice(0, 7), { name: 'Other', value: all.slice(7).reduce((t, s) => t + s.value, 0) }]
      : all;
  const sum = slices.reduce((t, s) => t + s.value, 0);
  const share = (v: number) => `${((100 * v) / (sum || 1)).toFixed(1)}%`;
  let angle = -Math.PI / 2;
  const point = (a: number, radius: number) => `${100 + radius * Math.cos(a)} ${100 + radius * Math.sin(a)}`;
  const middle = over === null ? { name: 'Total', value: sum } : slices[over];
  return (
    <div className="da-pie">
      <svg
        viewBox="0 0 200 200"
        role="img"
        aria-label={viz.title || `${label(y)} by ${label(viz.x!)}`}
        onPointerLeave={() => setOver(null)}
      >
        {slices.map((s, i) => {
          const start = angle;
          const sweep = Math.min((s.value / (sum || 1)) * 2 * Math.PI, 2 * Math.PI - 1e-4);
          angle += sweep;
          const large = sweep > Math.PI ? 1 : 0;
          return (
            <path
              key={i}
              className={over !== null && over !== i ? 'dim' : ''}
              d={`M ${point(start, 92)} A 92 92 0 ${large} 1 ${point(angle, 92)} L ${point(angle, 58)} A 58 58 0 ${large} 0 ${point(start, 58)} Z`}
              fill={colour(i)}
              stroke="var(--surface)"
              strokeWidth="2"
              onPointerEnter={() => setOver(i)}
            />
          );
        })}
        <text x="100" y="98" textAnchor="middle" className="da-mid">
          {short(middle.value, y)}
        </text>
        <text x="100" y="114" textAnchor="middle" className="da-tick">
          {middle.name.length > 18 ? `${middle.name.slice(0, 17)}…` : middle.name}
        </text>
      </svg>
      <div className="da-legend">
        {slices.map((s, i) => (
          <span
            key={i}
            className={over === i ? 'on' : ''}
            onPointerEnter={() => setOver(i)}
            onPointerLeave={() => setOver(null)}
          >
            <i style={{ background: colour(i) }} />
            {s.name}: {amount(s.value, y)} ({share(s.value)})
          </span>
        ))}
      </div>
    </div>
  );
}

/** Bars lying down, for names too long to stand under a column. */
function LyingBars({ rows, viz }: Props) {
  const [over, setOver] = useState<number | null>(null);
  const s = series(rows, viz);
  const all = [...new Set(rows.map((r) => String(r[viz.x!])))];
  const xs = all.slice(0, MOST_BARS);
  const names = xs.map(wording(xs));
  const left = Math.min(230, 18 + 6.6 * Math.max(...names.map((n) => Math.min(n.length, 32))));
  const row = Math.max(24, 13 * s.length + 8);
  const height = xs.length * row + 26;
  const marks = ticks(xs.flatMap((x) => s.map((ser) => ser.points.get(x) ?? 0)));
  const [lo, hi] = [marks[0], marks[marks.length - 1]];
  const px = (v: number) => left + ((v - lo) / (hi - lo)) * (W - left - 64);
  const thick = (row - 8) / s.length;
  return (
    <>
      <div className="da-plot">
        <svg
          viewBox={`0 0 ${W} ${height}`}
          className="da-chart"
          role="img"
          aria-label={viz.title || `${label(viz.y?.[0] ?? '')} by ${label(viz.x!)}`}
          onPointerMove={(e) => {
            const i = Math.floor(at(e, W, height)[1] / row);
            setOver(i >= 0 && i < xs.length ? i : null);
          }}
          onPointerLeave={() => setOver(null)}
        >
          {marks.map((t) => (
            <g key={t}>
              <line x1={px(t)} x2={px(t)} y1={0} y2={height - 22} stroke="var(--line)" />
              <text x={px(t)} y={height - 8} textAnchor="middle" className="da-tick">
                {short(t, viz.y?.[0])}
              </text>
            </g>
          ))}
          {xs.map((x, i) => (
            <g key={x} className={over !== null && over !== i ? 'dim' : ''}>
              <text x={left - 8} y={i * row + row / 2 + 4} textAnchor="end" className="da-axis">
                {names[i].length > 32 ? `${names[i].slice(0, 31)}…` : names[i]}
              </text>
              {s.map((ser, k) => {
                const v = ser.points.get(x) ?? 0;
                const y = i * row + 4 + k * thick;
                return (
                  <g key={k}>
                    <rect
                      className="grow-x"
                      x={Math.min(px(0), px(v))}
                      y={y}
                      width={Math.max(1, Math.abs(px(v) - px(0)))}
                      height={thick - 1}
                      rx={2}
                      fill={colour(k)}
                    />
                    {s.length === 1 && (
                      <text x={Math.max(px(0), px(v)) + 6} y={y + thick / 2 + 4} className="da-tick">
                        {short(v, ser.col)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
        {over !== null && (
          <Tip
            x={(left + 30) / W}
            y={((over + 1) * row) / height}
            title={names[over]}
            lines={s.map((ser, k) => ({
              name: ser.name,
              value: amount(ser.points.get(xs[over]) ?? 0, ser.col),
              fill: colour(k),
            }))}
          />
        )}
      </div>
      {(s.length > 1 || all.length > xs.length) && (
        <Legend
          items={s.length > 1 ? s.map((ser, k) => ({ name: ser.name, fill: colour(k) })) : []}
          note={[all.length > xs.length ? `The first ${xs.length} of ${all.length}` : '', more(rows, viz)]
            .filter(Boolean)
            .join('. ')}
        />
      )}
    </>
  );
}

/** One point a row, for how two measures go together. */
function Points({ rows, columns, viz, height = H }: Props) {
  const [over, setOver] = useState<number | null>(null);
  const [x, y] = [viz.x!, viz.y?.[0] ?? ''];
  const name = columns.find((c) => c !== x && c !== y && rows.some((r) => typeof r[c] === 'string'));
  const points = rows.map((r) => [Number(r[x] ?? 0), Number(r[y] ?? 0)]);
  const across = ticks(points.map((p) => p[0]));
  const up = ticks(points.map((p) => p[1]));
  const px = (v: number) => PAD.l + ((v - across[0]) / (across[across.length - 1] - across[0])) * (W - PAD.l - PAD.r);
  const py = (v: number) => height - PAD.b - ((v - up[0]) / (up[up.length - 1] - up[0])) * (height - PAD.b - PAD.t);
  return (
    <div className="da-plot">
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="da-chart"
        role="img"
        aria-label={viz.title || `${label(y)} against ${label(x)}`}
        onPointerMove={(e) => {
          const [mx, my] = at(e, W, height);
          const far = points.map((p) => Math.hypot(px(p[0]) - mx, py(p[1]) - my));
          const near = far.indexOf(Math.min(...far));
          setOver(far[near] < 40 ? near : null);
        }}
        onPointerLeave={() => setOver(null)}
      >
        {up.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={py(t)} y2={py(t)} stroke="var(--line)" />
            <text x={PAD.l - 6} y={py(t) + 4} textAnchor="end" className="da-tick">
              {short(t, y)}
            </text>
          </g>
        ))}
        {across.map((t) => (
          <text key={t} x={px(t)} y={height - PAD.b + 16} textAnchor="middle" className="da-tick">
            {short(t, x)}
          </text>
        ))}
        {points.map((p, i) => (
          <circle key={i} cx={px(p[0])} cy={py(p[1])} r={over === i ? 7 : 4.5} fill={colour(0)} fillOpacity={0.7} />
        ))}
        <text x={PAD.l} y={13} className="da-axis">
          {label(y)}
        </text>
        <text x={(W + PAD.l) / 2} y={height - 4} textAnchor="middle" className="da-axis">
          {label(x)}
        </text>
      </svg>
      {over !== null && (
        <Tip
          x={px(points[over][0]) / W}
          y={py(points[over][1]) / height}
          title={name ? String(rows[over][name]) : `Row ${over + 1}`}
          lines={[x, y].map((c, k) => ({ name: label(c), value: amount(points[over][k], c), fill: colour(0) }))}
        />
      )}
    </div>
  );
}

/** Upright bars, stacked bars, lines and areas: everything with its categories or periods along the bottom. */
function Upright({ rows, viz, height = H }: Props) {
  const [over, setOver] = useState<number | null>(null);
  const s = series(rows, viz);
  const { xs, current } = periods(rows, viz.x!);
  const names = xs.map(wording(xs));
  const bars = viz.kind === 'bar' || viz.kind === 'stacked';
  const partial = !!current && !bars && xs.length > 2; // the last period has not finished
  const stacked = stacks(viz);
  const values = s.map((ser) => xs.map((x) => ser.points.get(x) ?? 0));
  // Where each series starts at each x: on the axis, or on top of the ones before it (below, for what is negative).
  const base = values.map((row, k) =>
    row.map((v, i) => (stacked ? values.slice(0, k).reduce((t, r) => t + (r[i] < 0 === v < 0 ? r[i] : 0), 0) : 0)),
  );
  const marks = ticks(values.flatMap((row, k) => row.map((v, i) => base[k][i] + v)));
  const [lo, hi] = [marks[0], marks[marks.length - 1]];
  const iw = W - PAD.l - PAD.r;
  const band = iw / xs.length;
  const px = (i: number) => (bars || xs.length === 1 ? PAD.l + band * (i + 0.5) : PAD.l + (i / (xs.length - 1)) * iw);
  const py = (v: number) => height - PAD.b - ((v - lo) / (hi - lo)) * (height - PAD.b - PAD.t);
  const widest = 8 + 6 * Math.max(...names.map((n) => Math.min(n.length, 12)));
  const every = Math.max(1, Math.ceil((xs.length * widest) / iw)); // as many names as fit side by side
  const units = new Set(s.map((ser) => short(0, ser.col)));
  const unit = units.size === 1 ? s[0]?.col : undefined;
  return (
    <>
      <div className="da-plot">
        <svg
          viewBox={`0 0 ${W} ${height}`}
          className="da-chart"
          role="img"
          aria-label={viz.title || `${s.map((ser) => ser.name).join(', ')} by ${label(viz.x!)}`}
          onPointerMove={(e) => {
            const x = at(e, W, height)[0] - PAD.l;
            const i = bars || xs.length === 1 ? Math.floor(x / band) : Math.round((x / iw) * (xs.length - 1));
            setOver(i >= 0 && i < xs.length ? i : null);
          }}
          onPointerLeave={() => setOver(null)}
        >
          {marks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={py(t)} y2={py(t)} stroke={t === 0 ? 'var(--line2)' : 'var(--line)'} />
              <text x={PAD.l - 6} y={py(t) + 4} textAnchor="end" className="da-tick">
                {short(t, unit)}
              </text>
            </g>
          ))}
          {over !== null &&
            (bars ? (
              <rect
                className="da-band"
                x={PAD.l + band * over}
                y={PAD.t}
                width={band}
                height={height - PAD.t - PAD.b}
              />
            ) : (
              <line className="da-guide" x1={px(over)} x2={px(over)} y1={PAD.t} y2={height - PAD.b} />
            ))}
          {xs.map(
            (x, i) =>
              i % every === 0 && (
                <text key={x} x={px(i)} y={height - PAD.b + 16} textAnchor="middle" className="da-tick">
                  {names[i].length > 12 ? `${names[i].slice(0, 11)}…` : names[i]}
                </text>
              ),
          )}
          {s.map((ser, k) => {
            const from = base[k].map(py);
            const to = values[k].map((v, i) => py(base[k][i] + v));
            if (bars) {
              const w = (band * 0.8) / (stacked ? 1 : s.length);
              return xs.map((x, i) => (
                <rect
                  key={`${k}-${x}`}
                  className={stacked ? '' : 'grow-y'}
                  x={PAD.l + band * (i + 0.1) + (stacked ? 0 : w * k)}
                  y={Math.min(from[i], to[i])}
                  width={Math.max(1, w - 1)}
                  height={Math.abs(from[i] - to[i])}
                  rx={stacked ? 0 : Math.min(3, w / 4)}
                  fill={colour(k)}
                />
              ));
            }
            const pts = to.map((y, i) => `${px(i)},${y}`);
            const under = from.map((y, i) => `${px(i)},${y}`).reverse();
            const line = { fill: 'none', stroke: colour(k), strokeWidth: 2, strokeLinejoin: 'round' as const };
            return (
              <g key={ser.name}>
                {viz.kind === 'area' && (
                  <polygon points={[...pts, ...under].join(' ')} fill={colour(k)} opacity={0.3} />
                )}
                <polyline points={(partial ? pts.slice(0, -1) : pts).join(' ')} {...line} />
                {partial && <polyline points={pts.slice(-2).join(' ')} {...line} strokeDasharray="4 3" />}
                {(over !== null || xs.length === 1) && (
                  <circle cx={px(over ?? 0)} cy={to[over ?? 0]} r={4} fill={colour(k)} />
                )}
              </g>
            );
          })}
          {s.length === 1 && (
            <text x={PAD.l} y={13} className="da-axis">
              {s[0].name}
            </text>
          )}
          <text x={PAD.l + iw / 2} y={height - 4} textAnchor="middle" className="da-axis">
            {label(viz.x!)}
          </text>
        </svg>
        {over !== null && (
          <Tip
            x={px(over) / W}
            y={PAD.t / height}
            title={names[over]}
            lines={s.map((ser, k) => ({ name: ser.name, value: amount(values[k][over], ser.col), fill: colour(k) }))}
          />
        )}
      </div>
      {(s.length > 1 || partial) && (
        <Legend
          items={s.length > 1 ? s.map((ser, k) => ({ name: ser.name, fill: colour(k) })) : []}
          note={[partial ? `Dashed: the current ${current}, not finished yet` : '', more(rows, viz)]
            .filter(Boolean)
            .join('. ')}
        />
      )}
    </>
  );
}

function Drawing(props: Props) {
  const { rows, columns, viz } = props;
  if (viz.kind === 'number' && rows.length) {
    const col = viz.y?.[0] ?? columns[columns.length - 1];
    return (
      <div className="da-number">
        <b>{amount(Number(rows[0][col] ?? 0), col)}</b>
        <span>{label(col)}</span>
      </div>
    );
  }
  if (viz.kind === 'pie') return <Pie {...props} />;
  if (viz.kind === 'hbar') return <LyingBars {...props} />;
  if (viz.kind === 'scatter') return <Points {...props} />;
  return <Upright {...props} />;
}

/** A dialog over the page with the chart as large as it fits; Escape, Close or a click outside shuts it. */
function Enlarged({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose);
  return (
    <div className="da-big" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title}>
        <div className="da-big-head">
          <b>{title}</b>
          <button type="button" className="btn small" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** The rows as a table, the first `max` of them. */
export const Table = (props: Parameters<typeof Grid>[0]) => (
  <div className="da-viz">
    <Grid {...props} />
  </div>
);

/** A query's rows drawn as the visualisation asks. Points need a number along the bottom; without one, or with nothing
 *  to put along the bottom at all, the rows are shown as they are. */
export function Chart(props: Props) {
  const { rows, columns, viz } = props;
  const [big, setBig] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const plain =
    !rows.length ||
    viz.kind === 'table' ||
    (viz.kind !== 'number' && !viz.x) ||
    (viz.kind === 'scatter' && !rows.some((r) => typeof r[viz.x!] === 'number'));
  if (plain) return <Table rows={rows} columns={columns} />;
  const close = () => {
    setBig(false);
    opener.current?.focus();
  };
  return (
    <div className="da-viz">
      <Drawing {...props} />
      {viz.kind !== 'number' && (
        <button
          type="button"
          ref={opener}
          className="da-enlarge"
          aria-label="Enlarge the chart"
          title="Enlarge"
          onClick={() => setBig(true)}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
          </svg>
        </button>
      )}
      {big && (
        <Enlarged title={viz.title || 'Chart'} onClose={close}>
          <Drawing {...props} height={420} />
        </Enlarged>
      )}
    </div>
  );
}
