/* A small KQL engine: enough of the Kusto Query Language to ask real questions of the backend's telemetry, in the
   browser. A query is a table, then steps joined by pipes; each step takes rows and hands rows to the next.

   Steps: where, project, extend, summarize ... by, order by (sort by), take (limit), top N by, count, distinct,
   join kind=inner|innerunique|leftouter (...) on Column, and render. Times are Date values, and timespans (5m, 1h)
   are milliseconds. What it does not know, it says so by name, rather than guessing. */

export type Value = string | number | boolean | Date | null | Record<string, unknown> | Value[];
export type Row = Record<string, Value>;
export type Tables = Record<string, Row[]>;
export interface Result {
  columns: string[];
  rows: Row[];
  /** Set by render: how the page should draw the result. */
  render?: { kind: string; series?: string };
}

export class KqlError extends Error {}

// ------------------------------------------------------------------------------------------------------ tokens

type Tok = { t: 'num' | 'str' | 'span' | 'id' | 'op' | 'end'; v: string; at: number };
const SPAN_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++; // a comment
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+(?:\.\d+)?|\.\d+)(ms|s|m|h|d)?(?![A-Za-z_0-9])/.exec(src.slice(i));
      if (!m) throw new KqlError(`I cannot read the number at ${i + 1}.`);
      out.push(m[2] ? { t: 'span', v: String(Number(m[1]) * SPAN_MS[m[2]]), at: i } : { t: 'num', v: m[1], at: i });
      i += m[0].length;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) j++;
        s += src[j++];
      }
      if (j >= src.length) throw new KqlError(`A string starting at ${i + 1} is never closed.`);
      out.push({ t: 'str', v: s, at: i });
      i = j + 1;
    } else if (/[A-Za-z_$]/.test(c)) {
      const word = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i))![0];
      out.push({ t: 'id', v: word, at: i });
      i += word.length;
    } else {
      const two = src.slice(i, i + 2);
      const op = ['==', '!=', '<=', '>=', '=~', '!~'].includes(two) ? two : c;
      if (!'|,()[]=<>+-*/!.'.includes(op[0])) throw new KqlError(`I do not know the character "${c}" at ${i + 1}.`);
      out.push({ t: 'op', v: op, at: i });
      i += op.length;
    }
  }
  out.push({ t: 'end', v: '', at: src.length });
  return out;
}

// ------------------------------------------------------------------------------------------------- expressions

type Expr =
  | { k: 'lit'; v: Value }
  | { k: 'col'; name: string }
  | { k: 'call'; fn: string; args: Expr[] }
  | { k: 'bin'; op: string; l: Expr; r: Expr }
  | { k: 'not'; e: Expr }
  | { k: 'neg'; e: Expr }
  | { k: 'in'; e: Expr; list: Expr[]; negate: boolean }
  | { k: 'index'; e: Expr; key: Expr };

const WORD_OPS = ['contains', '!contains', 'has', '!has', 'startswith', 'endswith', 'in', '!in'];

class Parser {
  i = 0;
  constructor(private readonly toks: Tok[]) {}
  peek(o = 0) {
    return this.toks[this.i + o];
  }
  next() {
    return this.toks[this.i++];
  }
  is(v: string, o = 0) {
    const t = this.peek(o);
    return (t.t === 'op' || t.t === 'id') && t.v === v;
  }
  eat(v: string) {
    if (this.is(v)) return this.next();
    const t = this.peek();
    throw new KqlError(`Expected "${v}" at ${t.at + 1}${t.v ? `, found "${t.v}"` : ', but the query ended'}.`);
  }
  ident(what = 'a name') {
    const t = this.next();
    if (t.t !== 'id') throw new KqlError(`Expected ${what} at ${t.at + 1}${t.v ? `, found "${t.v}"` : ''}.`);
    return t.v;
  }

