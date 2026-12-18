import { describe, expect, it, vi } from 'vitest';
import { LoraService } from './loraService';

/** A client that records each call and answers with what it was asked. */
function client() {
  return {
    get: vi.fn(async (path: string) => ({ path })),
    post: vi.fn(async (path: string, body: unknown) => ({ path, body })),
    delete: vi.fn(async (path: string) => ({ path })),
    stream: vi.fn(async (_path: string, _body: unknown, onLine: (l: unknown) => void) => onLine({ type: 'done' })),
    saveFile: vi.fn(async () => undefined),
  };
}

describe('the LoRA service: from checkpoint to endpoint', () => {
  it('packages, starts, stops, streams and replays through the lab routes', async () => {
    const c = client();
    const svc = new LoraService(c as never);
    const seen = vi.fn();
    await svc.package('abc/1', seen);
    expect(c.stream.mock.calls[0].slice(0, 2)).toEqual(['/api/lora/adapters/abc%2F1/package', {}]);
    expect(seen).toHaveBeenCalledWith({ type: 'done' });
    expect(await svc.serveStatus()).toEqual({ path: '/api/lora/serve' });
    const config = {
      device: 'gpu',
      dtype: 'float32',
      max_batch: 16,
      kv_cache: 'full',
      weights: 'fp4',
      activations: 'fp4',
      p: 0.5,
    } as const;
    expect(await svc.serveStart('abc', config)).toEqual({
      path: '/api/lora/serve',
      body: { adapter_id: 'abc', ...config },
    });
    expect(await svc.serveStop()).toEqual({ path: '/api/lora/serve' });
    await svc.serveChat('an email here', seen);
    expect(c.stream.mock.calls[1].slice(0, 2)).toEqual(['/api/lora/serve/chat', { email: 'an email here' }]);
    await svc.replay(32, [1, 4], seen);
    expect(c.stream.mock.calls[2].slice(0, 2)).toEqual(['/api/lora/serve/replay', { requests: 32, levels: [1, 4] }]);
    await svc.saveTrainingJsonl();
    expect(c.saveFile).toHaveBeenCalledWith('/api/lora/training.jsonl', 'lora-email-task.jsonl');
  });
});
