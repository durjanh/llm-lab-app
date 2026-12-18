// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { helpdeskService, type Desk } from '@/services/helpdeskService';
import { voiceAgentService, type VoiceEvent, type VoiceInfo } from '@/services/voiceAgentService';
import ItHelpdeskPage from './ItHelpdeskPage';

vi.mock('../voice-agent/audio', () => ({
  base64ToBuffer: () => new ArrayBuffer(0),
  Player: class {
    busy = false;
    unlock() {}
    stop() {
      return { reply: null, playedMs: 0 };
    }
    close() {}
    markComplete() {}
    enqueue() {}
  },
  Listener: class {
    open = true;
    start() {
      return Promise.resolve();
    }
    stop() {}
  },
}));

const DEFAULTS = { model: 'ai/qwen3.5:9b', role: 'handbook', tts: 'azure' };
const INFO = {
  defaults: DEFAULTS,
  claude_model: 'claude-haiku-5-5',
  tts: { azure: { available: true, reason: '' }, local: { installed: false, running: false, reason: '' } },
} as unknown as VoiceInfo;

const DESK: Desk = {
  calls: [
    {
      id: 'c1',
      caller: 'Priya Shah',
      verified: true,
      checks: 1,
      actions: [{ tool: 'verify_caller', ok: true, said: 'verified Priya Shah', at: 3 }],
      tickets: [],
      joined: ['INC-0098'],
      transferred: { reason: 'MFA reset', summary: 'New phone; verified.' },
      outcome: 'transferred',
      live: true,
      seconds: 75,
    },
    {
      id: 'c2',
      caller: null,
      verified: false,
      checks: 0,
      actions: [],
      tickets: [],
      joined: [],
      transferred: null,
      outcome: 'no action',
      live: false,
      seconds: 9,
    },
  ],
  tickets: [
    {
      number: 'INC-1001',
      priority: 'P4',
      summary: 'Teams crashes',
      category: 'software',
      caller: 'Priya Shah',
      status: 'open',
    },
  ],
  incidents: [
    {
      service: 'vpn',
      status: 'degraded',
      since: '08:40',
      priority: 'P1',
      note: 'Use the web portal.',
      ticket: 'INC-0098',
      affected: ['Priya Shah'],
    },
  ],
  callers: [
    { id: 'E1042', name: 'Priya Shah', office: 'Leeds', team: 'Finance', locked: true, password_days: 87, mfa: 'app' },
  ],
  metrics: {
    calls: 2,
    live: 1,
    first_contact: 0.5,
    transferred: 1,
    tickets: 1,
    duplicates_avoided: 3,
    handle_seconds: 42,
  },
};

let push: ((e: VoiceEvent) => void) | null = null;

