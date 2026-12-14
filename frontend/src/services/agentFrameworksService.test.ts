import { describe, expect, it, vi } from 'vitest';
import { AgentFrameworksService } from './agentFrameworksService';

/** A client whose stream sends these lines, in order. */
const sending = (lines: unknown[]) => ({
  stream: vi.fn(async (_path: string, _body: unknown, onLine: (l: unknown) => void) => {
    for (const line of lines) onLine(line);
  }),
});

describe('the agent frameworks service', () => {
  it('passes the context and text on as they arrive and resolves with the final line', async () => {
    const done = { type: 'done', truncated: false, usage: {}, total_ms: 5, cost_usd: 0.001 };
    const client = sending([
      { type: 'context', framework: 'LangGraph', files: ['NOTES.md'], skipped: [] },
      { type: 'text', text: 'Hi' },
      done,
    ]);
    const context = vi.fn();
    const text = vi.fn();
    const svc = new AgentFrameworksService(client as never);
    expect(await svc.design({ framework: 'langgraph', request: 'a bot' }, { context, text })).toEqual(done);
    expect(client.stream.mock.calls[0][0]).toBe('/api/agent-frameworks/design');
    expect(context).toHaveBeenCalledWith(expect.objectContaining({ framework: 'LangGraph' }));
    expect(text).toHaveBeenCalledWith('Hi');
  });

  it('throws the server’s message on an error line, and says so when the stream stops early', async () => {
    const failing = new AgentFrameworksService(sending([{ type: 'error', message: 'declined' }]) as never);
    await expect(failing.design({ framework: 'x', request: 'abc' }, {})).rejects.toThrow('declined');
    const cut = new AgentFrameworksService(sending([{ type: 'text', text: 'Hi' }]) as never);
    await expect(cut.design({ framework: 'x', request: 'abc' }, {})).rejects.toThrow(/stopped before it finished/);
  });
});
