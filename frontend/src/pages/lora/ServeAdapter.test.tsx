// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loraService,
  type LoraAdapter,
  type LoraPackage,
  type ReplayEvent,
  type ReplaySummary,
  type ServeConfig,
  type ServeStatus,
} from '@/services/loraService';
import ServeAdapter, { snippet } from './ServeAdapter';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const adapter = {
  id: 'cd15bc155615',
  model_id: 'HuggingFaceTB/SmolLM2-135M-Instruct',
  config: { r: 16 },
  after: { all_fields: 0.95 },
} as unknown as LoraAdapter;
const CONFIG: ServeConfig = {
  device: 'gpu',
  dtype: 'float32',
  max_batch: 16,
  kv_cache: 'full',
  weights: 'as-trained',
  activations: 'as-trained',
  p: 0.5,
};
const PKG: LoraPackage = {
  adapter_id: adapter.id,
  model: 'lab-lora-cd15bc155615',
  base_model: adapter.model_id,
  files: [{ name: 'model.safetensors', sha256: 'ab'.repeat(32), bytes: 538_000_000 }],
  runtime: { torch: '2.15.0' },
  checks: [{ name: 'Chat template', ok: true, detail: 'ends the prompt', guards: 'a lost system prompt' }],
  ok: true,
  created: 1,
};
const base = { base_url: 'http://127.0.0.1:8097/v1', port: 8097, ready: true, batches: [] };
const stopped = (packages: LoraPackage[] = []): ServeStatus => ({ ...base, state: 'stopped', packages });
const running = (config = CONFIG): ServeStatus => ({
  ...base,
  state: 'running',
  packages: [PKG],
  adapter_id: adapter.id,
  config,
  model: PKG.model,
  device: 'mps',
});

function summary(config: ServeConfig, concurrency: number): ReplaySummary {
  return {
    config,
    concurrency,
    requests: 32,
    errors: 0,
    wall_s: 1,
    ttft_p50_ms: 40,
    ttft_p90_ms: 60,
    latency_p50_ms: 500,
    itl_p90_ms: 10,
    interactivity_p90: 100 / concurrency,
    tok_s_output: 100 * concurrency,
    tok_s_total: 400 * concurrency,
    requests_per_s: 2,
    all_fields: 1,
    valid_json: 1,
    batches: 2,
    mean_batch: concurrency,
    max_batch_seen: concurrency,
  };
}

const show = () => render(<ServeAdapter adapters={[adapter]} system="Extract the order." />);
/** Waits for the running endpoint's own line. "Serving" alone is also in a paragraph that is there from the start, so a
    test that waited for that could click Replay before the status had arrived, while it was still disabled. */
const serving = () => screen.findByText(/^Serving at/);
/** The replay's results table, found by its first column. */
const results = () => screen.getByRole('columnheader', { name: 'Configuration' }).closest('table')!;

