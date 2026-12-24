// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShopService } from './shopService';

afterEach(() => window.sessionStorage.clear());

describe('signing in to the shop', () => {
  it('hands over the guest browsing and chat, or says there is none', async () => {
    const post = vi.fn(async () => ({ token: 't', customer: { id: 'c1', display_name: 'Kate' } }));
    const svc = new ShopService({ post, setHeader: vi.fn() } as never);
    const event = { event_id: 'e1', type: 'search', ts: 1, page: 'home', props: {} } as never;
    await svc.signIn('c1', [event], 'chat-1');
    await svc.createAccount('Robin', 'robin@example.test', [], 'chat-2');
    await svc.signIn('c1');
    expect(post.mock.calls).toEqual([
      ['/api/shop/session', { customer_id: 'c1', guest_events: [event], chat_session_id: 'chat-1' }],
      ['/api/shop/accounts', { display_name: 'Robin', email: 'robin@example.test', chat_session_id: 'chat-2' }],
      ['/api/shop/session', { customer_id: 'c1', chat_session_id: null }],
    ]);
  });

  it('uses the new session at once, so what is asked for next is asked as that shopper', async () => {
    const setHeader = vi.fn();
    const post = vi.fn(async () => ({ token: 't', customer: { id: 'c1', display_name: 'Kate' } }));
    const svc = new ShopService({ post, setHeader } as never);
    await svc.signIn('c1');
    expect(svc.session?.token).toBe('t');
    expect(setHeader).toHaveBeenLastCalledWith('X-Shop-Session', 't');
  });
});
