import { api, type ApiClient } from './apiClient';

export interface DeskCall {
  id: string;
  caller: string | null;
  verified: boolean;
  checks: number;
  actions: { tool: string; ok: boolean; said: string; at: number }[];
  tickets: string[];
  joined: string[];
  transferred: { reason: string; summary: string } | null;
  outcome: string;
  live: boolean;
  seconds: number;
}

export interface DeskTicket {
  number: string;
  priority: string;
  summary: string;
  category: string;
  caller: string;
  status: string;
}

export interface Incident {
  service: string;
  status: string;
  since: string;
  priority: string;
  note: string;
  ticket: string;
  affected?: string[];
}

export interface Caller {
  id: string;
  name: string;
  office: string;
  team: string;
  locked: boolean;
  password_days: number;
  mfa: string;
}

export interface Desk {
  calls: DeskCall[];
  tickets: DeskTicket[];
  incidents: Incident[];
  callers: Caller[];
  metrics: {
    calls: number;
    live: number;
    first_contact: number | null;
    transferred: number;
    tickets: number;
    duplicates_avoided: number;
    handle_seconds: number | null;
  };
}

/** The IT helpdesk's call centre: calls, tickets, incidents and figures. */
export class HelpdeskService {
  constructor(private readonly client: ApiClient = api) {}

  desk(): Promise<Desk> {
    return this.client.get('/api/helpdesk/desk');
  }
}

export const helpdeskService = new HelpdeskService(api);
