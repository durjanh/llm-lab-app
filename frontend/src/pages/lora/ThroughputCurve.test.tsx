// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReplaySummary, ServeConfig } from '@/services/loraService';
import { ThroughputCurve, addPoint, configKey, configLabel, formatLabel, ticks, type Curve } from './ThroughputCurve';

afterEach(cleanup);

const GPU: ServeConfig = {
  device: 'gpu',
  dtype: 'float32',
  max_batch: 16,
  kv_cache: 'full',
  weights: 'as-trained',
  activations: 'as-trained',
  p: 0.5,
};
const CPU: ServeConfig = {
  device: 'cpu',
  dtype: 'bfloat16',
  max_batch: 1,
  kv_cache: 'off',
  weights: 'fp4',
  activations: 'vr-sparsequant',
  p: 0.4,
};

function summary(config: ServeConfig, concurrency: number, interactivity: number | null, total: number | null) {
  return {
    config,
    concurrency,
    requests: 32,
    errors: 0,
    wall_s: 1,
    ttft_p50_ms: 40,
    ttft_p90_ms: 60,
    latency_p50_ms: 500,
    itl_p90_ms: interactivity ? 1000 / interactivity : null,
    interactivity_p90: interactivity,
    tok_s_output: total ? total / 4 : null,
    tok_s_total: total,
    requests_per_s: 2,
    all_fields: 1,
    valid_json: 1,
    batches: 2,
    mean_batch: concurrency,
    max_batch_seen: concurrency,
  } satisfies ReplaySummary;
}

describe('the throughput curve', () => {
  it('names a configuration and keeps one point per concurrency level, the newest run winning', () => {
    expect(configLabel(GPU)).toBe('GPU · float32 · batch ≤ 16 · KV on');
    expect(configLabel(CPU)).toBe('CPU · bfloat16 · W4A4 VR-SQ p 0.4 · batch ≤ 1 · KV off');
    expect(formatLabel({ ...CPU, activations: 'as-trained' })).toBe('W4A16');
    expect(formatLabel({ ...CPU, weights: 'as-trained', activations: 'paired-4-8' })).toBe('W16A4 paired 4:8');
    expect(formatLabel({ ...CPU, activations: 'fp4' })).toBe('W4A4');
    expect(formatLabel({ ...CPU, activations: 'elementwise-2-4' })).toBe('W4A4 2:4');
    expect(configKey(GPU)).toBe('gpu/float32/16/full/as-trained/as-trained/');
    expect(configKey(CPU)).toBe('cpu/bfloat16/1/off/fp4/vr-sparsequant/0.4');
    let curves: Curve[] = [];
    curves = addPoint(curves, summary(GPU, 1, 100, 400));
    curves = addPoint(curves, summary(GPU, 4, 80, 1000));
    curves = addPoint(curves, summary(CPU, 1, 90, 300));
    curves = addPoint(curves, summary(GPU, 4, 70, 1100)); // run again
    expect(curves.map((c) => c.label)).toEqual([configLabel(GPU), configLabel(CPU)]);
    expect(curves[0].points.map((p) => [p.concurrency, p.tok_s_total])).toEqual([
      [1, 400],
      [4, 1100],
    ]);
  });

  it('steps its axes in ones, twos and fives', () => {
    expect(ticks(108, 6)).toEqual([0, 20, 40, 60, 80, 100, 120]);
    expect(ticks(2880)).toEqual([0, 1000, 2000, 3000]);
    expect(ticks(0.7)).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
    expect(ticks(0)).toEqual([0, 1]);
  });

  it('draws a line per configuration, labels the newest one’s levels, and explains a point on hover', () => {
    let curves: Curve[] = [];
    for (const [c, i, t] of [
      [1, 100, 370],
      [16, 60, 2880],
    ] as const)
      curves = addPoint(curves, summary(GPU, c, i, t));
    curves = addPoint(curves, summary(CPU, 1, 99, 330));
    curves = addPoint(curves, summary(CPU, 8, null, null)); // nothing measured at this level: not drawn
    const { container } = render(<ThroughputCurve curves={curves} />);
    expect(screen.getByText(configLabel(GPU))).toBeTruthy();
    expect(container.querySelectorAll('polyline')).toHaveLength(2);
    const labels = [...container.querySelectorAll('text.c-label')];
    expect(labels.map((t) => t.textContent)).toEqual(['C=1']); // only the newest configuration's points
    expect(labels[0].getAttribute('text-anchor')).toBe('end'); // near the right edge, it reads inwards
    fireEvent.mouseEnter(screen.getByTestId('point-0-16'));
    expect(screen.getByRole('status').textContent).toMatch(/C=16: 60 tokens\/s per user, 2,880 tokens\/s in all/);
    fireEvent.mouseLeave(container.querySelector('svg')!);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('draws nothing until a level has been measured', () => {
    const { container } = render(
      <ThroughputCurve curves={[{ key: 'k', label: 'k', points: [summary(GPU, 1, null, null)] }]} />,
    );
    expect(container.innerHTML).toBe('');
  });
});
