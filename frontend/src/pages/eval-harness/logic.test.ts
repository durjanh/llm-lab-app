import { describe, expect, it } from 'vitest';
import type { CaseResult } from '@/services/evalHarnessService';
import { pct } from '@/lib/format';
import { blankCheck, chance, exportDataset, mark, newCase, parseDataset, seconds, span } from './logic';

const result = (pass: boolean | null): CaseResult => ({
  case_id: 'a',
  variant: 'A',
  model: 'm',
  pass,
  output: '',
  stop: '',
  checks: [],
  ms: 1,
  cost_usd: 0,
});

describe('eval harness logic', () => {
  it('makes new cases with ids no other case has', () => {
    expect(newCase([]).id).toBe('case-1');
    const taken = [
      { id: 'case-2', input: '', checks: [] },
      { id: 'x', input: '', checks: [] },
    ];
    expect(newCase(taken).id).toBe('case-3');
    expect(newCase([{ id: 'case-2', input: '', checks: [] }]).id).toBe('case-3');
    expect(blankCheck('judge')).toEqual({ type: 'judge', value: '', path: '', tolerance: 0 });
  });

  it('reads and writes datasets as JSON', () => {
    expect(() => parseDataset('{')).toThrow('not JSON');
    expect(() => parseDataset('null')).toThrow('"cases"');
    expect(() => parseDataset('{"cases": 1}')).toThrow('"cases"');
    expect(parseDataset('{"cases": []}')).toEqual({ name: 'Imported', system: '', cases: [] });
    const d = { id: 'abc', name: 'N', system: 'S', cases: [] };
    expect(parseDataset(exportDataset(d))).toEqual({ name: 'N', system: 'S', cases: [] });
    expect(exportDataset({ name: 'N', cases: [] })).toContain('"system": ""');
  });

  it('formats numbers and marks', () => {
    expect(pct(null)).toBe('—');
    expect(pct(0.666)).toBe('67%');
    expect(span(null)).toBe('—');
    expect(span([0.2, 0.9])).toBe('20% to 90%');
    expect(seconds(null)).toBe('—');
    expect(seconds(1500)).toBe('1.5 s');
    expect(mark(undefined).tone).toBe('wait');
    expect(mark(result(null)).tone).toBe('err');
    expect(mark(result(true)).text).toBe('✓');
    expect(mark(result(false)).label).toBe('failed');
  });

  it('says whether a difference could be chance', () => {
    expect(chance(1, 0)).toBe('No case changed sides.');
    expect(chance(0.03, 6)).toContain('Unlikely');
    expect(chance(0.5, 2)).toContain('Could well be chance');
  });
});
