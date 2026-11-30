import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpLabService } from './mcpLabService';

afterEach(() => vi.unstubAllGlobals());

describe('the MCP lab service', () => {
  it('asks the harness, passing the model and the write flag', async () => {
    const client = { post: vi.fn(async () => ({ steps: [], cost: 0, tools: [] })) };
    const svc = new McpLabService(client as never);
    await svc.ask('hi', true, 'claude-haiku-5-5');
    expect(client.post).toHaveBeenCalledWith('/api/mcp-lab/ask', {
      task: 'hi',
      allow_writes: true,
      model: 'claude-haiku-5-5',
    });
  });

  it('sends a raw JSON-RPC request with the protocol headers and a bearer token', async () => {
    const resHeaders = new Map([['content-type', 'application/json']]);
    const fetchMock = vi.fn(async () => ({
      status: 200,
      text: async () => '{"result":{"ok":true}}',
      headers: { get: (h: string) => resHeaders.get(h) ?? null },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const svc = new McpLabService({} as never);
    const ex = await svc.rpc('http://localhost/mcp', 'demo-read', 'tools/list', { a: 1 });
    expect(ex.status).toBe(200);
    expect(ex.body).toEqual({ result: { ok: true } });
    expect(ex.request.headers.Authorization).toBe('Bearer demo-read');
    expect(ex.headers['content-type']).toBe('application/json');
    const opts = (fetchMock.mock.calls[0] as unknown[])[1] as { body: string };
    expect(JSON.parse(opts.body)).toMatchObject({ jsonrpc: '2.0', method: 'tools/list', params: { a: 1 } });
  });

  it('shows a non-JSON body as text, with no token and the auth-challenge header', async () => {
    const resHeaders = new Map([['www-authenticate', 'Bearer error="invalid_token"']]);
    vi.stubGlobal('fetch', async () => ({
      status: 401,
      text: async () => 'Unauthorized',
      headers: { get: (h: string) => resHeaders.get(h) ?? null },
    }));
    const ex = await new McpLabService({} as never).rpc('http://localhost/mcp', '', 'tools/list', {});
    expect(ex.status).toBe(401);
    expect(ex.body).toBe('Unauthorized');
    expect(ex.request.headers.Authorization).toBeUndefined();
    expect(ex.headers['www-authenticate']).toContain('invalid_token');
  });
});
