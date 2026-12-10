// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assistantService as svc,
  type AssistantEvent,
  type AssistantInfo,
  type Chat,
  type ChatSummary,
} from '@/services/assistantService';
import AssistantPage from './AssistantPage';

const INFO: AssistantInfo = {
  models: [
    { id: 'claude-haiku-5-5', name: 'Haiku', provider: 'anthropic', context_window: 200000, efforts: ['medium'] },
  ],
  default_model: 'claude-haiku-5-5',
  efforts_all: ['medium'],
  run_budget_usd: 1,
  max_parallel_agents: 3,
  run_time_limit_s: 600,
  compact_at_tokens: 100000,
  sandbox: { available: true, kind: 'docker', message: '' },
  upload: { max_files: 4, max_file_bytes: 1000000, extensions: ['.txt'] },
};

const SUMMARY: ChatSummary = {
  id: 'c1',
  title: 'Sales figures',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  model: 'claude-haiku-5-5',
  status: 'idle',
  cost_usd: 0.01,
};

const CHAT: Chat = {
  ...SUMMARY,
  settings: { model: 'claude-haiku-5-5', effort: 'medium', run_budget_usd: 1, approve_plans: false },
  uploads: [],
  turns: [
    {
      id: 't1',
      created_at: SUMMARY.created_at,
      user: { text: 'Hello there', attachments: [] },
      assistant: {
        text: 'Hi',
        model: 'claude-haiku-5-5',
        models_used: ['claude-haiku-5-5'],
        plan: null,
        files: [],
        cost_usd: 0.01,
        stopped: 'finished',
      },
      log_count: 3,
    },
  ],
};

function open(entry = '/assistant') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AssistantPage />
    </MemoryRouter>,
  );
}

const alert = (text: string) => screen.findByText(text);

