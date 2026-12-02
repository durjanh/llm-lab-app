// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evalHarnessService as svc,
  type CaseResult,
  type Dataset,
  type EvalEvent,
  type EvalInfo,
  type RunListing,
  type RunOutcome,
  type RunRecord,
} from '@/services/evalHarnessService';
import EvalHarnessPage from './EvalHarnessPage';

const INFO: EvalInfo = {
  check_types: {
    exact: 'e',
    contains: 'c',
    not_contains: 'n',
    regex: 'r',
    json_field: 'j',
    number: 'n',
    max_words: 'm',
    judge: 'J',
  },
  models: ['haiku', 'sonnet'],
  default_model: 'haiku',
  limits: { cases: 3, variants: 2, checks: 2, budget_usd: 2 },
};
const SAMPLE: Dataset = {
  id: 'sample-facts',
  name: 'Facts',
  builtin: true,
  system: 'Be brief.',
  cases: [
    { id: 'capital', input: 'Capital?', checks: [{ type: 'exact', value: 'Canberra' }] },
    { id: 'safe', input: 'Safe?', checks: [{ type: 'judge', value: 'Says no.' }] },
  ],
};
const result = (
  case_id: string,
  variant: string,
  pass: boolean | null,
  extra: Partial<CaseResult> = {},
): CaseResult => ({
  case_id,
  variant,
  model: 'haiku',
  pass,
  output: `answer to ${case_id}`,
  stop: '',
  checks: [{ type: 'exact', pass, why: `why ${case_id}` }],
  ms: 1200,
  cost_usd: 0.001,
  ...extra,
});
const summary = (label: string, passed: number) => ({
  label,
  model: 'haiku',
  cases: 2,
  graded: 2,
  passed,
  errors: 0,
  refused: 0,
  cut_off: 0,
  pass_rate: passed / 2,
  interval: [0.1, 0.9] as [number, number],
  cost_usd: 0.002,
  p50_ms: 1000,
  p95_ms: 2000,
});
const OUTCOME: RunOutcome = {
  run_id: 'r2',
  summary: [summary('A', 2), { ...summary('B', 1), errors: 1 }],
  diffs: {
    A: {
      against: 'r1 · A',
      fixed: ['safe'],
      regressed: [],
      still_pass: 1,
      still_fail: 0,
      not_compared: [],
      p_value: 1,
    },
    B: {
      against: 'r1 · A',
      fixed: [],
      regressed: ['capital'],
      still_pass: 0,
      still_fail: 0,
      not_compared: [],
      p_value: 1,
    },
  },
  pairs: [
    { a: 'A', b: 'B', fixed: [], regressed: ['capital'], still_pass: 1, still_fail: 0, not_compared: [], p_value: 1 },
  ],
  gates: { A: { passed: true, reasons: [] }, B: { passed: false, reasons: ['1 case could not be graded.'] } },
  stopped: 'Stopped at the run’s $0.50 cap.',
  cost_usd: 0.004,
  threshold: 0.8,
};
const LISTING: RunListing = {
  run_id: 'r1',
  at: '2026-12-01T10:00:00',
  dataset: 'Facts',
  dataset_id: 'sample-facts',
  variants: [summary('A', 1)],
  gates: { A: { passed: false, reasons: [] } },
  stopped: null,
};

