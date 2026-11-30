import { describe, expect, it, vi } from 'vitest';
import { CodingService } from './codingService';

describe('the coding service', () => {
  it('streams a run, carrying the system prompt through', async () => {
    const client = { stream: vi.fn(async () => undefined) };
    const svc = new CodingService(client as never);
    await svc.run({ prompt: 'Go', mode: 'default', system: 'You are Scout.' }, () => undefined);
    expect(client.stream).toHaveBeenCalledWith(
      '/api/coding/run',
      { prompt: 'Go', mode: 'default', system: 'You are Scout.' },
      expect.any(Function),
      undefined,
    );
  });

  it('creates a session carrying the system prompt', async () => {
    const client = { post: vi.fn(async () => ({ session_id: 's1' })) };
    const svc = new CodingService(client as never);
    await svc.create('files', [], 'You are Scout.');
    expect(client.post).toHaveBeenCalledWith('/api/coding/sessions', {
      workspace: 'files',
      memory: [],
      system: 'You are Scout.',
    });
  });
});
