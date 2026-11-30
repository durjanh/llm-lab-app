import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from './apiClient';
import { CoworkService } from './coworkService';

describe('the Cowork service', () => {
  it('sends each request to its route with what the page chose', async () => {
    const client = {
      get: vi.fn().mockResolvedValue('got'),
      post: vi.fn().mockResolvedValue('posted'),
      delete: vi.fn().mockResolvedValue(undefined),
      stream: vi.fn().mockResolvedValue(undefined),
    };
    const s = new CoworkService(client as unknown as ApiClient);
    const id = 'c'.repeat(32);
    await s.info();
    await s.browse();
    await s.browse('/Users/me/Documents');
    await s.grant('/f', 'edit', true);
    await s.revoke('/f');
    await s.start('/f');
    const onEvent = vi.fn();
    await s.task(id, 'Tidy', 'claude-haiku-5-5', onEvent);
    await s.changes(id);
    await s.apply(id, ['a.txt']);
    await s.discard(id);
    await s.backups(id);
    await s.undo(id, 'b1');
    await s.schedule('/f', 'Report', 'weekly', 'claude-haiku-5-5');
    await s.unschedule('s1');
    expect(client.get.mock.calls).toEqual([
      ['/api/cowork/info'],
      ['/api/cowork/browse', { params: {} }],
      ['/api/cowork/browse', { params: { path: '/Users/me/Documents' } }],
      [`/api/cowork/sessions/${id}/changes`],
      [`/api/cowork/sessions/${id}/backups`],
    ]);
    expect(client.post.mock.calls).toEqual([
      ['/api/cowork/permissions', { folder: '/f', access: 'edit', always: true }],
      ['/api/cowork/permissions/revoke', { folder: '/f' }],
      ['/api/cowork/sessions', { folder: '/f' }],
      [`/api/cowork/sessions/${id}/apply`, { paths: ['a.txt'] }],
      [`/api/cowork/sessions/${id}/discard`, {}],
      [`/api/cowork/sessions/${id}/backups/b1/undo`, {}],
      ['/api/cowork/schedules', { folder: '/f', task: 'Report', every: 'weekly', model: 'claude-haiku-5-5' }],
    ]);
    expect(client.stream).toHaveBeenCalledWith(
      `/api/cowork/sessions/${id}/tasks`,
      { text: 'Tidy', model: 'claude-haiku-5-5' },
      onEvent,
      undefined,
    );
    expect(client.delete).toHaveBeenCalledWith('/api/cowork/schedules/s1');
  });
});
