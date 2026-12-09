// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  caseworkService,
  type AuditEntry,
  type CaseEvent,
  type CaseworkInfo,
  type Checks,
  type Draft,
  type EvalEvent,
} from '@/services';
import CaseworkPage from './CaseworkPage';
import { FlowDiagram, TOUR, type Stage } from './FlowDiagram';

/* The case-handling page with its service faked: the cases, a streamed run step by step, the caseworker's decision,
   the audit trail and the release gate. Nothing reaches Azure. */

const INFO: CaseworkInfo = {
  ready: true,
  model: 'gpt-5.4-mini',
  embedding: 'text-embedding-3-small',
  search: 'https://srch-lab.search.windows.net',
  index: 'policies',
  prompts: { intake: 'v2', draft: 'v3' },
  gate: { decision_accuracy: 0.8 },
  cases: [
    {
      case_id: 'HR-1001',
      tenant_id: 'T-1',
      tenant: 'Amira Khan',
      received: '2026-03-01',
      channel: 'email',
      complaint: 'Damp in the bedroom has not been fixed after two visits and my son has asthma.',
      status: 'new',
    },
    {
      case_id: 'HR-1002',
      tenant_id: 'T-2',
      tenant: 'Ben Ola',
      received: '2026-03-02',
      channel: 'phone',
      complaint: 'The boiler failed in January and nobody came for nine days.',
      status: 'awaiting approval',
    },
  ],
};

const compensation = (total: number) => ({
  target_date: '2026-02-01',
  days_late: 8,
  daily_rate_gbp: 5,
  delay_gbp: 40,
  service_failure_gbp: 100,
  vulnerability_gbp: 0,
  total_gbp: total,
  working: '8 days late at £5 a day, and £100 for the missed visit',
});
const FIRST: Draft = {
  decision: 'partly_upheld',
  reasons: 'The repair was late but the second visit was kept.',
  compensation: compensation(250),
  goodwill: 'A dehumidifier until the work is done',
  letter: 'Dear Amira Khan, ...',
  claims: [],
};
const REVISED: Draft = { ...FIRST, decision: 'upheld', goodwill: '', compensation: compensation(140) };
const RULES = {
  decision: 'upheld',
  days_late: 8,
  delay_gbp: 40,
  service_failure_gbp: 100,
  vulnerability_gbp: 0,
  total_gbp: 140,
};
const FAILED: Checks = {
  groundedness: [
    { claim: 'The repair was 10 days late', supported: false, note: 'F2 says 8' },
    { claim: 'Two visits were booked', supported: true, note: '' },
  ],
  supported: 1,
  claims: 2,
  unknown_sources: ['F9'],
  rules: RULES,
  mismatches: ['decision', 'total_gbp'],
  problems: true,
};
const PASSED: Checks = {
  ...FAILED,
  groundedness: [{ claim: 'Two visits were booked', supported: true, note: '' }],
  supported: 1,
  claims: 1,
  unknown_sources: [],
  mismatches: [],
  problems: false,
};
const STEPS: CaseEvent[] = [
  {
    type: 'step',
    step: 'intake',
    data: {
      summary: 'Damp not fixed',
      category: 'damp and mould',
      issues: ['damp', 'missed visit'],
      resident_wants: ['a repair'],
      vulnerability_mentioned: 'child with asthma',
    },
  },
  {
    type: 'step',
    step: 'evidence',
    data: {
      calls: [{ tool: 'repairs_history', args: { tenant: 'T-1' }, result: { jobs: 2 } }],
      facts: [{ id: 'F1', fact: 'Two jobs were raised', source: 'repairs' }],
    },
  },
  {
    type: 'step',
    step: 'policy',
    data: {
      queries: [{ query: 'damp repair deadline', hits: [{ id: 'P3', section: 'Damp', score: 1, reranker: 3.1 }] }],
      policies: [{ id: 'P3', title: 'Repairs policy', section: 'Damp', content: 'Damp is fixed within 20 days.' }],
    },
  },
  { type: 'step', step: 'draft', data: FIRST },
  { type: 'step', step: 'checks', data: FAILED },
  { type: 'step', step: 'draft', round: 2, data: REVISED },
  { type: 'step', step: 'checks', round: 2, data: PASSED },
];

