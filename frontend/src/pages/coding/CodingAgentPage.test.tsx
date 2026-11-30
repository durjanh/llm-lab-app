// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { codingService, type CodingInfo } from '@/services/codingService';
import { memoryStoresService } from '@/services/memoryStoresService';
import CodingAgentPage from './CodingAgentPage';

const INFO: CodingInfo = {
  models: ['claude-haiku-5-5'],
  default_model: 'claude-haiku-5-5',
  gpt_models: [],
  tasks: { fix: 'Fix the failing tests.' },
  workspaces: { practice: ['fix'], files: [] },
  sample: 'ledger.xlsx',
  modes: ['default', 'accept_edits', 'plan', 'bypass', 'auto'],
  sdk: false,
  screenshot: false,
  sandbox: 'seatbelt',
  rules: { deny: [], allow: [], auto_deny: [] },
};

const STATE = {
  session_id: 's1',
  workspace: 'files' as const,
  mode: 'auto' as const,
  files: [],
  deleted: [],
  diff: '',
  todos: [],
  checkpoints: [],
  turns: 0,
  cost: 0,
};

beforeEach(() => {
  vi.spyOn(codingService, 'info').mockResolvedValue(INFO);
  vi.spyOn(memoryStoresService, 'list').mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function page() {
  return render(
    <MemoryRouter>
      <CodingAgentPage />
    </MemoryRouter>,
  );
}

describe('the coding agent system prompt', () => {
  it('sends standing instructions with the first request of a new session', async () => {
    const run = vi.spyOn(codingService, 'run').mockResolvedValue();
    page();
    const box = (await screen.findByLabelText('System prompt')) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'You are Scout.' } });
    const request = screen.getByLabelText('Request');
    fireEvent.change(request, { target: { value: 'Say hello.' } });
    await act(async () => fireEvent.keyDown(request, { key: 'Enter' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toMatchObject({ prompt: 'Say hello.', system: 'You are Scout.' });
  });

  it('carries the system prompt into a Your files session made before the first request', async () => {
    const create = vi.spyOn(codingService, 'create').mockResolvedValue(STATE);
    vi.spyOn(codingService, 'addSample').mockResolvedValue(STATE);
    page();
    const box = (await screen.findByLabelText('System prompt')) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'You are Scout.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Your files' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use the sample workbook' })));
    expect(create).toHaveBeenCalledWith('files', [], 'You are Scout.');
  });

  it('leaves the system prompt out when the box is empty', async () => {
    const run = vi.spyOn(codingService, 'run').mockResolvedValue();
    page();
    const request = await screen.findByLabelText('Request');
    fireEvent.change(request, { target: { value: 'Go.' } });
    await act(async () => fireEvent.keyDown(request, { key: 'Enter' }));
    expect(run.mock.calls[0][0].system).toBeUndefined();
  });
});