describe('from checkpoint to endpoint', () => {
  it('writes the client code an application would run', () => {
    const code = snippet('http://127.0.0.1:8097/v1', 'lab-lora-x', 'Say "hi"');
    expect(code).toMatch(/base_url="http:\/\/127\.0\.0\.1:8097\/v1"/);
    expect(code).toMatch(/model="lab-lora-x", stream=True/);
    expect(code).toContain('SYSTEM = "Say \\"hi\\""');
  });

  it('packages an adapter, showing each pin and check, then lists the package', async () => {
    vi.spyOn(loraService, 'serveStatus')
      .mockResolvedValueOnce(stopped())
      .mockResolvedValue(stopped([PKG]));
    vi.spyOn(loraService, 'package').mockImplementation(async (_id, onEvent) => {
      onEvent({ type: 'progress', step: 'Folding the adapter into the base weights' });
      onEvent({ type: 'file', name: 'model.safetensors', sha256: 'ab'.repeat(32), bytes: 538_000_000 });
      onEvent({ type: 'check', name: 'Streamed text joins up', ok: false, detail: '3 pieces', guards: 'lost spaces' });
      onEvent({ type: 'error', message: 'One check failed.' });
    });
    show();
    expect(await screen.findByText('Package the adapter first.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Package' }));
    expect(await screen.findByText(/Pinned model.safetensors \(538 MB\) abababababab…/)).toBeTruthy();
    expect(screen.getByText(/✗ Streamed text joins up/)).toBeTruthy();
    expect(screen.getByText('One check failed.')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Package again' })).toBeTruthy());
  });

  it('shows a saved package, starts the endpoint, streams an answer and stops it', async () => {
    vi.spyOn(loraService, 'serveStatus').mockResolvedValue(stopped([PKG]));
    const start = vi.spyOn(loraService, 'serveStart').mockResolvedValue({ ...running(), weight_error: 0.094 });
    vi.spyOn(loraService, 'serveStop').mockResolvedValue(stopped([PKG]));
    vi.spyOn(loraService, 'serveChat').mockImplementation(async (_email, onEvent) => {
      onEvent({ type: 'delta', text: '{"customer": ', ms: 30 });
      onEvent({ type: 'delta', text: '"Isla Reid"}', ms: 40 });
      onEvent({
        type: 'done',
        ttft_ms: 30,
        ms: 400,
        itl_ms: 10,
        tokens: 12,
        prompt_tokens: 121,
        tok_s: 99,
        finish_reason: 'stop',
        model: PKG.model,
        parsed: { customer: 'Isla Reid' },
      });
    });
    show();
    expect(await screen.findByText(/Packaged as/)).toBeTruthy();
    expect(screen.getByText(/✓ Chat template/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Batch up to'), { target: { value: '32' } });
    fireEvent.change(screen.getByLabelText('Precision'), { target: { value: 'bfloat16' } });
    fireEvent.change(screen.getByLabelText('KV cache'), { target: { value: 'off' } });
    fireEvent.change(screen.getByLabelText('Weights'), { target: { value: 'fp4' } });
    fireEvent.change(screen.getByLabelText('Activations'), { target: { value: 'vr-sparsequant' } });
    fireEvent.change(screen.getByLabelText('VR-SparseQuant p'), { target: { value: '0.4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start the endpoint' }));
    await serving();
    expect(start).toHaveBeenCalledWith(adapter.id, {
      device: 'gpu',
      dtype: 'bfloat16',
      max_batch: 32,
      kv_cache: 'off',
      weights: 'fp4',
      activations: 'vr-sparsequant',
      p: 0.4,
    });
    expect(screen.getByText(/Rounding moved each layer’s weights by 9.4% on average/)).toBeTruthy();
    expect(screen.getAllByText(/base_url="http:\/\/127\.0\.0\.1:8097\/v1"/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Stream it' }));
    expect(await screen.findByText(/First token after 30 ms, then 99 tokens a second/)).toBeTruthy();
    expect(screen.getByLabelText('Streamed answer').textContent).toBe('{"customer": "Isla Reid"}');
    expect(screen.getByText(/It parses as JSON/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText('Stopped.')).toBeTruthy();
  });

  it('says why packaging could not start, and that an endpoint stopped by itself', async () => {
    vi.spyOn(loraService, 'serveStatus').mockResolvedValue({
      ...stopped([PKG]),
      message: 'The endpoint stopped by itself. See the backend log.',
    });
    vi.spyOn(loraService, 'package').mockRejectedValue(new Error('The training environment is not installed.'));
    show();
    expect(await screen.findByText('The endpoint stopped by itself. See the backend log.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Package again' }));
    expect(await screen.findByText('The training environment is not installed.')).toBeTruthy();
  });

  it('half precision is not offered on the CPU', async () => {
    vi.spyOn(loraService, 'serveStatus').mockResolvedValue(stopped([PKG]));
    show();
    await screen.findByText(/Packaged as/);
    fireEvent.change(screen.getByLabelText('Precision'), { target: { value: 'float16' } });
    fireEvent.change(screen.getByLabelText('Device'), { target: { value: 'cpu' } });
    expect((screen.getByRole('option', { name: 'float16' }) as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Start the endpoint' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says why the endpoint did not start, a chat failed, or the status could not be read', async () => {
    const status = vi
      .spyOn(loraService, 'serveStatus')
      .mockResolvedValueOnce(stopped([PKG]))
      .mockResolvedValue({ ...stopped([PKG]), state: 'failed', message: 'Port 8097 is in use by another program.' });
    vi.spyOn(loraService, 'serveStart').mockRejectedValue(new Error('Port 8097 is in use by another program.'));
    show();
    await screen.findByText(/Packaged as/);
    fireEvent.click(screen.getByRole('button', { name: 'Start the endpoint' }));
    expect((await screen.findAllByText('Port 8097 is in use by another program.')).length).toBe(2);

    status.mockResolvedValue(running());
    cleanup();
    vi.spyOn(loraService, 'serveChat').mockImplementation(async (_e, onEvent) => {
      onEvent({ type: 'error', message: 'The endpoint did not answer.' });
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Stream it' }));
    expect(await screen.findByText('The endpoint did not answer.')).toBeTruthy();
    vi.spyOn(loraService, 'serveChat').mockRejectedValue(new Error('The endpoint is not running.'));
    vi.spyOn(loraService, 'serveStop').mockRejectedValue(new Error('backend gone'));
    fireEvent.click(screen.getByRole('button', { name: 'Stream it' }));
    expect(await screen.findByText('The endpoint is not running.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(await screen.findByText('backend gone')).toBeTruthy();

    cleanup();
    status.mockRejectedValue(new Error('the backend is not running'));
    show();
    expect(await screen.findByText('the backend is not running')).toBeTruthy();
  });

  it('replays traffic at the chosen levels, draws the curve and tables each level', async () => {
    vi.spyOn(loraService, 'serveStatus').mockResolvedValue(running());
    const replay = vi.spyOn(loraService, 'replay').mockImplementation(async (_n, levels, onEvent) => {
      onEvent({ type: 'run', run_id: 'r' } as ReplayEvent);
      onEvent({ type: 'progress', step: 'C=1: sending 32' });
      onEvent({ type: 'request', concurrency: 1, i: 0, done: 1, of: 32, ok: true });
      for (const c of levels) onEvent({ type: 'summary', ...summary(CONFIG, c) });
      onEvent({ type: 'done' });
    });
    show();
    await serving();
    fireEvent.click(screen.getByLabelText('C=2')); // on
    fireEvent.click(screen.getByLabelText('C=16')); // off
    fireEvent.change(screen.getByLabelText('Emails per level'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await screen.findByRole('img', { name: /Total throughput against P90 interactivity/ });
    expect(replay.mock.calls[0].slice(0, 2)).toEqual([60, [1, 2, 4]]);
    expect(within(results()).getAllByRole('row')).toHaveLength(4); // a header and three levels
    expect(screen.queryByText(/measure the simulation, not the format/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'clear results' }));
    expect(screen.queryByRole('img', { name: /Total throughput/ })).toBeNull();
  });

  it('reports a failed replay, and a cancelled one quietly', async () => {
    vi.spyOn(loraService, 'serveStatus').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20)); // as a busy machine would: Replay stays disabled until then
      return running();
    });
    const replay = vi.spyOn(loraService, 'replay').mockImplementation(async (_n, _l, onEvent) => {
      onEvent({ type: 'error', message: 'A replay is already running.' });
    });
    show();
    await serving();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(await screen.findByText('A replay is already running.')).toBeTruthy();

    replay.mockImplementation((_n, _l, onEvent, signal) => {
      onEvent({ type: 'request', concurrency: 4, i: 0, done: 3, of: 32, ok: true });
      return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Replay' })); // back from busy once the first replay ends
    expect(await screen.findByText('C=4: 3 of 32 answered')).toBeTruthy();
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Replay' })).toBeTruthy());
    expect(screen.queryByText('aborted')).toBeNull();

    replay.mockRejectedValue(new Error('network down'));
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(await screen.findByText('network down')).toBeTruthy();
  });

  it('holds five configurations on the chart, then asks to clear before a sixth', async () => {
    const status = vi.spyOn(loraService, 'serveStatus').mockResolvedValue(running());
    let batch = 1;
    vi.spyOn(loraService, 'replay').mockImplementation(async (_n, _l, onEvent) => {
      onEvent({ type: 'summary', ...summary({ ...CONFIG, max_batch: batch }, 1) });
    });
    show();
    await serving();
    for (batch = 1; batch <= 5; batch++) {
      status.mockResolvedValue(running({ ...CONFIG, max_batch: batch + 1 }));
      fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
      await waitFor(() => expect(within(results()).getAllByRole('row')).toHaveLength(batch + 1)); // a header, a row each
      await waitFor(() => expect(screen.getByRole('button', { name: 'Replay' })).toBeTruthy());
    }
    expect(await screen.findByText(/The chart holds 5 configurations/)).toBeTruthy();
    expect(screen.queryByText(/measure the simulation, not the format/)).toBeNull();
    expect((screen.getByRole('button', { name: 'Replay' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says simulated activation formats are compared on accuracy, not speed', async () => {
    vi.spyOn(loraService, 'serveStatus').mockResolvedValue(running());
    vi.spyOn(loraService, 'replay').mockImplementation(async (_n, _l, onEvent) => {
      onEvent({
        type: 'summary',
        ...summary({ ...CONFIG, weights: 'fp4', activations: 'vr-sparsequant', p: 0.85 }, 4),
      });
    });
    show();
    await serving();
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(await screen.findByText(/measure the simulation, not the format/)).toBeTruthy();
    expect(within(results()).getByText(/W4A4 VR-SQ p 0.85/)).toBeTruthy();
  });

  it('shows nothing without an adapter, and follows the list when the chosen one is deleted', async () => {
    vi.spyOn(loraService, 'serveStatus').mockResolvedValue(stopped());
    const { container, rerender } = render(<ServeAdapter adapters={[]} system="" />);
    expect(container.innerHTML).toBe('');
    const other = { ...adapter, id: 'aaaaaaaaaaaa' } as LoraAdapter;
    rerender(<ServeAdapter adapters={[adapter, other]} system="" />);
    fireEvent.change(await screen.findByLabelText('Adapter'), { target: { value: other.id } });
    rerender(<ServeAdapter adapters={[adapter]} system="" />);
    await waitFor(() => expect((screen.getByLabelText('Adapter') as HTMLSelectElement).value).toBe(adapter.id));
  });
});
