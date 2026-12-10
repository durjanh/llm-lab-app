// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardrailsService, type GuardrailsInfo } from '@/services/guardrailsService';
import GuardrailsPage from './GuardrailsPage';

const INFO: GuardrailsInfo = {
  configured: true,
  model: 'gpt-test',
  categories: ['Hate'],
  default_threshold: 4,
  blocklist: { name: 'lab-list', terms: ['banned'] },
  policy: 'p',
  messages: [
    { label: 'Calm', text: 'hello' },
    { label: 'Rude', text: 'a rude message' },
  ],
  attacks: [
    { label: 'a', prompt: 'p0', documents: [] },
    { label: 'b', prompt: 'p1', documents: [] },
    { label: 'c', prompt: 'p2', documents: ['doc'] },
  ],
  grounded: [
    { label: 'g0', query: 'q0', answer: 'a0' },
    { label: 'g1', query: 'q1', answer: 'a1' },
  ],
  pii_text: 'pii',
  protected: [{ label: 'x', text: 'protected' }],
  images: [{ id: 'bill', label: 'Bill' }],
  test_set: 3,
  system_message: 's',
};

beforeEach(() => {
  vi.spyOn(guardrailsService, 'info').mockResolvedValue(INFO);
  vi.spyOn(guardrailsService, 'deployment').mockRejectedValue(new Error('no deployment'));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the guardrails page', () => {
  it('shows the cost of a harm score and the spend so far in dollars', async () => {
    vi.spyOn(guardrailsService, 'moderate').mockResolvedValue({
      categories: { Hate: 2 },
      blocklist: [],
      ms: 12,
      cost_usd: 0.0005,
      spent_usd: 0.0005,
    } as Awaited<ReturnType<typeof guardrailsService.moderate>>);
    render(<GuardrailsPage />);
    await screen.findByText('gpt-test');
    fireEvent.click(screen.getByRole('button', { name: 'Score it' }));
    expect(await screen.findByText(/12 ms · \$0\.0005/)).toBeTruthy();
    expect(screen.getByText('Spent this session')).toBeTruthy();
  });

  it('shows the server message when the details cannot load', async () => {
    vi.spyOn(guardrailsService, 'info').mockRejectedValue(new Error('Guardrails unavailable'));
    render(<GuardrailsPage />);
    expect(await screen.findByText('Guardrails unavailable')).toBeTruthy();
  });
});
