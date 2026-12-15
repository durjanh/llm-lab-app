import { getConfig } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

describe('the test setup', () => {
  it('gives Testing Library five seconds to wait, so a slow run under coverage does not fail tests that pass', () => {
    expect(getConfig().asyncUtilTimeout).toBe(5000);
  });
});
