// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Router } from '@/testing/router';
import LlmopsPage from './LlmopsPage';

afterEach(cleanup);

describe('the LLMOps page', () => {
  it('renders the autoscaling and A/B test figures with no stray values', () => {
    const { container } = render(
      <Router>
        <LlmopsPage />
      </Router>,
    );
    const values = [...container.querySelectorAll('.stat .v')].map((v) => v.textContent ?? '');
    expect(values.length).toBeGreaterThan(0);
    expect(values.join(' ')).not.toMatch(/NaN|undefined/);
    expect(container.textContent).toContain('users in each arm');
    expect(container.textContent).toContain('requests timed out in the queue');
  });
});
