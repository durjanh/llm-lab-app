import { describe, expect, it, vi } from 'vitest';
import { KernelsService } from './kernelsService';

describe('the kernel lab service', () => {
  it('asks for info, checks, asks the agent and cancels, through the lab routes', async () => {
    const client = {
      get: vi.fn(async (path: string) => ({ path })),
      post: vi.fn(async (path: string) => ({ path })),
      stream: vi.fn(async (_p: string, _b: unknown, onLine: (l: unknown) => void) => onLine({ type: 'done' })),
    };
    const svc = new KernelsService(client as never);
    const seen = vi.fn();
    expect(await svc.info()).toEqual({ path: '/api/kernels/info' });
    await svc.check({ board: 'prefixsum', source: 'k', plan: [{ kernel: 'k', threads: 'n', group: 256 }] }, seen);
    await svc.agent({ board: 'histogram', rounds: 2, model: 'claude-haiku-5-5' }, seen);
    expect(client.stream.mock.calls.map((c) => c[0])).toEqual(['/api/kernels/check', '/api/kernels/agent']);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(await svc.cancel()).toEqual({ path: '/api/kernels/cancel' });
  });
});
