import { describe, expect, it, vi } from 'vitest';
import { EvalHarnessService, type RunRequest } from './evalHarnessService';

describe('the eval harness service', () => {
  it('calls each route', async () => {
    const client = {
      get: vi.fn(async () => ({})),
      post: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      stream: vi.fn(async () => undefined),
    };
    const svc = new EvalHarnessService(client as never);
    await svc.info();
    await svc.datasets();
    await svc.dataset('a b');
    await svc.saveDataset({ name: 'x', cases: [] });
    await svc.deleteDataset('abc');
    await svc.runs();
    await svc.runRecord('r1');
    const body = { dataset: { name: 'x', cases: [] }, variants: [] } as unknown as RunRequest;
    const onEvent = () => undefined;
    await svc.run(body, onEvent);
    expect(client.get.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      '/api/eval-harness/info',
      '/api/eval-harness/datasets',
      '/api/eval-harness/datasets/a%20b',
      '/api/eval-harness/runs',
      '/api/eval-harness/runs/r1',
    ]);
    expect(client.post).toHaveBeenCalledWith('/api/eval-harness/datasets', { name: 'x', cases: [] });
    expect(client.delete).toHaveBeenCalledWith('/api/eval-harness/datasets/abc');
    expect(client.stream).toHaveBeenCalledWith('/api/eval-harness/run', body, onEvent, undefined);
  });
});
