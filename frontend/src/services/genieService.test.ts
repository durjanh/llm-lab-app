import { describe, expect, it, vi } from 'vitest';
import { GenieService } from './genieService';

/** A client that records each call and answers with what it was asked. */
const client = () => {
  const calls: [string, string, unknown][] = [];
  const record = (verb: string) =>
    vi.fn(async (path: string, body?: unknown) => {
      calls.push([verb, path, body]);
      return { path };
    });
  return {
    calls,
    get: record('get'),
    post: record('post'),
    put: record('put'),
    delete: record('delete'),
    stream: vi.fn(async (path: string, body: unknown, onLine: (l: unknown) => void) => {
      calls.push(['stream', path, body]);
      onLine({ type: 'done', cost_usd: 0 });
    }),
  };
};

describe('the Genie service', () => {
  it('calls each route with its body', async () => {
    const c = client();
    const svc = new GenieService(c as never);
    const seen = vi.fn();
    await svc.space();
    await svc.saveSpace({ title: 'T' });
    await svc.resetSpace();
    await svc.addInstruction('Rule');
    await svc.addTrusted({ name: 'n', question: 'q', sql: 'SELECT 1' });
    await svc.addBenchmark({ question: 'q', sql: 'SELECT 1' });
    await svc.tables();
    await svc.setup();
    await svc.sql('SELECT 1');
    await svc.ask({ question: 'Q?', chat_id: 'abc', model: 'm' }, seen);
    await svc.chats();
    await svc.chat('a/b');
    await svc.deleteChat('abc');
    await svc.feedback({ chat_id: 'abc', turn: 0, rating: 'up' });
    await svc.dashboard();
    await svc.addWidget({ id: 'w-1', title: 'W', sql: 'SELECT 1', viz: { kind: 'bar', title: '' }, rows: [] });
    await svc.removeWidget('w-1');
    await svc.resetDashboard();
    await svc.refreshDashboard();
    await svc.refreshWidget('w-1');
    await svc.addWidget({ title: 'W', sql: 'S', viz: { kind: 'bar', title: '' } }, { chat_id: 'abc', turn: 2 });
    await svc.draft('pie of sales', 'm', seen);
    await svc.runBenchmarks('m', seen);
    expect(c.calls).toEqual([
      ['get', '/api/genie/space?space=shop&person=andrew', undefined],
      ['put', '/api/genie/space?space=shop&person=andrew', { title: 'T' }],
      ['post', '/api/genie/space/reset?space=shop&person=andrew', {}],
      ['post', '/api/genie/space/instructions?space=shop&person=andrew', { text: 'Rule' }],
      ['post', '/api/genie/space/trusted?space=shop&person=andrew', { name: 'n', question: 'q', sql: 'SELECT 1' }],
      ['post', '/api/genie/space/benchmarks?space=shop&person=andrew', { question: 'q', sql: 'SELECT 1' }],
      ['get', '/api/genie/tables?space=shop&person=andrew', undefined],
      ['post', '/api/genie/setup?space=shop&person=andrew', {}],
      ['post', '/api/genie/sql?space=shop&person=andrew', { sql: 'SELECT 1' }],
      ['stream', '/api/genie/ask?space=shop&person=andrew', { question: 'Q?', chat_id: 'abc', model: 'm' }],
      ['get', '/api/genie/chats?space=shop&person=andrew', undefined],
      ['get', '/api/genie/chats/a%2Fb?space=shop&person=andrew', undefined],
      ['delete', '/api/genie/chats/abc?space=shop&person=andrew', undefined],
      ['post', '/api/genie/feedback?space=shop&person=andrew', { chat_id: 'abc', turn: 0, rating: 'up' }],
      ['get', '/api/genie/dashboard?space=shop&person=andrew&shared=false', undefined],
      // only what the server keeps: the rows a widget showed are not sent back
      [
        'post',
        '/api/genie/dashboard/widgets?space=shop&person=andrew',
        { title: 'W', sql: 'SELECT 1', viz: { kind: 'bar', title: '' } },
      ],
      ['delete', '/api/genie/dashboard/widgets/w-1?space=shop&person=andrew&shared=false', undefined],
      ['post', '/api/genie/dashboard/reset?space=shop&person=andrew', {}],
      ['post', '/api/genie/dashboard/refresh?space=shop&person=andrew&shared=false', {}],
      ['post', '/api/genie/dashboard/widgets/w-1/refresh?space=shop&person=andrew', {}],
      [
        'post',
        '/api/genie/dashboard/widgets?space=shop&person=andrew',
        { title: 'W', sql: 'S', viz: { kind: 'bar', title: '' }, chat_id: 'abc', turn: 2 },
      ],
      ['stream', '/api/genie/dashboard/draft?space=shop&person=andrew', { request: 'pie of sales', model: 'm' }],
      ['stream', '/api/genie/benchmarks/run?space=shop&person=andrew', { model: 'm' }],
    ]);
    expect(seen).toHaveBeenCalledTimes(3);
  });

  it('sends the chosen space with every call', async () => {
    const c = client();
    const svc = new GenieService(c as never);
    expect(svc.current).toBe('shop');
    svc.use('northwind');
    expect(svc.current).toBe('northwind');
    await svc.dashboard();
    await svc.space('shop'); // another space, before switching to it
    expect(c.calls[1][1]).toBe('/api/genie/space?space=shop&person=andrew');
    expect(c.calls[0][1]).toBe('/api/genie/dashboard?space=northwind&person=andrew&shared=false');
  });

  it('names the person, the dashboard and the briefing version in each call', async () => {
    const c = client();
    const svc = new GenieService(c as never);
    const seen = vi.fn();
    await svc.space('northwind', 'nancy');
    svc.use('shop', 'nancy');
    svc.use('northwind'); // the person stays
    expect(svc.person).toBe('nancy');
    await svc.dashboard(true);
    await svc.copyWidget('w-1', true);
    await svc.size();
    await svc.size(true);
    await svc.prompt();
    await svc.saveBriefing('Orders are…', 'b1');
    await svc.restoreBriefing('b0');
    await svc.writeBriefing('m', seen);
    const at = 'space=northwind&person=nancy';
    expect(c.calls).toEqual([
      ['get', `/api/genie/space?${at}`, undefined],
      ['get', `/api/genie/dashboard?${at}&shared=true`, undefined],
      ['post', `/api/genie/dashboard/widgets/w-1/copy?${at}&shared=true`, {}],
      ['get', `/api/genie/size?${at}`, undefined],
      ['post', `/api/genie/size/measure?${at}`, {}],
      ['get', `/api/genie/prompt?${at}`, undefined],
      ['put', `/api/genie/prompt/briefing?${at}`, { text: 'Orders are…', base: 'b1' }],
      ['post', `/api/genie/prompt/briefing/b0/restore?${at}`, {}],
      ['stream', `/api/genie/prompt/briefing/write?${at}`, { model: 'm' }],
    ]);
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
