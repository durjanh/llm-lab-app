// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kernelsService, type KernelsInfo } from '@/services/kernelsService';
import { statusService } from '@/services/statusService';
import KernelsPage, { fold } from './KernelsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const board = (id: 'prefixsum' | 'histogram', title: string) => ({
  id,
  title,
  pattern: id === 'prefixsum' ? 'Inclusive scan' : 'Counting into bins',
  operation: `${title}: the operation.`,
  input: 'int32 x[n]',
  output: 'int32 y[n]',
  check: 'every position exactly',
  sizes: [1024, 1048576],
  starter: { source: `kernel void ${id}_start(`, plan: [{ kernel: `${id}_start`, threads: '1', group: 32 }] },
});
const INFO: KernelsInfo = {
  ready: true,
  busy: false,
  setup: 'tools/setup-envs.sh lora',
  boards: [board('prefixsum', 'PrefixSum'), board('histogram', 'Histogram')],
  leaderboard: {
    prefixsum: [
      {
        score: 3.2,
        source: 'kernel void fast(',
        plan: [{ kernel: 'fast', threads: 'n', group: 256 }],
        by: 'claude-sonnet-5-5',
        at: 1,
        sizes: [{ n: 1048576, us: 90, reference_us: 300, speedup: 3.3 }],
      },
    ],
  },
};

function setup(info = INFO) {
  vi.spyOn(kernelsService, 'info').mockResolvedValue(info);
  vi.spyOn(statusService, 'status').mockResolvedValue({
    models: ['claude-haiku-5-5'],
    claude_models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    default_model: 'claude-haiku-5-5',
  } as never);
  return render(<KernelsPage />);
}

