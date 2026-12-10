// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dietService, type DietEvent, type DietInfo } from '@/services/dietService';
import { statusService } from '@/services/statusService';
import DietPage from './DietPage';

const INFO: DietInfo = {
  tools: [],
  samples: [],
  model: 'claude-haiku-5-5',
  files: { plan: 'plan.pdf', shopping: 'shopping.pdf', xlsx: 'plan.xlsx' },
};

beforeEach(() => {
  window.HTMLElement.prototype.scrollTo = () => {};
  vi.spyOn(dietService, 'memory').mockResolvedValue({ memory: [] });
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    models: ['claude-haiku-5-5', 'gpt-5.4-mini'],
    default_model: 'claude-haiku-5-5',
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the diet page', () => {
  it('offers each model, naming the ones that run on Azure OpenAI', async () => {
    vi.spyOn(dietService, 'info').mockResolvedValue(INFO);
    render(<DietPage />);
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'claude-haiku-5-5' })).toBeTruthy();
  });

  it('shows the cost of a reply and of the conversation', async () => {
    vi.spyOn(dietService, 'info').mockResolvedValue(INFO);
    vi.spyOn(dietService, 'newChat').mockResolvedValue({
      chat_id: 'c1',
      model: 'claude-haiku-5-5',
      user: 'guest',
      consent: false,
      memory: [],
    });
    vi.spyOn(dietService, 'stream').mockImplementation(async (_id, _msg, onEvent: (e: DietEvent) => void) => {
      onEvent({
        type: 'done',
        reply: 'Hello there',
        steps: [],
        cost_usd: 0.0123,
        profile: null,
        targets: null,
        plan: null,
        totals: null,
        shopping: null,
        aisles: {},
        memory: [],
      });
    });
    render(<DietPage />);
    await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' });
    fireEvent.change(screen.getByLabelText('Your message'), { target: { value: 'hi' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(await screen.findByText('Hello there')).toBeTruthy();
    expect(screen.getByText('$0.0123')).toBeTruthy();
    expect(screen.getByText('Total this conversation: $0.0123')).toBeTruthy();
  });

  it('shows the message when the call fails', async () => {
    vi.spyOn(dietService, 'info').mockRejectedValue(new Error('The lab backend is not running.'));
    render(<DietPage />);
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });
});