  expr(): Expr {
    let l = this.and();
    while (this.is('or')) {
      this.next();
      l = { k: 'bin', op: 'or', l, r: this.and() };
    }
    return l;
  }
  and(): Expr {
    let l = this.compare();
    while (this.is('and')) {
      this.next();
      l = { k: 'bin', op: 'and', l, r: this.compare() };
    }
    return l;
  }
  compare(): Expr {
    const l = this.add();
    const t = this.peek();
    const negated = t.v === '!' && this.peek(1).t === 'id' && WORD_OPS.includes('!' + this.peek(1).v);
    if (negated || (t.t === 'id' && WORD_OPS.includes(t.v))) {
      if (negated) this.next();
      const op = (negated ? '!' : '') + this.next().v;
      if (op.endsWith('in')) {
        this.eat('(');
        const list = this.list(')');
        return { k: 'in', e: l, list, negate: op.startsWith('!') };
      }
      return { k: 'bin', op, l, r: this.add() };
    }
    if (t.t === 'op' && ['==', '!=', '<', '<=', '>', '>=', '=~', '!~'].includes(t.v)) {
      this.next();
      return { k: 'bin', op: t.v, l, r: this.add() };
    }
    return l;
  }
  add(): Expr {
    let l = this.mul();
    while (this.is('+') || this.is('-')) l = { k: 'bin', op: this.next().v, l, r: this.mul() };
    return l;
  }
  mul(): Expr {
    let l = this.unary();
    while (this.is('*') || this.is('/')) l = { k: 'bin', op: this.next().v, l, r: this.unary() };
    return l;
  }
  unary(): Expr {
    if (this.is('-')) {
      this.next();
      return { k: 'neg', e: this.unary() };
    }
    if (this.is('not') && this.is('(', 1)) {
      this.next();
      this.eat('(');
      const e = this.expr();
      this.eat(')');
      return { k: 'not', e };
    }
    return this.postfix();
  }
  postfix(): Expr {
    let e = this.primary();
    for (;;) {
      if (this.is('[')) {
        this.next();
        e = { k: 'index', e, key: this.expr() };
        this.eat(']');
      } else if (this.is('.') && this.peek(1).t === 'id') {
        this.next();
        e = { k: 'index', e, key: { k: 'lit', v: this.next().v } };
      } else return e;
    }
  }
  primary(): Expr {
    const t = this.next();
    if (t.t === 'num' || t.t === 'span') return { k: 'lit', v: Number(t.v) };
    if (t.t === 'str') return { k: 'lit', v: t.v };
    if (t.t === 'op' && t.v === '(') {
      const e = this.expr();
      this.eat(')');
      return e;
    }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') return { k: 'lit', v: t.v === 'true' };
      if (this.is('(')) {
        this.next();
        return { k: 'call', fn: t.v.toLowerCase(), args: this.list(')') };
      }
      return { k: 'col', name: t.v };
    }
    throw new KqlError(`I did not expect ${t.v ? `"${t.v}"` : 'the end of the query'} at ${t.at + 1}.`);
  }
  list(close: string): Expr[] {
    const out: Expr[] = [];
    if (this.is(close)) {
      this.next();
      return out;
    }
    for (;;) {
      out.push(this.expr());
      if (this.is(close)) {
        this.next();
        return out;
      }
      this.eat(',');
    }
  }
}

const num = (v: Value): number => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Number(v));
const text = (v: Value): string =>
  v === null || v === undefined
    ? ''
    : v instanceof Date
      ? v.toISOString()
      : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);
const lower = (v: Value) => text(v).toLowerCase();
/** The whole words of a value, as has matches them: "/telemetry/answer" has "answer", not "answe". */
const terms = (v: Value) =>
  lower(v)
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);

function compare(a: Value, b: Value): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return num(a) - num(b);
}
const same = (a: Value, b: Value) =>
  a instanceof Date || b instanceof Date
    ? num(a) === num(b)
    : a === b || (typeof a !== 'object' && String(a) === String(b) && typeof a === typeof b);

const SCALARS: Record<string, (a: Value[], now: number) => Value> = {
  ago: ([s], now) => new Date(now - num(s)),
  now: (_, now) => new Date(now),
  bin: ([v, s]) =>
    v instanceof Date ? new Date(Math.floor(v.getTime() / num(s)) * num(s)) : Math.floor(num(v) / num(s)) * num(s),
  tostring: ([v]) => text(v),
  toint: ([v]) => Math.trunc(num(v)),
  tolong: ([v]) => Math.trunc(num(v)),
  todouble: ([v]) => num(v),
  toreal: ([v]) => num(v),
  tolower: ([v]) => lower(v),
  toupper: ([v]) => text(v).toUpperCase(),
  strlen: ([v]) => text(v).length,
  round: ([v, d]) => Number(num(v).toFixed(d === undefined ? 0 : num(d))),
  iff: ([c, a, b]) => (c ? a : b),
  iif: ([c, a, b]) => (c ? a : b),
  isempty: ([v]) => v === null || v === undefined || v === '',
  isnotempty: ([v]) => !(v === null || v === undefined || v === ''),
  isnull: ([v]) => v === null || v === undefined,
  isnotnull: ([v]) => !(v === null || v === undefined),
  substring: ([v, start, len]) => text(v).substr(num(start), len === undefined ? undefined : num(len)),
  strcat: (a) => a.map(text).join(''),
  totimespan: ([v]) => num(v),
};

