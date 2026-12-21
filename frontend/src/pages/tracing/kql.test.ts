import { describe, expect, it } from 'vitest';
import { KqlError, percentile, runKql, show, tokenize, type Tables } from './kql';

const NOW = Date.UTC(2026, 11, 21, 12, 0);
const T = (m: number) => new Date(NOW - m * 60_000);
const TABLES: Tables = {
  AppRequests: [
    {
      TimeGenerated: T(1),
      Id: 'a',
      OperationId: 'op1',
      Name: 'POST /answer',
      Success: true,
      DurationMs: 100,
      ResultCode: '200',
      Properties: { model: 'small' },
    },
    {
      TimeGenerated: T(2),
      Id: 'b',
      OperationId: 'op2',
      Name: 'POST /answer',
      Success: false,
      DurationMs: 300,
      ResultCode: '502',
      Properties: { model: 'large' },
    },
    {
      TimeGenerated: T(8),
      Id: 'c',
      OperationId: 'op3',
      Name: 'GET /status',
      Success: true,
      DurationMs: 5,
      ResultCode: '200',
      Properties: { model: 'small' },
    },
    {
      TimeGenerated: T(90),
      Id: 'd',
      OperationId: 'op4',
      Name: 'POST /answer',
      Success: true,
      DurationMs: 900,
      ResultCode: '200',
      Properties: {},
    },
  ],
  AppDependencies: [
    { TimeGenerated: T(2), OperationId: 'op2', Target: 'model', Success: false, DurationMs: 50 },
    { TimeGenerated: T(2), OperationId: 'op2', Target: 'retrieval', Success: true, DurationMs: 20 },
    { TimeGenerated: T(1), OperationId: 'op1', Target: 'model', Success: true, DurationMs: 40 },
  ],
};
const q = (query: string) => runKql(query, TABLES, NOW);
const rows = (query: string) => q(query).rows;

describe('reading a query', () => {
  it('reads numbers, timespans, strings with escapes, names, operators and comments', () => {
    const toks = tokenize('x > 1.5 and y == "a\\"b" // ignored\n| take 5m');
    expect(toks.map((t) => [t.t, t.v])).toEqual([
      ['id', 'x'], ['op', '>'], ['num', '1.5'], ['id', 'and'], ['id', 'y'], ['op', '=='], ['str', 'a"b'],
      ['op', '|'], ['id', 'take'], ['span', '300000'], ['end', ''],
    ]); // prettier-ignore
    expect(
      tokenize('.5 2d 10ms 3s 1h')
        .map((t) => t.v)
        .slice(0, 5),
    ).toEqual(['.5', '172800000', '10', '3000', '3600000']);
  });

  it('says what it cannot read, and where', () => {
    expect(() => tokenize('x == "open')).toThrow('never closed');
    expect(() => tokenize('x # y')).toThrow('the character "#" at 3');
    expect(() => tokenize('5x')).toThrow('number at 1');
  });
});

