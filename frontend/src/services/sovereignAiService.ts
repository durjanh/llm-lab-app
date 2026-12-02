import { api, type ApiClient } from './apiClient';

/** Where a model runs and who the provider answers to, decided by the server from fixed facts. */
export interface ModelPlace {
  model: string;
  kind: string;
  provider: string;
  headquarters: string;
  runs_in: string;
  region: string;
  in_eu: boolean;
  local: boolean;
  us_law: boolean;
  note: string;
}

export interface SovereignInfo {
  models: ModelPlace[];
  residency: Record<string, string>;
  samples: string[];
  max_models: number;
}

/** One model's answer, or why it gave none (a residency refusal, a model that is down). */
export interface SovereignResult {
  model: string;
  where: ModelPlace;
  text?: string;
  error?: string;
  /** The reply stopped at the token cap, so the text is only the start of an answer. */
  cut_off?: boolean;
  ms: number;
  input_tokens?: number;
  output_tokens?: number;
  cost_usd?: number;
}

/** Sovereign AI: one task on several models, each answer beside where it was processed. */
export class SovereignAiService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<SovereignInfo> {
    return this.client.get('/api/sovereign-ai/info');
  }

  run(task: string, models: string[]): Promise<{ results: SovereignResult[]; spent_usd: number }> {
    return this.client.post('/api/sovereign-ai/run', { task, models });
  }
}

export const sovereignAiService = new SovereignAiService();
