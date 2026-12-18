// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { historyCompressionService, type HistoryInfo, type Simulated } from '@/services/historyCompressionService';
import { quantBenchService } from '@/services/quantBenchService';
import { statusService } from '@/services/statusService';
import HistoryCompressionPage, { KV_MODELS, Sparkline, rise } from './HistoryCompressionPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const algo = (id: Simulated['id'], name: string, extra: Partial<Simulated> = {}): Simulated => ({
  id,
  name,
  how: `${name}: how it works.`,
  paid: false,
  estimated: false,
  per_turn: [
    { turn: 1, tokens: 100, cached: 0 },
    { turn: 2, tokens: 300, cached: 100 },
  ],
  final_tokens: 300,
  total_tokens: 400,
  cache_share: 0.25,
  cost_usd: 0.004,
  cost_cached_usd: 0.002,
  ...extra,
});
const INFO: HistoryInfo = {
  model: 'claude-haiku-5-5',
  turns: 25,
  messages: 68,
  tokens: 8564,
  system: 'You are the support assistant.',
  conversation: [],
  probes: ['What is my order number?', 'Which day is the delivery now?'],
  recent: 6,
  budget: 3000,
  keep: 0.4,
  algorithms: [
    algo('keep-all', 'Keep everything'),
    algo('truncate', 'Drop the oldest'),
    algo('rolling-summary', 'Rolling summary', { paid: true, estimated: true }),
    algo('prune', 'Prune predictable tokens (LLMLingua)', { estimated: true }),
  ],
  prune_ready: false,
};

function setup(info = INFO) {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    models: ['claude-haiku-5-5'],
    claude_models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    default_model: 'claude-haiku-5-5',
  } as never);
  const load = vi.spyOn(historyCompressionService, 'info').mockResolvedValue(info);
  render(<HistoryCompressionPage />);
  return load;
}

