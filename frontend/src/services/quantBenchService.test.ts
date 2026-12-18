import { describe, expect, it, vi } from 'vitest';
import { QuantBenchService } from './quantBenchService';

describe('the 4-bit serving bench service', () => {
  it('asks for info, streams both measurements and cancels, through the lab routes', async () => {
    const client = {
      get: vi.fn(async (path: string) => ({ path })),
      post: vi.fn(async (path: string) => ({ path })),
      stream: vi.fn(async (_p: string, _b: unknown, onLine: (l: unknown) => void) => onLine({ type: 'done' })),
    };
    const svc = new QuantBenchService(client as never);
    const seen = vi.fn();
    expect(await svc.info()).toEqual({ path: '/api/quant-bench/info' });
    await svc.perplexity({ model: 'qwen3.5-0.8b', recipes: ['bf16'], tokens: 8192 }, seen);
    await svc.shapes({ model: 'smollm2-135m', layer: 'down_proj', dtypes: ['bfloat16'] }, seen);
    expect(client.stream.mock.calls.map((c) => c[0])).toEqual([
      '/api/quant-bench/perplexity',
      '/api/quant-bench/shapes',
    ]);
    expect(seen).toHaveBeenCalledWith({ type: 'done' });
    expect(await svc.cancel()).toEqual({ path: '/api/quant-bench/cancel' });
  });
});
