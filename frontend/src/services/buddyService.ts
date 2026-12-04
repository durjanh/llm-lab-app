import { api, type ApiClient } from './apiClient';

/** One agent in Buddy's team, and its version in the Foundry project (null until it has been saved). */
export interface BuddyAgent {
  name: string;
  role: string;
  description: string;
  tools: string[];
  version: string | null;
}

export interface BuddyInfo {
  configured: boolean;
  ready: boolean;
  model: string | null;
  agents: BuddyAgent[];
  problem: string;
}

/** What streams back while Buddy works on one thing you said. */
export type BuddyEvent =
  | { type: 'run'; run_id: string }
  | { type: 'handoff'; to: string; role: string; task: string }
  | { type: 'step'; who: string; kind: 'web_search' | 'code' | 'tool_error'; detail: string }
  | { type: 'handback'; from: string; role: string; answer: string }
  | { type: 'reply'; text: string; cost_usd: number; total_usd: number }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string };

/** Buddy: a work buddy you talk to, built as a team of Microsoft Foundry agents. */
export class BuddyService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<BuddyInfo> {
    return this.client.get('/api/buddy/info');
  }

  setup(): Promise<BuddyInfo> {
    return this.client.post('/api/buddy/setup', {});
  }

  start(): Promise<{ chat_id: string }> {
    return this.client.post('/api/buddy/chats', {});
  }

  turn(chatId: string, text: string, onEvent: (e: BuddyEvent) => void, signal?: AbortSignal): Promise<void> {
    return this.client.stream(`/api/buddy/chats/${encodeURIComponent(chatId)}/turn`, { text }, onEvent, signal);
  }

  end(chatId: string): Promise<unknown> {
    return this.client.delete(`/api/buddy/chats/${encodeURIComponent(chatId)}`);
  }
}

export const buddyService = new BuddyService();
