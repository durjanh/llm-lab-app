import { describe, expect, it, vi } from 'vitest';
import { BuddyService } from './buddyService';

describe('the Buddy service', () => {
  it('reads the team, sets it up, and holds a conversation', async () => {
    const client = {
      get: vi.fn(async () => ({})),
      post: vi.fn(async () => ({ chat_id: 'c1' })),
      stream: vi.fn(async () => undefined),
      delete: vi.fn(async () => ({})),
    };
    const svc = new BuddyService(client as never);
    const onEvent = vi.fn();
    await svc.info();
    await svc.setup();
    await svc.start();
    await svc.turn('c/1', 'Hi', onEvent);
    await svc.end('c/1');
    expect(client.get).toHaveBeenCalledWith('/api/buddy/info');
    expect(client.post).toHaveBeenCalledWith('/api/buddy/setup', {});
    expect(client.post).toHaveBeenCalledWith('/api/buddy/chats', {});
    expect(client.stream).toHaveBeenCalledWith('/api/buddy/chats/c%2F1/turn', { text: 'Hi' }, onEvent, undefined);
    expect(client.delete).toHaveBeenCalledWith('/api/buddy/chats/c%2F1');
  });
});