function evaluate(e: Expr, row: Row, now: number): Value {
  switch (e.k) {
    case 'lit':
      return e.v;
    case 'col':
      if (!(e.name in row)) throw new KqlError(`There is no column called "${e.name}" here.`);
      return row[e.name];
    case 'index': {
      const of = evaluate(e.e, row, now);
      const key = evaluate(e.key, row, now);
      if (of === null || typeof of !== 'object') return null;
      return ((of as Record<string, Value>)[text(key)] ?? null) as Value;
    }
    case 'not':
      return !evaluate(e.e, row, now);
    case 'neg':
      return -num(evaluate(e.e, row, now));
    case 'in': {
      const v = evaluate(e.e, row, now);
      const found = e.list.some((x) => same(v, evaluate(x, row, now)));
      return e.negate ? !found : found;
    }
    case 'call': {
      const fn = SCALARS[e.fn];
      if (!fn)
        throw new KqlError(
          AGGREGATES[e.fn] ? `${e.fn}() belongs in summarize.` : `I do not know the function ${e.fn}().`,
        );
      return fn(
        e.args.map((a) => evaluate(a, row, now)),
        now,
      );
    }
    case 'bin': {
      if (e.op === 'and') return Boolean(evaluate(e.l, row, now)) && Boolean(evaluate(e.r, row, now));
      if (e.op === 'or') return Boolean(evaluate(e.l, row, now)) || Boolean(evaluate(e.r, row, now));
      const l = evaluate(e.l, row, now);
      const r = evaluate(e.r, row, now);
      switch (e.op) {
        case '==':
          return same(l, r);
        case '!=':
          return !same(l, r);
        case '=~':
          return lower(l) === lower(r);
        case '!~':
          return lower(l) !== lower(r);
        case '<':
          return compare(l, r) < 0;
        case '<=':
          return compare(l, r) <= 0;
        case '>':
          return compare(l, r) > 0;
        case '>=':
          return compare(l, r) >= 0;
        case 'contains':
          return lower(l).includes(lower(r));
        case '!contains':
          return !lower(l).includes(lower(r));
        case 'has':
          return terms(l).includes(lower(r));
        case '!has':
          return !terms(l).includes(lower(r));
        case 'startswith':
          return lower(l).startsWith(lower(r));
        case 'endswith':
          return lower(l).endsWith(lower(r));
        case '+':
          return l instanceof Date ? new Date(l.getTime() + num(r)) : num(l) + num(r);
        case '-':
          return l instanceof Date && !(r instanceof Date) ? new Date(l.getTime() - num(r)) : num(l) - num(r);
        case '*':
          return num(l) * num(r);
        default:
          return num(r) === 0 ? null : num(l) / num(r);
      }
    }
  }
}

// --------------------------------------------------------------------------------------------------- aggregates

type Agg = (rows: Row[], args: Expr[], now: number) => Value;
function nums(rows: Row[], e: Expr, now: number): number[] {
  return rows
    .map((r) => evaluate(e, r, now))
    .filter((v) => v !== null && v !== undefined)
    .map(num);
}
/** The nearest-rank percentile, as Kusto's estimate gives for small sets. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}
const AGGREGATES: Record<string, Agg> = {
  count: (rows) => rows.length,
  countif: (rows, [p], now) => rows.filter((r) => evaluate(p, r, now)).length,
  sum: (rows, [e], now) => nums(rows, e, now).reduce((s, v) => s + v, 0),
  avg: (rows, [e], now) => {
    const v = nums(rows, e, now);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  },
  min: (rows, [e], now) =>
    rows.map((r) => evaluate(e, r, now)).reduce((m: Value, v) => (m === null || compare(v, m) < 0 ? v : m), null),
  max: (rows, [e], now) =>
    rows.map((r) => evaluate(e, r, now)).reduce((m: Value, v) => (m === null || compare(v, m) > 0 ? v : m), null),
  dcount: (rows, [e], now) => new Set(rows.map((r) => text(evaluate(e, r, now)))).size,
  percentile: (rows, [e, p], now) => percentile(nums(rows, e, now), num(evaluate(p, {}, now))),
  make_set: (rows, [e], now) => [...new Set(rows.map((r) => text(evaluate(e, r, now))))],
};

/** The column name Kusto gives an expression nobody named. */
function nameOf(e: Expr): string {
  if (e.k === 'col') return e.name;
  if (e.k === 'call' && e.fn === 'bin' && e.args[0]) return nameOf(e.args[0]);
  if (e.k === 'call') {
    const inner = e.args[0] && e.args[0].k === 'col' ? `_${e.args[0].name}` : '';
    if (e.fn === 'count') return 'count_';
    if (e.fn === 'percentile' && e.args[1]?.k === 'lit') return `percentile${inner}_${e.args[1].v}`;
    return `${e.fn}${inner || '_'}`;
  }
  if (e.k === 'index' && e.key.k === 'lit') return `${nameOf(e.e)}_${e.key.v}`;
  return 'Column1';
}