describe('the kernel lab', () => {
  it('folds the harness events into one verdict', () => {
    let v = fold({ sizes: [] }, { type: 'check-compile', ok: true });
    v = fold(v, { type: 'check-size', n: 1024, us: 10, reference_us: 20, speedup: 2 });
    v = fold(v, { type: 'check-result', correct: true, score: 2 });
    expect(v).toEqual({
      sizes: [{ type: 'check-size', n: 1024, us: 10, reference_us: 20, speedup: 2 }],
      correct: true,
      score: 2,
    });
    expect(fold({ sizes: [] }, { type: 'check-compile', ok: false }).compile).toBe('It did not compile.');
    expect(fold({ sizes: [] }, { type: 'attempt', attempt: 1, of: 2 })).toEqual({ sizes: [] });
  });

  it('checks your kernel on the GPU and loads one from the leaderboard', async () => {
    setup();
    const check = vi.spyOn(kernelsService, 'check').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'check-compile', ok: true });
      onEvent({ type: 'check-size', n: 1024, us: 12.5, reference_us: 40, speedup: 3.2 });
      onEvent({ type: 'check-result', correct: true, score: 3.2 });
      onEvent({ type: 'done', correct: true, score: 3.2 });
    });
    expect(await screen.findByText('PrefixSum: the operation.')).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByLabelText('Metal source') as HTMLTextAreaElement).value).toBe('kernel void prefixsum_start('),
    );
    fireEvent.click(screen.getByRole('button', { name: 'load' }));
    expect((screen.getByLabelText('Metal source') as HTMLTextAreaElement).value).toBe('kernel void fast(');
    fireEvent.click(screen.getByRole('button', { name: 'Check on this GPU' }));
    expect(await screen.findByText(/Correct at every position/)).toBeTruthy();
    expect(check.mock.calls[0][0]).toEqual({
      board: 'prefixsum',
      source: 'kernel void fast(',
      plan: [{ kernel: 'fast', threads: 'n', group: 256 }],
    });
    expect(screen.getAllByText('3.2×', { selector: 'td' }).length).toBe(2); // this check's speed-up, and the leaderboard's score
    fireEvent.click(screen.getByRole('button', { name: 'back to the starter' }));
    expect((screen.getByLabelText('Metal source') as HTMLTextAreaElement).value).toBe('kernel void prefixsum_start(');
  });

  it('shows what was wrong: a bad plan, a compile error, a wrong position, a harness error', async () => {
    setup();
    await screen.findByText('PrefixSum: the operation.');
    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: '[oops' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check on this GPU' }));
    expect(screen.getByText(/The plan is not valid JSON/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: '[]' } });
    vi.spyOn(kernelsService, 'check').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'check-rejected', problems: ['Dispatch 1 is not an object.'] });
      onEvent({ type: 'check-compile', ok: false, message: "error: unknown type 'flaot'" });
      onEvent({ type: 'check-wrong', n: 1048576, position: 1024, expected: 4517, got: 2, wrong: 1047552 });
      onEvent({ type: 'check-error', message: 'The harness stopped.' });
      onEvent({ type: 'error', message: 'The GPU is already checking a kernel.' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check on this GPU' }));
    expect(await screen.findByText(/position 1024 should be 4517 but was 2/)).toBeTruthy();
    expect(screen.getByText(/Plan rejected: Dispatch 1/)).toBeTruthy();
    expect(screen.getByText("error: unknown type 'flaot'")).toBeTruthy();
    expect(screen.getByText('The harness stopped.')).toBeTruthy();
    expect(screen.getByText('The GPU is already checking a kernel.')).toBeTruthy();
  });

  it('runs the agent: each round’s kernel, the harness verdict and what the model was told', async () => {
    setup();
    const agent = vi.spyOn(kernelsService, 'agent').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'attempt', attempt: 1, of: 2 });
      onEvent({
        type: 'candidate',
        attempt: 1,
        explanation: 'SIMD scan per block.',
        source: 'kernel void a(',
        plan: [],
        cost_usd: 0.01,
      });
      onEvent({ type: 'check-wrong', n: 1048576, position: 1024, expected: 9, got: 2, wrong: 5 });
      onEvent({ type: 'verdict', attempt: 1, correct: false, score: null, feedback: 'Wrong at n = 1,048,576.' });
      onEvent({ type: 'candidate', attempt: 2, explanation: 'No kernel.', source: '', plan: [], cost_usd: 0.02 });
      onEvent({ type: 'done', best: null, cost_usd: 0.02, model: 'claude-sonnet-5-5' });
    });
    await screen.findByText('PrefixSum: the operation.');
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'claude-sonnet-5-5' } });
    fireEvent.change(screen.getByLabelText('Rounds'), { target: { value: '2' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the model for a faster kernel' }));
    expect(await screen.findByText('SIMD scan per block.')).toBeTruthy();
    expect(agent.mock.calls[0][0]).toEqual({ board: 'prefixsum', rounds: 2, model: 'claude-sonnet-5-5' });
    expect(screen.getByText('Told the model: Wrong at n = 1,048,576.')).toBeTruthy();
    expect(screen.getByText(/No correct kernel this run. 2 rounds/)).toBeTruthy();
    expect(screen.getAllByText('Source and plan')).toHaveLength(1); // the second round brought no source
  });

  it('switches board, reports a best result, and cancels quietly', async () => {
    setup();
    await screen.findByText('PrefixSum: the operation.');
    fireEvent.click(screen.getByRole('tab', { name: /Histogram/ }));
    expect(await screen.findByText('Histogram: the operation.')).toBeTruthy();
    expect(screen.getByText('No correct kernel yet.')).toBeTruthy();
    const agent = vi.spyOn(kernelsService, 'agent').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'done', best: 4.1, cost_usd: 0.03 });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the model for a faster kernel' }));
    expect(await screen.findByText(/Best this run: 4.1× PyTorch/)).toBeTruthy();
    vi.spyOn(kernelsService, 'cancel').mockResolvedValue({ cancelled: true });
    agent.mockImplementation(
      (_b, _e, signal) =>
        new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the model for a faster kernel' }));
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel' })));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull());
    expect(screen.queryByText('aborted')).toBeNull();
    agent.mockRejectedValue(new Error('This session has spent its budget.'));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the model for a faster kernel' }));
    expect(await screen.findByText('This session has spent its budget.')).toBeTruthy();
  });

  it('says the environment is missing, or why the page could not load', async () => {
    setup({ ...INFO, ready: false, leaderboard: {} });
    expect(await screen.findByText(/tools\/setup-envs.sh lora/)).toBeTruthy();
    expect(screen.getAllByText('no kernel yet')).toHaveLength(2);
    cleanup();
    vi.spyOn(kernelsService, 'info').mockRejectedValue(new Error('the backend is not running'));
    render(<KernelsPage />);
    expect(await screen.findByText('the backend is not running')).toBeTruthy();
  });
});
