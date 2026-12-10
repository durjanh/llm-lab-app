// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { voiceAgentService } from '@/services/voiceAgentService';
import { useVoiceAgent } from './useVoiceAgent';

const audio = vi.hoisted(() => ({
  players: [] as { onStarted?: (reply: string) => void }[],
  listenerStart: vi.fn(),
}));

vi.mock('./audio', () => ({
  base64ToBuffer: () => new ArrayBuffer(0),
  Player: class {
    busy = false;
    onStarted?: (reply: string) => void;
    onFinished?: (reply: string) => void;
    constructor() {
      audio.players.push(this);
    }
    unlock() {}
    stop() {
      return { reply: null, playedMs: 0 };
    }
    close() {}
    markComplete() {}
  },
  Listener: class {
    open = true;
    start() {
      return audio.listenerStart();
    }
    stop() {}
    flushSilence() {}
    endSpeech() {}
  },
}));

const SETTINGS = { model: 'claude-haiku-5-5' } as never;
const CREATED = { id: 'c1', settings: SETTINGS };

beforeEach(() => {
  audio.players.length = 0;
  audio.listenerStart.mockResolvedValue(undefined);
  vi.spyOn(voiceAgentService, 'create').mockResolvedValue(CREATED);
  vi.spyOn(voiceAgentService, 'events').mockResolvedValue(undefined as never);
  vi.spyOn(voiceAgentService, 'close').mockResolvedValue(undefined as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useVoiceAgent', () => {
  it('shows the server message when sending a typed line fails', async () => {
    vi.spyOn(voiceAgentService, 'text').mockRejectedValue(new Error('the line was refused'));
    const { result } = renderHook(() => useVoiceAgent(null));
    await act(() => result.current.typed('hello'));
    expect(result.current.error).toBe('the line was refused');
  });

  it('shows the server message when the event stream fails', async () => {
    vi.spyOn(voiceAgentService, 'events').mockRejectedValue(new Error('the stream broke'));
    vi.spyOn(voiceAgentService, 'text').mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useVoiceAgent(null));
    await act(() => result.current.typed('hello'));
    await waitFor(() => expect(result.current.error).toBe('the stream broke'));
  });

  it('stays quiet when the event stream is cancelled on purpose', async () => {
    const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
    vi.spyOn(voiceAgentService, 'events').mockRejectedValue(aborted);
    vi.spyOn(voiceAgentService, 'text').mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useVoiceAgent(null));
    await act(() => result.current.typed('hello'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.error).toBe('');
  });

  it('shows the server message when listening cannot start, and goes back to off', async () => {
    audio.listenerStart.mockRejectedValue(new Error('no microphone'));
    const { result } = renderHook(() => useVoiceAgent(null));
    await act(() => result.current.start());
    expect(result.current.error).toBe('no microphone');
    expect(result.current.phase).toBe('off');
  });

  it('shows the server message when a playback report is refused', async () => {
    vi.spyOn(voiceAgentService, 'input').mockRejectedValue(new Error('the report was refused'));
    const { result } = renderHook(() => useVoiceAgent(null));
    await act(() => result.current.start());
    await act(async () => {
      audio.players[0].onStarted?.('r1');
    });
    await waitFor(() => expect(result.current.error).toBe('the report was refused'));
  });

  it('shows the server message when a settings change is refused', async () => {
    vi.spyOn(voiceAgentService, 'text').mockResolvedValue(undefined as never);
    vi.spyOn(voiceAgentService, 'settings').mockRejectedValue(new Error('those settings are not allowed'));
    const { result } = renderHook(() => useVoiceAgent(null));
    await act(() => result.current.typed('hello'));
    await act(() => result.current.changeSettings({}));
    expect(result.current.error).toBe('those settings are not allowed');
  });
});