// ------------------------------------------------------------------------------------------------------- steps

interface Named {
  name: string;
  e: Expr;
}

/** Sorts rows on a key worked out once for each row, not once for each comparison. The sort is stable. */
function sortBy<K>(rows: Row[], key: (r: Row) => K, cmp: (a: K, b: K) => number): Row[] {
  return rows
    .map((r) => ({ r, k: key(r) }))
    .sort((a, b) => cmp(a.k, b.k))
    .map(({ r }) => r);
}

function namedList(p: Parser, stop: (p: Parser) => boolean): Named[] {
  const out: Named[] = [];
  for (;;) {
    let name = '';
    if (p.peek().t === 'id' && p.is('=', 1)) {
      name = p.next().v;
      p.next();
    }
    const e = p.expr();
    out.push({ name: name || nameOf(e), e });
    if (!p.is(',') || stop(p)) return out;
    p.next();
  }
}

function columnsOf(rows: Row[], known: string[]): string[] {
  const seen = new Set(known);
  for (const r of rows.slice(0, 200)) for (const k of Object.keys(r)) seen.add(k);
  return [...seen];
}

function runSteps(p: Parser, tables: Tables, now: number, closing = 'end'): Result {
  const table = p.ident('a table name');
  if (!tables[table])
    throw new KqlError(`There is no table called ${table}. The tables are: ${Object.keys(tables).join(', ')}.`);
  let rows = tables[table];
  let columns = columnsOf(rows, []);
  let render: Result['render'];
  const at = () => (closing === 'end' ? p.peek().t === 'end' : p.is(closing));
  while (!at()) {
    p.eat('|');
    const step = p.ident('a step, such as where or summarize').toLowerCase();
    if (step === 'where') {
      const e = p.expr();
      rows = rows.filter((r) => Boolean(evaluate(e, r, now)));
    } else if (step === 'project') {
      const items = namedList(p, () => false);
      rows = rows.map((r) => Object.fromEntries(items.map(({ name, e }) => [name, evaluate(e, r, now)])));
      columns = items.map((i) => i.name);
    } else if (step === 'extend') {
      const items = namedList(p, () => false);
      rows = rows.map((r) => {
        const out = { ...r };
        for (const { name, e } of items) out[name] = evaluate(e, out, now);
        return out;
      });
      columns = [...columns.filter((c) => !items.some((i) => i.name === c)), ...items.map((i) => i.name)];
    } else if (step === 'summarize') {
      const aggs = p.is('by') ? [] : namedList(p, (q) => q.is('by'));
      const keys = p.is('by') ? (p.next(), namedList(p, () => false)) : [];
      for (const a of aggs)
        if (a.e.k !== 'call' || !AGGREGATES[a.e.fn])
          throw new KqlError(
            `summarize needs an aggregate such as count() or avg(DurationMs); "${a.name}" is not one.`,
          );
      const groups = new Map<string, { key: Row; rows: Row[] }>();
      for (const r of rows) {
        const key = Object.fromEntries(keys.map(({ name, e }) => [name, evaluate(e, r, now)]));
        const id = JSON.stringify(Object.values(key).map(text));
        const g = groups.get(id) ?? groups.set(id, { key, rows: [] }).get(id)!;
        g.rows.push(r);
      }
      if (!keys.length && !groups.size) groups.set('', { key: {}, rows: [] });
      rows = [...groups.values()].map(({ key, rows: rs }) => ({
        ...key,
        ...Object.fromEntries(
          aggs.map(({ name, e }) => [
            name,
            AGGREGATES[(e as { fn: string }).fn](rs, (e as { args: Expr[] }).args, now),
          ]),
        ),
      }));
      columns = [...keys.map((k) => k.name), ...aggs.map((a) => a.name)];
    } else if (step === 'order' || step === 'sort') {
      p.eat('by');
      const by: { e: Expr; desc: boolean }[] = [];
      do {
        if (by.length) p.next();
        const e = p.expr();
        const dir = p.is('asc') || p.is('desc') ? p.next().v : 'desc'; // Kusto sorts descending unless told
        by.push({ e, desc: dir === 'desc' });
      } while (p.is(','));
      rows = sortBy(
        rows,
        (r) => by.map(({ e }) => evaluate(e, r, now)),
        (ka, kb) => {
          for (let i = 0; i < by.length; i++) {
            const c = compare(ka[i], kb[i]);
            if (c) return by[i].desc ? -c : c;
          }
          return 0;
        },
      );
    } else if (step === 'take' || step === 'limit') {
      rows = rows.slice(0, num(evaluate(p.expr(), {}, now)));
    } else if (step === 'top') {
      const n = num(evaluate(p.expr(), {}, now));
      p.eat('by');
      const e = p.expr();
      const desc = !(p.is('asc') && p.next());
      if (p.is('desc')) p.next();
      rows = sortBy(
        rows,
        (r) => evaluate(e, r, now),
        (a, b) => (desc ? -1 : 1) * compare(a, b),
      ).slice(0, n);
    } else if (step === 'count') {
      rows = [{ Count: rows.length }];
      columns = ['Count'];
    } else if (step === 'distinct') {
      const cols = namedList(p, () => false);
      const seen = new Map<string, Row>();
      for (const r of rows) {
        const out = Object.fromEntries(cols.map(({ name, e }) => [name, evaluate(e, r, now)]));
        seen.set(JSON.stringify(Object.values(out).map(text)), out);
      }
      rows = [...seen.values()];
      columns = cols.map((c) => c.name);
    } else if (step === 'join') {
      let kind = 'innerunique';
      if (p.is('kind')) {
        p.next();
        p.eat('=');
        kind = p.ident('a join kind').toLowerCase();
        if (!['inner', 'innerunique', 'leftouter'].includes(kind))
          throw new KqlError(`I know joins of kind inner, innerunique and leftouter, not ${kind}.`);
      }
      p.eat('(');
      const right = runSteps(p, tables, now, ')');
      p.eat(')');
      p.eat('on');
      const key = p.ident('the column to join on');
      for (const [side, cols] of [
        ['left', columns],
        ['right', right.columns],
      ] as const)
        if (!cols.includes(key)) throw new KqlError(`The ${side} side has no column ${key} to join on.`);
      const index = new Map<string, Row[]>();
      for (const r of right.rows) {
        const bucket = index.get(text(r[key]));
        if (bucket) bucket.push(r);
        else index.set(text(r[key]), [r]);
      }
      const left = kind === 'innerunique' ? [...new Map(rows.map((r) => [text(r[key]), r])).values()] : rows;
      const extra = right.columns.map((c) => (columns.includes(c) ? `${c}1` : c));
      const joined: Row[] = [];
      for (const l of left) {
        const matches = index.get(text(l[key])) ?? [];
        if (!matches.length && kind === 'leftouter')
          joined.push({ ...l, ...Object.fromEntries(extra.map((c) => [c, null])) });
        for (const r of matches)
          joined.push({ ...l, ...Object.fromEntries(right.columns.map((c, i) => [extra[i], r[c]])) });
      }
      rows = joined;
      columns = [...columns, ...extra];
    } else if (step === 'render') {
      const kind = p.ident('a chart, such as timechart').toLowerCase();
      let series: string | undefined;
      if (p.is('with')) {
        p.next();
        p.eat('(');
        while (!p.is(')')) {
          const name = p.ident('a render setting');
          p.eat('=');
          const v = p.next().v;
          if (name.toLowerCase() === 'series') series = v;
          if (p.is(',')) p.next();
        }
        p.eat(')');
      }
      render = { kind, series };
    } else {
      throw new KqlError(
        `I do not know the step "${step}". I know where, project, extend, summarize, order by, take, top, count, distinct, join and render.`,
      );
    }
  }
  return { columns, rows, render };
}

/** Runs one query over the tables. Throws KqlError with what went wrong, and where. */
export function runKql(query: string, tables: Tables, now = Date.now()): Result {
  const p = new Parser(tokenize(query));
  if (p.peek().t === 'end') throw new KqlError('Write a query: a table name, then steps after pipes.');
  return runSteps(p, tables, now);
}

/** A value for a results table: dates in UTC, numbers to two places at most. */
export function show(v: Value): string {
  if (v instanceof Date) return v.toISOString().replace('T', ' ').slice(0, 19);
  if (typeof v === 'number') return String(Number(v.toFixed(2)));
  return text(v);
}