describe('compressing chat history', () => {
  it('shows every algorithm simulated, and re-prices it for another model', async () => {
    const load = setup();
    expect(await screen.findByText('Keep everything')).toBeTruthy();
    expect(screen.getAllByText('(estimated)')).toHaveLength(2);
    expect(screen.getAllByText('25%').length).toBe(4);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'claude-sonnet-5-5' } });
    await waitFor(() => expect(load).toHaveBeenLastCalledWith('claude-sonnet-5-5'));
  });

  it('asks the probes and marks each answer, with what was sent in place of old messages', async () => {
    setup();
    const probe = vi.spyOn(historyCompressionService, 'probe').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'progress', step: 'Rolling summary: asking' });
      onEvent({
        type: 'probed',
        id: 'rolling-summary',
        answers: ['NW-48213', 'Tuesday'],
        correct: [true, false],
        input_tokens: 900,
        sent_tokens: 850,
        summary: 'Summary of the conversation so far: Priya, NW-48213.',
        cost_usd: 0.002,
      });
      onEvent({ type: 'algorithm-error', id: 'prune', message: 'The pruning model did not answer.' });
      onEvent({ type: 'error', message: 'The session budget has run out.' });
      onEvent({ type: 'done', model: 'claude-haiku-5-5' });
    });
    await screen.findByText('Keep everything');
    fireEvent.click(screen.getByLabelText('Probe Drop the oldest')); // off
    fireEvent.click(screen.getByLabelText('Probe Prune predictable tokens (LLMLingua)')); // on
    expect(screen.getByText(/Pruning needs the LoRA environment/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the 4 chosen' }));
    expect(await screen.findByText('1 of 2')).toBeTruthy();
    expect(probe.mock.calls[0][0]).toEqual({
      algorithms: ['keep-all', 'rolling-summary', 'retrieval', 'prune'],
      model: 'claude-haiku-5-5',
    });
    expect(screen.getByTitle('Tuesday').textContent).toBe('✗');
    expect(screen.getByText('The pruning model did not answer.')).toBeTruthy();
    expect(screen.getByText('The session budget has run out.')).toBeTruthy();
    expect(screen.getByText(/Summary of the conversation so far/)).toBeTruthy();
    expect(screen.getByText(/Spent \$0.0020 on this run/)).toBeTruthy();
  });

  it('cancels a probe run quietly, and says why one failed', async () => {
    setup();
    await screen.findByText('Keep everything');
    vi.spyOn(historyCompressionService, 'cancel').mockResolvedValue({ cancelled: true });
    const probe = vi
      .spyOn(historyCompressionService, 'probe')
      .mockImplementation(
        (_b, _e, signal) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('x')))),
      );
    fireEvent.click(screen.getByRole('button', { name: /Ask the/ }));
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel' })));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull());
    probe.mockRejectedValue(new Error('backend gone'));
    fireEvent.click(screen.getByRole('button', { name: /Ask the/ }));
    expect(await screen.findByText('backend gone')).toBeTruthy();
  });

  it('works out KV-cache memory for a model shape, length, users and bits', async () => {
    setup();
    await screen.findByText('Keep everything');
    expect(rise(12, 10)).toBe('+20%');
    expect(KV_MODELS[1].perToken(16)).toBe(327680); // 2 × 80 layers × 8 heads × 128 × 2 bytes
    expect(screen.getByText(/for 16 at once/).textContent).toBe(
      '328 KB a token, so 42.9 GB a conversation and 687.2 GB for 16 at once.',
    );
    fireEvent.change(screen.getByLabelText('Model shape'), { target: { value: 'mla' } });
    fireEvent.change(screen.getByLabelText('Tokens in each conversation'), { target: { value: '8192' } });
    fireEvent.change(screen.getByLabelText('Conversations at once'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Bits per number'), { target: { value: '8' } });
    expect(screen.getByText(/for 1 at once/).textContent).toContain('288 MB a conversation');
  });

  it('measures the KV-cache policies on the GPU', async () => {
    setup();
    await screen.findByText('Keep everything');
    const kv = vi.spyOn(quantBenchService, 'kvcache').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'progress', step: 'h2o: reading' });
      onEvent({
        type: 'policy',
        policy: 'full',
        perplexity: 11.08,
        tokens: 1023,
        kept_tokens: 1023,
        kv_mb: 23.57,
        seconds: 19,
      });
      onEvent({
        type: 'policy',
        policy: 'window',
        perplexity: 45.25,
        tokens: 1023,
        kept_tokens: 128,
        kv_mb: 2.95,
        seconds: 14,
      });
      onEvent({
        type: 'policy',
        policy: 'int8',
        perplexity: 11.06,
        tokens: 1023,
        kept_tokens: 1023,
        kv_mb: 11.78,
        seconds: 19,
      });
    });
    fireEvent.change(screen.getByLabelText('Budget (tokens kept)'), { target: { value: '256' } });
    fireEvent.click(screen.getByLabelText('fp4')); // off
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(await screen.findByText(/45.25 \(\+308%\)/)).toBeTruthy();
    expect(screen.getByText(/11.06 \(0%\)/)).toBeTruthy(); // -0.2% rounds to 0, not -0
    expect(kv.mock.calls[0][0]).toEqual({
      policies: ['full', 'window', 'sinks', 'h2o', 'int8'],
      tokens: 1024,
      budget: 256,
    });
    kv.mockImplementation(async (_b, onEvent) => onEvent({ type: 'error', message: 'The harness stopped.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(await screen.findByText('The harness stopped.')).toBeTruthy();
    kv.mockRejectedValue(new Error('MPS out of memory'));
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(await screen.findByText('MPS out of memory')).toBeTruthy();
  });

  it('says why the page could not load, and draws a sparkline', async () => {
    vi.spyOn(statusService, 'status').mockRejectedValue(new Error('the backend is not running'));
    vi.spyOn(historyCompressionService, 'info').mockResolvedValue(INFO);
    render(<HistoryCompressionPage />);
    expect(await screen.findByText('the backend is not running')).toBeTruthy();
    cleanup();
    const { container } = render(<Sparkline values={[1, 5, 3]} max={5} />);
    expect(container.querySelector('polyline')!.getAttribute('points')).toBe('0,21.8 60,1 120,11.4');
  });
});
