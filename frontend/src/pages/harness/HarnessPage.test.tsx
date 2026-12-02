// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { harnessService, statusService, type HarnessEvent } from '@/services';
import HarnessPage from './HarnessPage';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    has_credentials: true,
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    default_model: 'claude-haiku-5-5',
    spent_usd: 0,
    budget_usd: 1,
  } as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function page() {
  render(
    <MemoryRouter>
      <HarnessPage />
    </MemoryRouter>,
  );
  await act(async () => undefined); // the status call settles and fills the model lists
}

describe('the harness page', () => {
  it('names the six parts of a harness and what this one does for each', async () => {
    await page();
    for (const part of ['Tool registry', 'Model', 'Context management', 'Guardrails', 'Agent loop', 'Verify'])
      expect(screen.getAllByText(part).length).toBeGreaterThan(0);
  });

  it('simulates the long scenario with a compaction, and verifies every answer', async () => {
    await page();
    expect($('#hlTimeline').textContent).toContain('The harness verifies the answer before the run ends');
    fireEvent.change($<HTMLSelectElement>('#hlScenario'), { target: { value: 'long' } });
    const text = $('#hlTimeline').textContent ?? '';
    expect(text).toContain('The context has grown, so the harness compacts it');
    expect(text).toContain('I reached 19, 26, 33');
    expect(text.match(/is_prime/g)?.length).toBeGreaterThanOrEqual(10);
  });

  it('runs live with a worker model and shows the checks and the compaction', async () => {
    const run = vi.spyOn(harnessService, 'run').mockImplementation(async (_body, onEvent) => {
      const send = (e: HarnessEvent) => onEvent(e);
      send({ type: 'run', run_id: 'r1' });
      send({ type: 'task', task: 'Take 17.', model: 'claude-haiku-5-5', tools: [] });
      send({ type: 'compact', who: 'main', depth: 0, agent: 'main', messages: 4, tokens: 900, summary: 'So far: 24.' });
      send({ type: 'verify', who: 'main', depth: 0, checked: ['392'], unverified: ['392'], passed: false });
      send({ type: 'verify', who: 'main', depth: 0, checked: ['391'], unverified: [], passed: true });
      send({
        type: 'final',
        answer: '17 × 23 = 391.',
        outcome: 'done',
        verified: false,
        usage: {},
        tool_calls: 1,
        tool_seconds: 0,
        wall_seconds: 1,
        cost: 0,
        spent_usd: 0,
      });
    });
    await page();
    const radio = $<HTMLInputElement>('#hlLiveRadio');
    radio.checked = true;
    fireEvent.change(radio);
    expect($<HTMLSelectElement>('#hlWorker').options.length).toBe(3);
    fireEvent.change($<HTMLSelectElement>('#hlWorker'), { target: { value: 'claude-sonnet-5-5' } });
    await act(async () => fireEvent.click($('#hlRun')));
    expect(run.mock.calls[0][0]).toMatchObject({ worker_model: 'claude-sonnet-5-5', model: 'claude-haiku-5-5' });
    const text = $('#hlTimeline').textContent ?? '';
    expect(text).toContain('The harness compacts 4 messages into a summary');
    expect(text).toContain('Not verified: 392 came from no tool, so the answer goes back');
    expect(text).toContain('every number came from a tool');
    expect($('#hlOutcome').textContent).toContain('not verified: some numbers came from no tool');

    run.mockImplementation(async (_body, onEvent) =>
      onEvent({
        type: 'final',
        answer: 'Done.',
        outcome: 'done',
        verified: true,
        usage: {},
        tool_calls: 0,
        tool_seconds: 0,
        wall_seconds: 1,
        cost: 0,
        spent_usd: 0,
      }),
    );
    fireEvent.change($<HTMLSelectElement>('#hlWorker'), { target: { value: '' } });
    await act(async () => fireEvent.click($('#hlRun')));
    expect(run.mock.calls[1][0]).not.toHaveProperty('worker_model');
    expect($('#hlOutcome').textContent).toBe('Done. Done.');
  });
});