describe('the steps', () => {
  it('filters on time and conditions', () => {
    expect(rows('AppRequests | where TimeGenerated > ago(1h) and Success == false').map((r) => r.Id)).toEqual(['b']);
    expect(rows('AppRequests | where Name contains "ANSWER" and not(DurationMs > 500)')).toHaveLength(2);
    expect(rows('AppRequests | where Name !contains "answer" or ResultCode in ("502")').map((r) => r.Id)).toEqual([
      'b',
      'c',
    ]);
    expect(
      rows('AppRequests | where ResultCode !in ("200") and Name startswith "post" and Name endswith "ANSWER"'),
    ).toHaveLength(1);
    expect(
      rows('AppRequests | where Name =~ "get /STATUS" and Name !~ "x" and Name has "status" and Name !has "q"'),
    ).toHaveLength(1);
    // Found in review: has matches whole terms, as Kusto does; contains matches any part
    expect(rows('AppRequests | where Name has "answe"')).toHaveLength(0);
    expect(rows('AppRequests | where Name has "ANSWER"')).toHaveLength(3);
    expect(rows('AppRequests | where Name !has "answe"')).toHaveLength(4);
  });

  it('projects, renames, extends and computes', () => {
    const r = rows(
      'AppRequests | take 1 | project Name, ms = DurationMs * 2 + 1 - 1 / 1, model = tostring(Properties["model"]), m2 = Properties.model',
    );
    expect(r).toEqual([{ Name: 'POST /answer', ms: 200, model: 'small', m2: 'small' }]);
    const e = q('AppRequests | take 1 | extend fast = iff(DurationMs < 200, "yes", "no"), n = -DurationMs');
    expect(e.columns.slice(-2)).toEqual(['fast', 'n']);
    expect([e.rows[0].fast, e.rows[0].n]).toEqual(['yes', -100]);
  });

  it('summarizes with every aggregate, by keys and bins, and names columns as Kusto does', () => {
    const r = q(
      'AppRequests | where TimeGenerated > ago(1h) | summarize count(), countif(Success == false), sum(DurationMs), avg(DurationMs), min(DurationMs), max(DurationMs), dcount(Name), percentile(DurationMs, 50), make_set(Name) by bin(TimeGenerated, 1h)',
    );
    expect(r.columns).toEqual([
      'TimeGenerated',
      'count_',
      'countif_',
      'sum_DurationMs',
      'avg_DurationMs',
      'min_DurationMs',
      'max_DurationMs',
      'dcount_Name',
      'percentile_DurationMs_50',
      'make_set_Name',
    ]);
    expect(r.rows).toEqual([
      { TimeGenerated: new Date(Date.UTC(2026, 11, 21, 11)), count_: 3, countif_: 1, sum_DurationMs: 405, avg_DurationMs: 135, min_DurationMs: 5, max_DurationMs: 300, dcount_Name: 2, percentile_DurationMs_50: 100, make_set_Name: ['POST /answer', 'GET /status'] },
    ]); // prettier-ignore
    expect(rows('AppRequests | where Name == "nothing" | summarize n = count(), a = avg(DurationMs)')).toEqual([
      { n: 0, a: null },
    ]);
    expect(rows('AppRequests | summarize n = count() by bucket = bin(DurationMs, 500)')).toEqual([
      { bucket: 0, n: 3 },
      { bucket: 500, n: 1 },
    ]);
  });

  it('compares times, and every comparison has its opposite', () => {
    expect(rows('AppRequests | where TimeGenerated == ago(1m)').map((r) => r.Id)).toEqual(['a']);
    expect(
      rows('AppRequests | where Name != "GET /status" and DurationMs <= 300 and DurationMs >= 100').map((r) => r.Id),
    ).toEqual(['a', 'b']);
    expect(q('AppRequests | take 1 | project 1 + 1').columns).toEqual(['Column1']); // an unnamed expression
  });

  it('sorts, takes the top, counts and finds distinct values', () => {
    expect(rows('AppRequests | order by DurationMs').map((r) => r.Id)).toEqual(['d', 'b', 'a', 'c']); // descending unless told
    expect(rows('AppRequests | sort by Name asc, DurationMs desc').map((r) => r.Id)).toEqual(['c', 'd', 'b', 'a']);
    expect(rows('AppRequests | top 2 by DurationMs asc').map((r) => r.Id)).toEqual(['c', 'a']);
    expect(rows('AppRequests | top 1 by DurationMs desc').map((r) => r.Id)).toEqual(['d']);
    expect(rows('AppRequests | limit 2')).toHaveLength(2);
    expect(rows('AppRequests | count')).toEqual([{ Count: 4 }]);
    expect(q('AppRequests | distinct Name').rows).toHaveLength(2);
  });

  it('joins on a column: unique by default, inner for every pair, leftouter keeps the rest', () => {
    const unique = rows('AppRequests | join (AppDependencies) on OperationId');
    expect(unique.map((r) => r.Target)).toEqual(['model', 'model', 'retrieval']);
    expect(
      rows(
        'AppRequests | join kind=inner (AppDependencies | where Success == false) on OperationId | project Name, Target, DurationMs, DurationMs1',
      ),
    ).toEqual([{ Name: 'POST /answer', Target: 'model', DurationMs: 300, DurationMs1: 50 }]);
    const outer = rows('AppRequests | join kind=leftouter (AppDependencies | where Target == "model") on OperationId');
    expect(outer).toHaveLength(4);
    expect(outer.find((r) => r.Id === 'c')!.Target).toBeNull();
  });

  it('sets how to draw the result', () => {
    expect(
      q('AppRequests | summarize count() by bin(TimeGenerated, 5m) | render timechart with (series=Name, title=x)')
        .render,
    ).toEqual({ kind: 'timechart', series: 'Name' });
    expect(q('AppRequests | render columnchart').render).toEqual({ kind: 'columnchart', series: undefined });
  });
});