beforeEach(() => {
  window.HTMLElement.prototype.scrollTo = () => {};
  vi.spyOn(svc, 'info').mockResolvedValue(INFO);
  vi.spyOn(svc, 'chats').mockResolvedValue([SUMMARY]);
  vi.spyOn(svc, 'chat').mockResolvedValue(CHAT);
  vi.spyOn(svc, 'recentFiles').mockResolvedValue([]);
  vi.spyOn(svc, 'mcpServers').mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the assistant page when its first calls fail', () => {
  it('shows the server message when the lab info cannot be loaded', async () => {
    vi.spyOn(svc, 'info').mockRejectedValue(new Error('Info is down'));
    open();
    expect(await alert('Info is down')).toBeTruthy();
  });

  it('shows the server message when the chat list cannot be loaded', async () => {
    vi.spyOn(svc, 'chats').mockRejectedValue(new Error('Chats are down'));
    open();
    expect(await alert('Chats are down')).toBeTruthy();
  });

  it('says why recent files and MCP servers are missing', async () => {
    vi.spyOn(svc, 'recentFiles').mockRejectedValue(new Error('Files are down'));
    vi.spyOn(svc, 'mcpServers').mockRejectedValue(new Error('Wiki is down'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Files' }));
    expect(await alert('Files are down')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Attach files and settings' }));
    expect(await alert('MCP servers could not be loaded: Wiki is down')).toBeTruthy();
  });

  it('shows the server message when an open chat cannot be loaded', async () => {
    vi.spyOn(svc, 'chat').mockRejectedValue(new Error('Chat is down'));
    open('/assistant?chat=c1');
    expect(await alert('Chat is down')).toBeTruthy();
  });
});

describe('the assistant page with a chat open', () => {
  it('shows the message when compacting fails', async () => {
    vi.spyOn(svc, 'compact').mockRejectedValue(new Error('Compact is down'));
    open('/assistant?chat=c1');
    fireEvent.click(await screen.findByRole('button', { name: 'Compact' }));
    const dialog = await screen.findByRole('alertdialog');
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Compact' })));
    expect(await alert('Compact is down')).toBeTruthy();
  });

  it('shows the message when a rename fails', async () => {
    vi.spyOn(svc, 'rename').mockRejectedValue(new Error('Rename is down'));
    open('/assistant?chat=c1');
    fireEvent.click(await screen.findByRole('button', { name: 'More for Sales figures' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const box = screen.getByRole('textbox', { name: 'Chat title' });
    fireEvent.change(box, { target: { value: 'New name' } });
    await act(async () => fireEvent.keyDown(box, { key: 'Enter' }));
    expect(await alert('Rename is down')).toBeTruthy();
  });

  it('shows the message when a delete fails', async () => {
    vi.spyOn(svc, 'remove').mockRejectedValue(new Error('Delete is down'));
    open('/assistant?chat=c1');
    fireEvent.click(await screen.findByRole('button', { name: 'More for Sales figures' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Delete for good' })));
    expect(await alert('Delete is down')).toBeTruthy();
  });

  it('shows the message when a turn log cannot be loaded', async () => {
    vi.spyOn(svc, 'log').mockRejectedValue(new Error('Log is down'));
    open('/assistant?chat=c1');
    fireEvent.click(await screen.findByRole('button', { name: /Activity/ }));
    expect(await alert('Log is down')).toBeTruthy();
  });

  it('shows the error of a send that fails', async () => {
    vi.spyOn(svc, 'send').mockRejectedValue(new Error('Send is down'));
    open('/assistant?chat=c1');
    const box = await screen.findByPlaceholderText('Reply, or ask for something new…');
    fireEvent.change(box, { target: { value: 'More please' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect((await screen.findAllByText(/Send is down/)).length).toBeGreaterThan(0);
  });

  it('shows the message when answering a plan or a tool request fails', async () => {
    vi.spyOn(svc, 'approve').mockRejectedValue(new Error('Approval is down'));
    vi.spyOn(svc, 'send').mockImplementation(async (_id, _req, onEvent: (e: AssistantEvent) => void) => {
      onEvent({ type: 'run', run_id: 'r1', ts: 1 });
      onEvent({
        type: 'plan_approval',
        approval_id: 'a1',
        plan: { steps: [{ text: 'Count the rows', status: 'todo' }], revision: 1 },
        ts: 2,
      });
      onEvent({
        type: 'tool_approval',
        approval_id: 'a2',
        agent: 'main',
        server: 'wiki',
        tool: 'search',
        input: {},
        ts: 3,
      });
      await new Promise(() => {}); // the turn stays open, waiting for the person
    });
    open('/assistant?chat=c1');
    const box = await screen.findByPlaceholderText('Reply, or ask for something new…');
    fireEvent.change(box, { target: { value: 'Go' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Allow' })));
    expect(await alert('Approval is down')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Approve' })));
    expect(svc.approve).toHaveBeenCalledTimes(2);
  });
});

describe('the assistant page when a chat cannot be started', () => {
  const file = () => new File(['hello'], 'notes.txt', { type: 'text/plain' });
  const attach = async () => {
    const input = (await screen.findByRole('button', { name: 'Attach files and settings' }))
      .closest('form')!
      .querySelector('input[type=file]')!;
    await act(async () => fireEvent.change(input, { target: { files: [file()] } }));
  };

  it('shows the message when a first upload cannot make the chat', async () => {
    vi.spyOn(svc, 'create').mockRejectedValue(new Error('Create is down'));
    open();
    await attach();
    expect(await alert('Create is down')).toBeTruthy();
  });

  it('shows the message when a first message cannot make the chat', async () => {
    vi.spyOn(svc, 'create').mockRejectedValue(new Error('Create is down'));
    open();
    const box = await screen.findByPlaceholderText('Describe a task, ask a question, or drop in files…');
    fireEvent.change(box, { target: { value: 'Hello' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(await alert('Create is down')).toBeTruthy();
  });

  it('shows the message when an upload fails', async () => {
    vi.spyOn(svc, 'create').mockResolvedValue({ ...SUMMARY, id: 'c9' });
    vi.spyOn(svc, 'upload').mockRejectedValue(new Error('Upload is down'));
    open();
    await attach();
    expect(await alert('Upload is down')).toBeTruthy();
  });
});
