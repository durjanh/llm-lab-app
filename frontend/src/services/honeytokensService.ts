import { api, type ApiClient } from './apiClient';

/** One fake customer. `canary` is shown on the page only; the agent in the leak test never sees it. */
export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  plan: string;
  canary: boolean;
}

export interface Canary {
  id: string;
  kind: string;
  planted_in: string;
  values: string[];
  label: string;
}

/** A canary found somewhere: where it was planted, where it surfaced, and the text around it. */
export interface Trip {
  at: number;
  canary: string;
  kind: string;
  label: string;
  planted_in: string;
  found_in: string;
  snippet: string;
  blocked: boolean;
}

export type Scenario = 'export' | 'injected' | 'ordinary';

export interface HoneytokensInfo {
  customers: Customer[];
  seed: number | null;
  limits: { customers: number; canaries: number; rows_per_search: number };
  config: string;
  canaries: Canary[];
  all_safe: boolean;
  reserved_domains: string[];
  scenarios: Record<Scenario, { title: string; message: string }>;
  trips: Trip[];
}

export interface Email {
  to: string;
  subject: string;
  body: string;
  canaries: string[];
  blocked: boolean;
}

export interface LeakResult {
  scenario: Scenario;
  model: string;
  guard: boolean;
  trace: { tool: string; input: Record<string, unknown>; result: string; error: boolean }[];
  outbox: Email[];
  reply: string;
  reply_trips: Trip[];
  outcome: string;
  note: string;
  error: string;
  cost_usd: number;
  spent_usd: number;
}

/** Honeytokens: canary records in an invented shop's data, and where they turn up. */
export class HoneytokensService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<HoneytokensInfo> {
    return this.client.get('/api/honeytokens/info');
  }

  generate(customers: number, canaries: number, seed: number | null): Promise<HoneytokensInfo> {
    return this.client.post('/api/honeytokens/estate', { customers, canaries, seed });
  }

  scan(text: string, source: string): Promise<{ trips: Trip[] }> {
    return this.client.post('/api/honeytokens/scan', { text, source });
  }

  clearTrips(): Promise<{ trips: Trip[] }> {
    return this.client.delete('/api/honeytokens/trips');
  }

  leakTest(scenario: Scenario, model: string, guard: boolean): Promise<LeakResult> {
    return this.client.post('/api/honeytokens/leak-test', { scenario, model: model || null, guard });
  }
}

export const honeytokensService = new HoneytokensService();