const page = () =>
  render(
    <MemoryRouter>
      <EvalHarnessPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.spyOn(svc, 'info').mockResolvedValue(INFO);
  vi.spyOn(svc, 'datasets').mockResolvedValue([
    { id: 'sample-facts', name: 'Facts', cases: 2, builtin: true },
    { id: 'abc123abc123', name: 'Mine', cases: 1, builtin: false },
  ]);
  vi.spyOn(svc, 'runs').mockResolvedValue([LISTING]);
  vi.spyOn(svc, 'dataset').mockImplementation(async (id) =>
    id === 'sample-facts' ? SAMPLE : { id, name: 'Mine', system: '', cases: [SAMPLE.cases[0]] },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the eval harness page', () => {
  it('loads the first sample and edits its cases, checks and variants', async () => {
    page();
    const input = await screen.findByLabelText('Case capital input');
    expect(screen.getByLabelText('Variant 1 system prompt')).toHaveProperty('value', 'Be brief.');
    expect(screen.getByLabelText('Judge model')).toBeTruthy(); // the sample has a judge check

    fireEvent.change(input, { target: { value: 'Capital of Australia?' } });
    fireEvent.change(screen.getByLabelText('Case 1 id'), { target: { value: 'cap' } });
    const type = screen.getByLabelText('Case cap check 1 type');
    fireEvent.change(type, { target: { value: 'json_field' } });
    fireEvent.change(screen.getByLabelText('Case cap check 1 path'), { target: { value: 'city' } });
    fireEvent.change(screen.getByLabelText('Case cap check 1 value'), { target: { value: 'Paris' } });
    fireEvent.click(screen.getAllByText('Add a check')[0]);
    fireEvent.change(screen.getByLabelText('Case cap check 2 type'), { target: { value: 'number' } });
    fireEvent.change(screen.getByLabelText('Case cap check 2 tolerance'), { target: { value: '2' } });
    expect(screen.getAllByText('Add a check')).toHaveLength(1); // the first case is at its two-check limit
    fireEvent.click(screen.getByLabelText('Remove check 2 of cap'));
    fireEvent.click(screen.getByText('Add a case'));
    expect(screen.getByLabelText('Case case-3 input')).toBeTruthy();
    expect(screen.queryByText('Add a case')).toBeNull(); // three cases is the limit here
    fireEvent.click(screen.getAllByText('Remove case')[2]);
    fireEvent.click(screen.getAllByText('Remove case')[1]); // the judge case goes, so the judge picker does too
    expect(screen.queryByLabelText('Judge model')).toBeNull();

    fireEvent.change(screen.getByLabelText('Variant 1 label'), { target: { value: 'plain' } });
    fireEvent.click(screen.getByText('Add a variant'));
    expect(screen.getByLabelText('Variant 2 label')).toHaveProperty('value', 'B');
    expect(screen.queryByText('Add a variant')).toBeNull();
    fireEvent.change(screen.getByLabelText('Variant 2 model'), { target: { value: 'sonnet' } });
    fireEvent.change(screen.getByLabelText('Variant 2 system prompt'), { target: { value: 'Terse.' } });
    fireEvent.click(screen.getAllByText('Remove')[1]);
    expect(screen.queryByLabelText('Variant 2 label')).toBeNull();

    fireEvent.change(screen.getByLabelText('Pass rate needed, in per cent'), { target: { value: '150' } });
    expect(screen.getByLabelText('Pass rate needed, in per cent')).toHaveProperty('value', '100');
    fireEvent.change(screen.getByLabelText('Budget for this run, in dollars'), { target: { value: '0' } });
    expect(screen.getByText(/Run 1 case on 1 variant/)).toHaveProperty('disabled', true);
  });

  it('saves a copy of a sample, opens and deletes a saved one, and reads JSON', async () => {
    const save = vi.spyOn(svc, 'saveDataset').mockResolvedValue({ ...SAMPLE, id: 'abc123abc123', builtin: false });
    const del = vi.spyOn(svc, 'deleteDataset').mockResolvedValue({});
    page();
    const saveCopy = await screen.findByText('Save a copy');
    expect(screen.queryByText('Delete')).toBeNull();
    await act(async () => fireEvent.click(saveCopy));
    expect(save).toHaveBeenCalled();
    expect(screen.getByText('Saved “Facts”.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } });

    await act(async () =>
      fireEvent.change(screen.getByLabelText('Open a dataset'), { target: { value: 'abc123abc123' } }),
    );
    expect(svc.dataset).toHaveBeenLastCalledWith('abc123abc123');
    await act(async () => fireEvent.click(screen.getByText('Delete')));
    expect(del).toHaveBeenCalledWith('abc123abc123');

    fireEvent.click(screen.getByText('As JSON'));
    const box = screen.getByLabelText('Dataset as JSON') as HTMLTextAreaElement;
    expect(box.value).toContain('"capital"');
    fireEvent.change(box, { target: { value: '{' } });
    fireEvent.click(screen.getByText('Apply JSON'));
    expect(screen.getByText('That is not JSON.')).toBeTruthy();
    fireEvent.change(box, {
      target: { value: JSON.stringify({ name: 'Pasted', cases: [{ id: 'p', input: 'Hi', checks: [] }] }) },
    });
    fireEvent.click(screen.getByText('Apply JSON'));
    expect(screen.getByLabelText('Case p input')).toBeTruthy();
    expect(screen.getByText('(unsaved)')).toBeTruthy();
    fireEvent.click(screen.getByText('As JSON'));
    fireEvent.click(screen.getByText('Close JSON'));
    expect(screen.queryByLabelText('Dataset as JSON')).toBeNull();
  });

  it('shows what fails: loading, saving, deleting and opening', async () => {
    vi.spyOn(svc, 'saveDataset').mockRejectedValue(new Error('Case “x” needs an input.'));
    vi.spyOn(svc, 'deleteDataset').mockRejectedValue('gone');
    vi.spyOn(svc, 'runRecord').mockRejectedValue(new Error('No run with that id.'));
    page();
    const found1 = await screen.findByText('Save a copy');
    await act(async () => fireEvent.click(found1));
    expect(screen.getByText('Case “x” needs an input.')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByText('Show')));
    expect(screen.getByText('No run with that id.')).toBeTruthy();
    vi.mocked(svc.dataset).mockRejectedValueOnce(new Error('No dataset.'));
    await act(async () =>
      fireEvent.change(screen.getByLabelText('Open a dataset'), { target: { value: 'abc123abc123' } }),
    );
    expect(screen.getByText('No dataset.')).toBeTruthy();
    await act(async () =>
      fireEvent.change(screen.getByLabelText('Open a dataset'), { target: { value: 'abc123abc123' } }),
    );
    await act(async () => fireEvent.click(screen.getByText('Delete')));
    expect(screen.getByText('gone')).toBeTruthy();
  });

  it('says so when the backend is not there', async () => {
    vi.mocked(svc.info).mockRejectedValue(new Error('Start the backend.'));
    page();
    expect(await screen.findByText('Start the backend.')).toBeTruthy();
  });

  it('streams a run into the grid, opens a case and shows each variant against the baseline', async () => {
    let send: (e: EvalEvent) => void = () => undefined;
    let finish: () => void = () => undefined;
    const run = vi.spyOn(svc, 'run').mockImplementation(async (_body, onEvent) => {
      send = onEvent;
      await new Promise<void>((resolve) => (finish = resolve));
    });
    page();
    await screen.findByLabelText('Case capital input');
    fireEvent.click(screen.getByText('Use as baseline'));
    fireEvent.click(screen.getByText('Add a variant'));
    act(() => fireEvent.click(screen.getByText(/Run 2 cases on 2 variants/)));
    expect(run.mock.calls[0][0]).toMatchObject({ baseline_run_id: 'r1', judge_model: 'haiku', threshold: 0.8 });
    expect(screen.getByText('Running… 0 of 4')).toBeTruthy(); // known before the stream starts
    act(() => send({ type: 'start', planned: 4, variants: [], cap_usd: 0.5, baseline: 'r1' }));
    act(() => send({ type: 'case', result: result('capital', 'A', true), spent_usd: 0.001 }));
    act(() =>
      send({
        type: 'case',
        result: result('safe', 'B', null, { error: 'The judge gave no verdict.', stop: 'refusal', output: '' }),
        spent_usd: 0.002,
      }),
    );
    act(() => send({ type: 'case', result: result('capital', 'B', false, { stop: 'max_tokens' }), spent_usd: 0.003 }));
    expect(screen.getByText('Running… 3 of 4')).toBeTruthy();
    expect(screen.getByLabelText('safe on A: not run yet')).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByLabelText('safe on B: error'));
    const detail = screen.getByLabelText('Case detail');
    expect(within(detail).getByText('refused')).toBeTruthy();
    expect(within(detail).getByText('(no answer)')).toBeTruthy();
    expect(within(detail).getByText('The judge gave no verdict.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('capital on B: failed'));
    expect(within(screen.getByLabelText('Case detail')).getByText('cut off')).toBeTruthy();

    act(() => send({ type: 'done', ...OUTCOME }));
    act(() => send({ type: 'error', message: 'Something broke.' }));
    await act(async () => finish());
    expect(screen.getByText('Gate passed')).toBeTruthy();
    expect(screen.getByText('Gate failed')).toBeTruthy();
    expect(screen.getByText('1 case could not be graded.')).toBeTruthy();
    expect(screen.getByText(/Against r1 · A: fixed safe; regressed none/)).toBeTruthy();
    expect(screen.getByText(/Against r1 · A: fixed none; regressed capital/)).toBeTruthy();
    expect(screen.getByText(/better on no case, worse on capital/)).toBeTruthy();
    expect(screen.getByText('Stopped at the run’s $0.50 cap.')).toBeTruthy();
    expect(screen.getByText('Something broke.')).toBeTruthy();
    expect(screen.getByText('$0.0030 spent')).toBeTruthy();
  });

  it('stops a run without calling the stop an error, and reports a failed run', async () => {
    vi.spyOn(svc, 'run').mockImplementation(
      (_body, _on, signal) =>
        new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    page();
    await screen.findByLabelText('Case capital input');
    act(() => fireEvent.click(screen.getByText(/Run 2 cases/)));
    await act(async () => fireEvent.click(screen.getByText('Stop')));
    expect(screen.queryByText('aborted')).toBeNull();
    vi.mocked(svc.run).mockRejectedValue(new Error('The budget is spent.'));
    await act(async () => fireEvent.click(screen.getByText(/Run 2 cases/)));
    expect(screen.getByText('The budget is spent.')).toBeTruthy();
  });

  it('opens a kept run', async () => {
    const record: RunRecord = {
      ...OUTCOME,
      stopped: null,
      pairs: [],
      diffs: {},
      at: LISTING.at,
      dataset: SAMPLE,
      variants: [
        { label: 'A', model: 'haiku', system: '' },
        { label: 'B', model: 'haiku', system: '' },
      ],
      results: [result('capital', 'A', true), result('safe', 'A', true)],
    };
    vi.spyOn(svc, 'runRecord').mockResolvedValue(record);
    page();
    const found2 = await screen.findByText('Show');
    await act(async () => fireEvent.click(found2));
    expect(screen.getByLabelText('capital on A: passed')).toBeTruthy();
    expect(screen.getByLabelText('capital on B: not run yet')).toBeTruthy();
    expect(screen.getByText('$0.0020 spent')).toBeTruthy(); // the run's cost is its results' costs
    fireEvent.click(screen.getByLabelText('safe on A: passed'));
    expect(within(screen.getByLabelText('Case detail')).getByText(/why safe/)).toBeTruthy();
  });
});
