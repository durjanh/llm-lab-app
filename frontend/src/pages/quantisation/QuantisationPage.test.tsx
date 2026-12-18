// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { quantBenchService, type BenchInfo } from '@/services/quantBenchService';
import QuantisationPage, { ShapeChart } from './QuantisationPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const INFO: BenchInfo = {
  ready: true,
  busy: false,
  setup: 'tools/setup-envs.sh lora',
  models: [
    { id: 'smollm2-135m', label: 'SmolLM2 135M', repo: 'HuggingFaceTB/SmolLM2-135M-Instruct', on_disk: true },
    { id: 'qwen3.5-4b', label: 'Qwen3.5 4B Base', repo: 'Qwen/Qwen3.5-4B-Base', on_disk: false },
  ],
  wikitext: true,
  recipes: ['bf16', 'w4a16', 'w4a4', 'vr-sparsequant'],
  layers: ['q_proj', 'down_proj'],
  dtypes: ['float32', 'bfloat16', 'float16'],
};

describe('serving in four bits', () => {
  it('scores the recipes and shows the published results beside them', async () => {
    vi.spyOn(quantBenchService, 'info').mockResolvedValue(INFO);
    const ppl = vi.spyOn(quantBenchService, 'perplexity').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'progress', step: 'bf16: as published' });
      onEvent({ type: 'recipe', recipe: 'bf16', perplexity: 22.8, tokens: 8191, seconds: 1.2, p_chosen: null });
      onEvent({
        type: 'recipe',
        recipe: 'vr-sparsequant',
        perplexity: 28.09,
        tokens: 8191,
        seconds: 22.8,
        p_chosen: { '0.4': 44, '0.85': 154 },
      });
      onEvent({ type: 'done' });
    });
    render(<QuantisationPage />);
    expect(screen.getByText('8.54')).toBeTruthy(); // Nebius's Qwen3.5-4B result
    fireEvent.click(screen.getByLabelText('w4a4')); // off
    fireEvent.change(await screen.findByLabelText('Tokens scored'), { target: { value: '8192' } });
    fireEvent.click(screen.getByRole('button', { name: 'Measure perplexity' }));
    expect(await screen.findByText('0.4: 44, 0.85: 154')).toBeTruthy();
    expect(ppl.mock.calls[0][0]).toEqual({
      model: 'smollm2-135m',
      recipes: ['bf16', 'w4a16', 'vr-sparsequant'],
      tokens: 8192,
    });
    expect(screen.getByText('(+23%)')).toBeTruthy(); // its rise over BF16
  });

  it('says a model downloads first, and that the environment is missing', async () => {
    vi.spyOn(quantBenchService, 'info').mockResolvedValue({ ...INFO, ready: false });
    render(<QuantisationPage />);
    expect(await screen.findByText(/tools\/setup-envs.sh lora/)).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText('Model')[0], { target: { value: 'qwen3.5-4b' } });
    expect(screen.getByText(/Qwen\/Qwen3.5-4B-Base is not on this machine yet/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Measure perplexity' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('times one projection at every call shape and draws the roofline', async () => {
    vi.spyOn(quantBenchService, 'info').mockResolvedValue(INFO);
    const shapes = vi.spyOn(quantBenchService, 'shapes').mockImplementation(async (_b, onEvent) => {
      onEvent({
        type: 'setup',
        device: 'mps',
        model: 'x',
        layer: 'layers.0.mlp.down_proj.weight',
        in_features: 1536,
        out_features: 576,
      });
      for (const [tokens, tflops] of [
        [1, 0.15],
        [1024, 6.9],
        [8192, 15.2],
      ])
        onEvent({ type: 'point', dtype: 'bfloat16', tokens, us: 10, tflops, gbps: 100 });
    });
    render(<QuantisationPage />);
    await screen.findByText('8.54');
    fireEvent.change(screen.getByLabelText('Layer'), { target: { value: 'q_proj' } });
    fireEvent.click(screen.getByLabelText('float32')); // off
    fireEvent.click(screen.getByRole('button', { name: 'Time it' }));
    expect(await screen.findByText(/Timing layers.0.mlp.down_proj.weight \(1536 → 576\)/)).toBeTruthy();
    expect(shapes.mock.calls[0][0]).toEqual({ model: 'smollm2-135m', layer: 'q_proj', dtypes: ['bfloat16'] });
    fireEvent.mouseEnter(screen.getByTestId('shape-bfloat16-8192'));
    expect(screen.getByRole('status').textContent).toMatch(/8,192 tokens a call: 10 µs, 15.2 TFLOP\/s/);
    expect(screen.getByText('8K')).toBeTruthy();
  });

  it('reports errors, and a cancel quietly', async () => {
    vi.spyOn(quantBenchService, 'info').mockResolvedValue(INFO);
    const ppl = vi.spyOn(quantBenchService, 'perplexity').mockImplementation(async (_b, onEvent) => {
      onEvent({ type: 'error', message: 'MPS out of memory' });
    });
    render(<QuantisationPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Measure perplexity' }));
    expect(await screen.findByText('MPS out of memory')).toBeTruthy();
    ppl.mockRejectedValue(new Error('backend gone'));
    fireEvent.click(screen.getByRole('button', { name: 'Measure perplexity' }));
    expect(await screen.findByText('backend gone')).toBeTruthy();
    const cancel = vi.spyOn(quantBenchService, 'cancel').mockResolvedValue({ cancelled: true });
    ppl.mockImplementation(
      (_b, _e, signal) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('x')))),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Measure perplexity' }));
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Measure perplexity' })).toBeTruthy());
    expect(cancel).toHaveBeenCalled();
    expect(screen.queryByText('x')).toBeNull();
  });

  it('says why the page could not load, and draws no chart without points', async () => {
    vi.spyOn(quantBenchService, 'info').mockRejectedValue(new Error('the backend is not running'));
    render(<QuantisationPage />);
    expect(await screen.findByText('the backend is not running')).toBeTruthy();
    const { container } = render(<ShapeChart points={[]} />);
    expect(container.innerHTML).toBe('');
  });
});