beforeEach(() => {
  push = null;
  vi.spyOn(voiceAgentService, 'info').mockResolvedValue(INFO);
  vi.spyOn(voiceAgentService, 'create').mockImplementation(async (s) => ({ id: 'c1', settings: s as never }));
  vi.spyOn(voiceAgentService, 'events').mockImplementation(async (_id, onEvent) => {
    push = onEvent;
    await new Promise(() => undefined);
  });
  vi.spyOn(voiceAgentService, 'close').mockResolvedValue(undefined as never);
  vi.spyOn(voiceAgentService, 'text').mockResolvedValue(undefined as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the IT helpdesk', () => {
  it('makes every call a helpdesk call on Claude, and shows what the agent did', async () => {
    vi.spyOn(helpdeskService, 'desk').mockResolvedValue(DESK);
    render(<ItHelpdeskPage />);
    const input = await screen.findByLabelText('Say to the helpdesk');
    await waitFor(() => expect((input as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(input, { target: { value: "I'm locked out" } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(voiceAgentService.text).toHaveBeenCalledWith('c1', "I'm locked out"));
    expect(voiceAgentService.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'it-helpdesk', model: 'claude-haiku-5-5' }),
    );
    act(() => {
      push!({
        t: 0,
        type: 'tool',
        reply_id: 'r1',
        turn: 1,
        name: 'verify_caller',
        input: {},
        result: { verified: true, said: 'verified Priya Shah' },
      } as VoiceEvent);
      push!({
        t: 0,
        type: 'tool',
        reply_id: 'r1',
        turn: 1,
        name: 'reset_password',
        input: {},
        result: { error: 'Verify the caller first.', said: '' },
      } as VoiceEvent);
      push!({
        t: 0,
        type: 'tool',
        reply_id: 'r1',
        turn: 1,
        name: 'mystery',
        input: {},
        result: {},
      } as VoiceEvent);
    });
    act(() => {
      push!({ t: 0, type: 'transcript', partial: false, text: "I'm locked out" } as VoiceEvent);
      push!({ t: 0, type: 'reply_done', reply_id: 'r1', turn: 1, text: "You're unlocked." } as unknown as VoiceEvent);
    });
    expect(screen.getByText("You're unlocked.")).toBeTruthy();
    expect(screen.getByText('Sam:')).toBeTruthy();
    expect(screen.getByText('Verified the caller')).toBeTruthy();
    expect(screen.getByText('(Verify the caller first.)')).toBeTruthy();
    expect(screen.getByText('mystery')).toBeTruthy();
    expect(screen.getByText('settled first time')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('42s')).toBeTruthy();
    expect(screen.getByText(/Callers added: Priya Shah/)).toBeTruthy();
    expect(screen.getByText('New phone; verified.')).toBeTruthy();
    expect(screen.getByText('1m 15s')).toBeTruthy();
    expect(screen.getByText('Teams crashes')).toBeTruthy();
    expect(screen.getByText('E1042')).toBeTruthy();
  });

  it('starts and ends a spoken call', async () => {
    vi.spyOn(helpdeskService, 'desk').mockResolvedValue({
      ...DESK,
      calls: [],
      tickets: [],
      metrics: { ...DESK.metrics, first_contact: null, handle_seconds: null },
    });
    render(<ItHelpdeskPage />);
    const call = await screen.findByRole('button', { name: 'Call the helpdesk' });
    await waitFor(() => expect((call as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText('No calls yet.')).toBeTruthy();
    expect(screen.getByText('No tickets yet.')).toBeTruthy();
    await act(async () => fireEvent.click(call));
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'End call' })));
    expect(await screen.findByRole('button', { name: 'Call the helpdesk' })).toBeTruthy();
  });

  it('says when listening is unavailable, and why the desk could not load', async () => {
    vi.spyOn(voiceAgentService, 'info').mockResolvedValue({
      ...INFO,
      tts: { ...INFO.tts, azure: { available: false, reason: 'No AZURE_LANGUAGE_ENDPOINT.' } },
    } as VoiceInfo);
    vi.spyOn(helpdeskService, 'desk').mockRejectedValue(new Error('the backend is not running'));
    render(<ItHelpdeskPage />);
    expect(await screen.findByText(/Listening needs Azure Speech \(No AZURE_LANGUAGE_ENDPOINT.\)/)).toBeTruthy();
    expect(await screen.findByText('the backend is not running')).toBeTruthy();
  });

  it('says why the voice agent could not load', async () => {
    vi.spyOn(voiceAgentService, 'info').mockRejectedValue(new Error('voice agent down'));
    vi.spyOn(helpdeskService, 'desk').mockResolvedValue(DESK);
    render(<ItHelpdeskPage />);
    expect(await screen.findByText('voice agent down')).toBeTruthy();
  });

  it('drops the error once the desk answers again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.spyOn(helpdeskService, 'desk').mockRejectedValueOnce(new Error('the backend is restarting'));
      vi.mocked(helpdeskService.desk).mockResolvedValue(DESK);
      render(<ItHelpdeskPage />);
      expect(await screen.findByText('the backend is restarting')).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(screen.queryByText('the backend is restarting')).toBeNull(); // found in review: it stayed for good
    } finally {
      vi.useRealTimers();
    }
  });

  it('refreshes the call centre every few seconds, but not from a hidden tab', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const desk = vi.spyOn(helpdeskService, 'desk').mockResolvedValue(DESK);
      render(<ItHelpdeskPage />);
      await vi.advanceTimersByTimeAsync(3000);
      expect(desk).toHaveBeenCalledTimes(2);
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      await vi.advanceTimersByTimeAsync(9000);
      expect(desk).toHaveBeenCalledTimes(2); // found in simplify: a background tab polled every 3 s
      hidden.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
