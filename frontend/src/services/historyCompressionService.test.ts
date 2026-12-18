import { describe, expect, it, vi } from 'vitest';
import { HistoryCompressionService } from './historyCompressionService';
import { QuantBenchService } from './quantBenchService';

describe('the history compression service', () => {
  it('asks for the simulation, runs the probes and cancels, through the lab routes', async () => {
    const client = {
      get: vi.fn(async (path: string) => ({ path })),
      post: vi.fn(async (path: string) => ({ path })),
      stream: vi.fn(async (_p: string, _b: unknown, onLine: (l: unknown) => void) => onLine({ type: 'done' })),
    };
    const svc = new HistoryCompressionService(client as never);
    expect(await svc.info()).toEqual({ path: '/api/history-compression/info' });
    expect(await svc.info('claude-sonnet-5-5')).toEqual({
      path: '/api/history-compression/info?model=claude-sonnet-5-5',
    });
    const seen = vi.fn();
    await svc.probe({ algorithms: ['window'], model: 'claude-haiku-5-5' }, seen);
    await new QuantBenchService(client as never).kvcache({ policies: ['full'], tokens: 1024, budget: 128 }, seen);
    expect(client.stream.mock.calls.map((c) => c[0])).toEqual([
      '/api/history-compression/probe',
      '/api/quant-bench/kvcache',
    ]);
    expect(await svc.cancel()).toEqual({ path: '/api/history-compression/cancel' });
  });
});
