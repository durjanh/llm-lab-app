import { describe, expect, it, vi } from 'vitest';
import { SovereignAiService } from './sovereignAiService';

describe('the sovereign AI service', () => {
  it('reads the info and posts a run', async () => {
    const client = { get: vi.fn(async () => ({ models: [] })), post: vi.fn(async () => ({ results: [] })) };
    const svc = new SovereignAiService(client as never);
    await svc.info();
    await svc.run('Hi', ['a', 'b']);
    expect(client.get).toHaveBeenCalledWith('/api/sovereign-ai/info');
    expect(client.post).toHaveBeenCalledWith('/api/sovereign-ai/run', { task: 'Hi', models: ['a', 'b'] });
  });
});