/** run() answers when the test says: `emit` sends one event, `finish` ends the stream. */
function fakeRun() {
  const ctl = {
    emit: (_e: CaseEvent) => {},
    finish: () => {},
    fail: (_e: Error) => {},
    signal: undefined as AbortSignal | undefined,
  };
  const spy = vi.spyOn(caseworkService, 'run').mockImplementation((_id, onEvent, signal) => {
    ctl.emit = onEvent;
    ctl.signal = signal;
    return new Promise<void>((resolve, reject) => {
      ctl.finish = resolve;
      ctl.fail = reject;
    });
  });
  return { ctl, spy };
}

const caption = () => document.querySelector('.cw-caption')!.textContent;
const flowStep = () => screen.getByRole('img').getAttribute('aria-label');

beforeEach(() => {
  vi.spyOn(caseworkService, 'info').mockResolvedValue(INFO);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

describe('the casework page', () => {
  it('shows what it runs on, and what is missing when Azure is not set up', async () => {
    render(<CaseworkPage />);
    expect(await screen.findByText(/srch-lab\.search\.windows\.net, index policies/)).toBeTruthy();
    expect(screen.getByText('intake v2 · draft v3')).toBeTruthy();
    expect(screen.queryByText(/Needs Azure/)).toBeNull();
    cleanup();

    vi.spyOn(caseworkService, 'info').mockResolvedValue({
      ...INFO,
      ready: false,
      model: null,
      embedding: '',
      search: null,
    });
    render(<CaseworkPage />);
    expect(await screen.findByText(/Needs Azure/)).toBeTruthy();
    expect(screen.getAllByText(/not configured/)).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Run the agents' }).hasAttribute('disabled')).toBe(true);
  });

  it('says when the backend is older than the page, or what else went wrong', async () => {
    vi.spyOn(caseworkService, 'info').mockRejectedValue(new Error('Request failed with status code 404'));
    render(<CaseworkPage />);
    expect(await screen.findByText('Restart the lab backend: this page is newer than it.')).toBeTruthy();
    cleanup();
    vi.spyOn(caseworkService, 'info').mockRejectedValue(new Error('The lab backend is not running.'));
    render(<CaseworkPage />);
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });

  it('follows a run step by step, then a caseworker edits and approves the letter', async () => {
    const { ctl, spy } = fakeRun();
    const decide = vi.spyOn(caseworkService, 'decide').mockResolvedValue({ status: 'sent', edited: true });
    render(<CaseworkPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run the agents' }));
    expect(spy).toHaveBeenCalledWith('HR-1001', expect.any(Function), expect.any(AbortSignal));
    expect(screen.getByRole('button', { name: 'Agents working…' }).hasAttribute('disabled')).toBe(true);
    expect(caption()).toBe('Live: following the agents as each step finishes.');
    expect(flowStep()).toMatch(/current step: intake$/);
    expect(document.querySelector('.cw-progress .active')!.textContent).toBe('Intake agent');
    expect(screen.getByText('HR-1002').closest('button')!.hasAttribute('disabled')).toBe(true); // no switching mid-run

    const stages: string[] = [];
    for (const e of STEPS) {
      act(() => ctl.emit(e));
      stages.push(flowStep()!.split(': ').pop()!);
    }
    expect(stages).toEqual(['evidence', 'policy', 'draft', 'checks', 'revise', 'checks', 'approval']);
    act(() => ctl.emit({ type: 'done', run_id: 'run-1', status: 'awaiting approval', cost: 0.0123 }));
    await act(async () => ctl.finish());

    expect(screen.getByText('Azure OpenAI cost about $0.0123')).toBeTruthy();
    expect(caption()).toBe('The last run on this case. Expand any step below for the detail.');
    expect(caseworkService.info).toHaveBeenCalledTimes(2); // refreshed after the run
    // each step's detail
    expect(screen.getByText(/child with asthma/)).toBeTruthy();
    expect(screen.getByText('2. Evidence agent: 1 tool calls, 1 facts')).toBeTruthy();
    expect(screen.getByText('repairs_history(T-1)')).toBeTruthy();
    expect(screen.getByText('P3 Damp (3.1)')).toBeTruthy();
    expect(screen.getByText(/Goodwill:/)).toBeTruthy();
    expect(screen.getByText(/4\. Drafting agent, revised after the checks/)).toBeTruthy();
    expect(screen.getByText(/rule check differs on 2/)).toBeTruthy();
    expect(screen.getByText('The repair was 10 days late: F2 says 8')).toBeTruthy();
    expect(screen.getByText('Cites unknown sources: F9')).toBeTruthy();
    expect(screen.getByText('The findings went back to the drafting agent for one revision.')).toBeTruthy();
    expect(screen.getByText('Every claim is supported by its cited facts and policy.')).toBeTruthy();
    expect(document.querySelectorAll('.cw-miss')).toHaveLength(2);
    expect(screen.getByText(/1 of 1 claims grounded/)).toBeTruthy();
    expect(screen.getByText(/upheld · £140/)).toBeTruthy(); // the flow shows the final draft

    // the caseworker: a name is needed, the letter can be edited
    const approve = screen.getByRole('button', { name: 'Approve and send' });
    expect(approve.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('Caseworker name'), { target: { value: 'Sam Reid' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Note/ }), { target: { value: 'Checked the dates' } });
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'Dear Ms Khan, ...' } });
    await act(async () => fireEvent.click(approve));
    expect(decide).toHaveBeenCalledWith('run-1', 'approve', 'Sam Reid', 'Dear Ms Khan, ...', 'Checked the dates');
    expect(screen.getByText('Sent to Amira Khan')).toBeTruthy();
    expect(screen.getByText(/sent \(edited by the caseworker\)/)).toBeTruthy();
    expect(flowStep()).toMatch(/current step: sent$/);
    expect(localStorage.getItem('casework-reviewer')).toBe('Sam Reid');
    expect(screen.getByRole('button', { name: 'Run the agents again' })).toBeTruthy();
  });

  it('stops a run, and shows an error the run sends or throws', async () => {
    const { ctl } = fakeRun();
    render(<CaseworkPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run the agents' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(ctl.signal!.aborted).toBe(true);
    act(() => ctl.emit({ type: 'error', message: 'The model refused.' }));
    await act(async () => ctl.finish());
    expect(screen.getByText('The model refused.')).toBeTruthy();
    expect(flowStep()).toMatch(/current step: idle$/); // nothing finished, nothing running

    fireEvent.click(screen.getByRole('button', { name: 'Run the agents again' }));
    await act(async () => ctl.fail(new Error('The connection dropped.')));
    expect(screen.getByText('The connection dropped.')).toBeTruthy();
    expect(screen.queryByText('The model refused.')).toBeNull();
  });

  it('records a rejection, and shows a decision that failed', async () => {
    const { ctl } = fakeRun();
    const decide = vi
      .spyOn(caseworkService, 'decide')
      .mockRejectedValueOnce(new Error('A reason is needed to approve against failed checks.'))
      .mockResolvedValueOnce({ status: 'rejected', edited: false });
    const read = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    render(<CaseworkPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Run the agents' }));
    act(() => {
      STEPS.slice(0, 5).forEach(ctl.emit); // one draft, and checks that found problems
      ctl.emit({ type: 'done', run_id: 'run-2', status: 'awaiting approval', cost: 0.01 });
    });
    await act(async () => ctl.finish());
    expect(screen.getByText(/approving needs a reason/)).toBeTruthy();
    expect(screen.getByText(/Note \(required\)/)).toBeTruthy();
    const name = screen.getByPlaceholderText('Caseworker name') as HTMLInputElement;
    expect(name.value).toBe(''); // storage that throws is treated as empty
    expect(read).toHaveBeenCalledWith('casework-reviewer');
    fireEvent.change(name, { target: { value: 'Sam Reid' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Approve and send' })));
    expect(screen.getByText('A reason is needed to approve against failed checks.')).toBeTruthy();
    expect(write).toHaveBeenCalled(); // and a failed save does not stop the decision
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Reject' })));
    expect(decide).toHaveBeenLastCalledWith('run-2', 'reject', 'Sam Reid', FIRST.letter, '');
    expect(screen.getByText('Rejected')).toBeTruthy();
    expect(flowStep()).toMatch(/current step: rejected$/);
  });

  it('shows the decision already made on a case run before', async () => {
    const { ctl } = fakeRun();
    render(<CaseworkPage />);
    fireEvent.click(await screen.findByText('HR-1002'));
    expect(screen.getByText(/HR-1002 · Ben Ola \(T-2\) · received 2026-03-02 by phone/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run the agents' }));
    act(() => {
      STEPS.slice(0, 4).forEach(ctl.emit);
      ctl.emit({ type: 'done', run_id: 'run-3', status: 'sent', cost: 0 });
    });
    await act(async () => ctl.finish());
    expect(screen.getByText('Sent to Ben Ola')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
  });

  it('plays the guided tour without calling anything, and can stop it', async () => {
    const run = vi.spyOn(caseworkService, 'run');
    render(<CaseworkPage />);
    const explain = await screen.findByRole('button', { name: '▶ Explain the flow' });
    vi.useFakeTimers();
    fireEvent.click(explain);
    const seen = [caption()];
    for (let i = 1; i < TOUR.length; i++) {
      act(() => vi.advanceTimersByTime(4200));
      seen.push(caption());
    }
    expect(seen).toEqual(TOUR.map((t) => t.caption));
    expect(screen.getByRole('button', { name: `■ Stop (${TOUR.length}/${TOUR.length})` })).toBeTruthy();
    act(() => vi.advanceTimersByTime(4200)); // the tour ends by itself
    expect(caption()).toMatch(/^Press Explain the flow/);
    fireEvent.click(screen.getByRole('button', { name: '▶ Explain the flow' }));
    fireEvent.click(screen.getByRole('button', { name: `■ Stop (1/${TOUR.length})` }));
    expect(caption()).toMatch(/^Press Explain the flow/);
    expect(run).not.toHaveBeenCalled();
  });

  it('shows the audit trail, by case, and whether its hash chain is intact', async () => {
    const entry = (seq: number, over: Partial<AuditEntry> = {}): AuditEntry => ({
      seq,
      at: '2026-03-01T10:00:00.123456Z',
      case_id: 'HR-1001',
      run_id: 'run-1',
      actor: 'intake-agent',
      action: 'intake',
      hash: `h${seq}`,
      prev: `h${seq - 1}`,
      ...over,
    });
    const audit = vi
      .spyOn(caseworkService, 'audit')
      .mockResolvedValueOnce({
        entries: [
          entry(1, { prompt_version: 'v2', model: 'gpt-5.4-mini' }),
          entry(2, { case_id: null, actor: 'gate' }),
        ],
        chain: { intact: true, broken_at: null },
      })
      .mockResolvedValueOnce({ entries: [], chain: { intact: false, broken_at: 4 } })
      .mockRejectedValueOnce(new Error('offline'));
    render(<CaseworkPage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Audit trail' }));
    expect(await screen.findByText(/Hash chain intact/)).toBeTruthy();
    expect(audit).toHaveBeenLastCalledWith(undefined);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('—')).toBeTruthy(); // newest first; an entry with no case
    expect(within(rows[1]).getByText(/prompt v2/)).toBeTruthy();
    expect(within(rows[1]).getByText('2026-03-01 10:00:00')).toBeTruthy();
    expect(rows[1].querySelector('pre')!.textContent).toContain('gpt-5.4-mini'); // the detail leaves out the columns
    expect(rows[1].querySelector('pre')!.textContent).not.toContain('h0');

    fireEvent.change(screen.getByRole('combobox', { name: 'Case' }), { target: { value: 'HR-1002' } });
    expect(await screen.findByText('✗ Chain broken at entry 4')).toBeTruthy();
    expect(audit).toHaveBeenLastCalledWith('HR-1002');
    expect(screen.getByText('No entries yet. Run the agents on a case.')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Case' }), { target: { value: '' } });
    await act(async () => {});
    expect(screen.queryByText(/Chain broken/)).toBeNull(); // a failed read shows nothing rather than old data
  });

  it('runs the release gate case by case and gives the verdict', async () => {
    let emit: (e: EvalEvent) => void = () => {};
    let finish: () => void = () => {};
    const evaluate = vi.spyOn(caseworkService, 'evaluate').mockImplementation((onEvent) => {
      emit = onEvent;
      return new Promise<void>((r) => (finish = r));
    });
    render(<CaseworkPage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Release gate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run the evaluation' }));
    expect(screen.getByRole('button', { name: 'Evaluating… 0 of 2' })).toBeTruthy();
    act(() =>
      emit({
        type: 'case',
        row: {
          case_id: 'HR-1001',
          expected: { decision: 'partly_upheld', compensation_gbp: 140 },
          first: { decision: 'upheld', total_gbp: 250 },
          decision: 'partly_upheld',
          total_gbp: 140,
          revised: true,
          first_ok: false,
          decision_ok: true,
          compensation_ok: true,
          supported: 4,
          claims: 5,
        },
      }),
    );
    act(() =>
      emit({
        type: 'done',
        metrics: { decision_accuracy: 1, groundedness: 0.8, first_draft_accuracy: 0.5, latency_s: 0.3 },
        gate: { decision_accuracy: 0.8, groundedness: 0.9 },
        passed: false,
        cost: 0.1234,
      }),
    );
    await act(async () => finish());
    expect(screen.getByText('FAIL: release blocked')).toBeTruthy();
    expect(screen.getByText(/Claims grounded in their sources/).querySelector('.cw-bad')!.textContent).toBe(
      ' (needs 90%)',
    );
    expect(screen.getByText(/Decision correct/).querySelector('.cw-good')).toBeTruthy();
    expect(screen.getAllByText('(reported, not gated)')).toHaveLength(2);
    expect(screen.getByText(/latency_s/)).toBeTruthy(); // a metric with no name is shown by its key
    expect(screen.getByText('upheld, £250').className).toBe('cw-bad');
    expect(screen.getByText(/\(revised\)/)).toBeTruthy();
    expect(screen.getByText('4/5')).toBeTruthy();

    evaluate.mockImplementationOnce(async (onEvent) => {
      onEvent({
        type: 'done',
        metrics: { decision_accuracy: 1 },
        gate: { decision_accuracy: 0.8 },
        passed: true,
        cost: 0,
      });
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run the evaluation' })));
    expect(screen.getByText('PASS: release allowed')).toBeTruthy();
    evaluate.mockImplementationOnce(async (onEvent) => onEvent({ type: 'error', message: 'Search is down.' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run the evaluation' })));
    expect(screen.getByText('Search is down.')).toBeTruthy();
    evaluate.mockRejectedValueOnce(new Error('The lab backend stopped.'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run the evaluation' })));
    expect(screen.getByText('The lab backend stopped.')).toBeTruthy();
  });
});

describe('the flow diagram', () => {
  const show = (stage: Stage, revised = false, auditCount = 0) => {
    cleanup();
    render(<FlowDiagram stage={stage} revised={revised} auditCount={auditCount} results={{ intake: 'damp' }} />);
    const state = (title: string) => screen.getByText(title).closest('g')!.getAttribute('class')!;
    return { state, svg: document.querySelector('svg')! };
  };

  it('marks finished, running and untouched steps for each stage', () => {
    let { state } = show('idle');
    expect(state('Complaint')).not.toMatch(/done/);
    expect(document.querySelectorAll('.cw-edge.flow, .cw-edge.done')).toHaveLength(0);

    ({ state } = show('policy', false, 1));
    expect(state('② Evidence agent')).toMatch(/done/);
    expect(state('③ Policy search')).toMatch(/active/);
    expect(state('④ Draft')).not.toMatch(/done|active/);
    expect(screen.getByText('damp')).toBeTruthy(); // a finished step's result
    expect(screen.getByText(/1 entry$/)).toBeTruthy();

    ({ state } = show('revise', true, 50));
    expect(state('④ Draft')).toMatch(/active/);
    expect(document.querySelector('.cw-loop')!.getAttribute('class')).toMatch(/flow/);
    expect(document.querySelectorAll('.cw-audit-tick')).toHaveLength(40); // capped
    expect(screen.getByText(/50 entries$/)).toBeTruthy();

    ({ state } = show('approval', true));
    expect(document.querySelector('.cw-loop')!.getAttribute('class')).toMatch(/done/);
    expect(state('⑥ Caseworker')).toMatch(/active/);

    ({ state } = show('sent'));
    expect(state('Letter sent')).toMatch(/done/);
    expect(state('⑤ Checks')).toMatch(/done/);

    ({ state } = show('rejected'));
    expect(state('Letter sent')).toMatch(/hidden/);
    expect(state('⑥ Caseworker')).toMatch(/done/);
    expect(screen.getByText('✕ rejected, not sent')).toBeTruthy();
  });
});
