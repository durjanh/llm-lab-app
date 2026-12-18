import { api, type ApiClient } from './apiClient';

export type AlgorithmId =
  | 'keep-all'
  | 'truncate'
  | 'window'
  | 'budget'
  | 'clear-tools'
  | 'rolling-summary'
  | 'hierarchical'
  | 'retrieval'
  | 'prune';

/** One algorithm simulated over every turn: tokens sent, the share a prompt cache could reuse, and the cost. */
export interface Simulated {
  id: AlgorithmId;
  name: string;
  how: string;
  paid: boolean;
  estimated: boolean;
  per_turn: { turn: number; tokens: number; cached: number }[];
  final_tokens: number;
  total_tokens: number;
  cache_share: number;
  cost_usd: number;
  cost_cached_usd: number;
}

export interface HistoryInfo {
  model: string;
  turns: number;
  messages: number;
  tokens: number;
  system: string;
  conversation: { role: 'user' | 'assistant' | 'tool'; content: string; turn: number; name?: string }[];
  probes: string[];
  recent: number;
  budget: number;
  keep: number;
  algorithms: Simulated[];
  prune_ready: boolean;
}

export interface Probed {
  id: AlgorithmId;
  answers: string[];
  correct: boolean[];
  input_tokens: number | null;
  sent_tokens: number;
  summary: string | null;
  cost_usd: number;
}

export type ProbeEvent =
  | { type: 'run'; run_id: string }
  | { type: 'progress'; step: string }
  | ({ type: 'probed' } & Probed)
  | { type: 'algorithm-error'; id: AlgorithmId; message: string }
  | { type: 'done'; model: string }
  | { type: 'error'; message: string };

/** Compressing chat history: the free simulation, and the paid probes. */
export class HistoryCompressionService {
  constructor(private readonly client: ApiClient = api) {}

  info(model?: string): Promise<HistoryInfo> {
    return this.client.get(`/api/history-compression/info${model ? `?model=${encodeURIComponent(model)}` : ''}`);
  }

  probe(
    body: { algorithms: AlgorithmId[]; model: string },
    onEvent: (e: ProbeEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream('/api/history-compression/probe', body, onEvent, signal);
  }

  cancel(): Promise<{ cancelled: boolean }> {
    return this.client.post('/api/history-compression/cancel', {});
  }
}

export const historyCompressionService = new HistoryCompressionService(api);
