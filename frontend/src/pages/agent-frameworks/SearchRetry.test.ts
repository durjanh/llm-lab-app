import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('./code');
  vi.resetModules();
});

describe('the agent frameworks search index', () => {
  it('tries loading the code again after a failed load, instead of keeping the failure', async () => {
    let fail = true;
    vi.doMock('./code', () => {
      if (fail) throw new Error('the code chunk did not load');
      return { FILES: {} };
    });
    const { search } = await import('./catalog');
    await expect(search('handoff')).rejects.toThrow();
    fail = false;
    await expect(search('langgraph hello')).resolves.toHaveLength(1);
  });
});
