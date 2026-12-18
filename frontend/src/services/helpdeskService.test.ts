import { describe, expect, it, vi } from 'vitest';
import { HelpdeskService } from './helpdeskService';

describe('the helpdesk service', () => {
  it('reads the call centre through the lab route', async () => {
    const client = { get: vi.fn(async (path: string) => ({ path })) };
    expect(await new HelpdeskService(client as never).desk()).toEqual({ path: '/api/helpdesk/desk' });
  });
});
