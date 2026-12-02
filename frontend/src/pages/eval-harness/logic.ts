import { pct } from '@/lib/format';
import type { CaseResult, Check, CheckType, Dataset, EvalCase } from '@/services/evalHarnessService';

/** What each check type asks for, so the editor shows only the boxes that type uses. */
export const FIELDS: Record<CheckType, { value: string; path?: boolean; tolerance?: boolean }> = {
  exact: { value: 'Exact answer' },
  contains: { value: 'Must contain' },
  not_contains: { value: 'Must not contain' },
  regex: { value: 'Pattern' },
  json_field: { value: 'Equals (blank: just present)', path: true },
  number: { value: 'Number', tolerance: true },
  max_words: { value: 'Most words' },
  judge: { value: 'Rubric for the judge' },
};

export const CHECK_TYPES = Object.keys(FIELDS) as CheckType[];

export const blankCheck = (type: CheckType = 'contains'): Check => ({ type, value: '', path: '', tolerance: 0 });

/** A new case with an id no other case has. */
export function newCase(cases: EvalCase[]): EvalCase {
  const ids = new Set(cases.map((c) => c.id));
  let n = cases.length + 1;
  while (ids.has(`case-${n}`)) n += 1;
  return { id: `case-${n}`, input: '', checks: [blankCheck()] };
}

/** Reads a dataset pasted as JSON, in the shape the page exports and tools/eval_gate.py takes. */
export function parseDataset(json: string): Dataset {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('That is not JSON.');
  }
  const d = data as Partial<Dataset> | null;
  if (!d || typeof d !== 'object' || !Array.isArray(d.cases)) throw new Error('A dataset needs a "cases" list.');
  return {
    name: typeof d.name === 'string' ? d.name : 'Imported',
    system: typeof d.system === 'string' ? d.system : '',
    cases: d.cases,
  };
}

/** The dataset as the JSON the page exports: no id, so importing it elsewhere saves a new copy. */
export const exportDataset = (d: Dataset): string =>
  JSON.stringify({ name: d.name, system: d.system ?? '', cases: d.cases }, null, 2);

export const span = (i: [number, number] | null): string => (i ? `${pct(i[0])} to ${pct(i[1])}` : '—');

export const seconds = (ms: number | null): string => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);

/** A graded case as a mark and a tone: passed, failed, or could not be graded. */
export function mark(r: Pick<CaseResult, 'pass'> | undefined): { text: string; tone: string; label: string } {
  if (!r) return { text: '·', tone: 'wait', label: 'not run yet' };
  if (r.pass === null) return { text: '!', tone: 'err', label: 'error' };
  return r.pass ? { text: '✓', tone: 'pass', label: 'passed' } : { text: '✗', tone: 'fail', label: 'failed' };
}

/** How likely the difference is to be chance, in words a reader can act on. */
export function chance(p: number, changed: number): string {
  if (changed === 0) return 'No case changed sides.';
  if (p < 0.05) return `Unlikely to be chance (p = ${p}).`;
  return `Could well be chance (p = ${p}): too few cases changed to tell.`;
}
