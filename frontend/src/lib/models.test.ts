import { describe, expect, it } from 'vitest';
import { modelOption } from './models';

describe('a model in a picker', () => {
  it('is marked where it is not Claude', () => {
    expect(modelOption('claude-haiku-5-5')).toBe('claude-haiku-5-5');
    expect(modelOption('gpt-5.4-mini')).toBe('gpt-5.4-mini (Azure OpenAI)');
    expect(modelOption('ai/qwen3.5')).toBe('ai/qwen3.5 (local, free)');
  });
});