describe('scalar functions', () => {
  it('work on times, text and numbers', () => {
    const [r] = rows(
      'AppRequests | take 1 | project a = now() - TimeGenerated, b = TimeGenerated + 1m, c = round(10 / 3, 2), d = toint(2.9), e = tolower("AB"), f = toupper("ab"), g = strlen("abc"), h = isempty(""), i = isnotempty("x"), j = isnull(Properties["none"]), k = isnotnull(1), l = substring("hello", 1, 3), m = strcat("a", 1), n = todouble("2.5"), o = iif(false, 1, 2), p = 1 / 0, q = tolong(3.2), s = toreal("1"), t = totimespan(5m), u = TimeGenerated - 1m',
    );
    expect(r).toMatchObject({
      a: 60_000,
      c: 3.33,
      d: 2,
      e: 'ab',
      f: 'AB',
      g: 3,
      h: true,
      i: true,
      j: true,
      k: true,
      l: 'ell',
      m: 'a1',
      n: 2.5,
      o: 2,
      p: null,
      q: 3,
      s: 1,
      t: 300_000,
    });
    expect((r.b as Date).getTime() - (r.u as Date).getTime()).toBe(120_000);
  });
});

describe('mistakes are explained', () => {
  it.each([
    ['', 'Write a query'],
    ['Nothing', 'no table called Nothing'],
    ['AppRequests | where Missing > 1', 'no column called "Missing"'],
    ['AppRequests | explode', 'do not know the step "explode"'],
    ['AppRequests | summarize Name', 'needs an aggregate'],
    ['AppRequests | where count() > 1', 'count() belongs in summarize'],
    ['AppRequests | where nope(1)', 'do not know the function nope()'],
    ['AppRequests | where (Success', 'Expected ")"'],
    ['AppRequests | where', 'did not expect the end of the query'],
    ['AppRequests | join kind=cross (AppDependencies) on OperationId', 'not cross'],
    ['AppRequests | join (AppDependencies) on Target', 'left side has no column Target'],
    ['AppRequests | join (AppDependencies | project Target) on OperationId', 'right side has no column OperationId'],
    ['AppRequests | 5', 'Expected a step'],
    ['AppRequests | take 1 | project x = ,', 'did not expect ","'],
  ])('%s', (query, words) => {
    expect(() => q(query)).toThrow(KqlError);
    expect(() => q(query)).toThrow(words);
  });
});

describe('showing values', () => {
  it('dates in UTC, numbers to two places, objects as JSON', () => {
    expect(show(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)))).toBe('2026-01-02 03:04:05');
    expect([show(2), show(2.345), show(null), show({ a: 1 }), show('x'), show(true)]).toEqual([
      '2',
      '2.35',
      '',
      '{"a":1}',
      'x',
      'true',
    ]);
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5, 1, 9, 3], 95)).toBe(9);
  });
});
