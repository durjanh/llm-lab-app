import { api, type ApiClient } from './apiClient';

export type Access = 'read' | 'edit';
export type Every = 'hourly' | 'daily' | 'weekly';

export interface Permission {
  access: Access;
  always: boolean;
  granted_at: string;
}

export interface CoworkSession {
  chat_id: string;
  folder: string;
  access: Access;
  created: string;
  pending: boolean;
  title: string;
}

export interface ScheduledTask {
  id: string;
  folder: string;
  task: string;
  every: Every;
  model: string;
  next_run: string;
  last_run: string | null;
  last_chat: string | null;
  last_result: string | null;
}

export interface CoworkInfo {
  home: string;
  limits: { files: number; megabytes: number };
  every: Every[];
  waiting: number;
  permissions: Record<string, Permission>;
  sessions: CoworkSession[];
  schedules: ScheduledTask[];
}

export interface Browse {
  path: string;
  parent: string | null;
  folders: string[];
  can_choose: boolean;
}

export interface Change {
  path: string;
  change: 'added' | 'edited' | 'deleted';
  size?: number;
  diff?: string;
}

export interface Applied {
  applied: string[];
  conflicts: string[];
  backup: string | null;
}

export interface Backup {
  id: string;
  applied: string[];
  created: string[];
  at: string;
}

/** One line of a task's stream: the assistant's events, then the changes waiting for review. */
export type CoworkEvent =
  | { type: 'cowork_changes'; changes: Change[]; error?: string }
  | { type: 'plan'; plan?: { steps: { text: string; status: string }[] } }
  | { type: 'text'; text?: string; agent?: string }
  | { type: 'tool_call'; name?: string; agent?: string }
  | { type: 'file'; file?: { name?: string } }
  | { type: 'note'; text?: string }
  | { type: 'done'; text?: string; stopped?: string | null; cost_usd?: number }
  | { type: 'error'; message: string }
  | { type: string; [key: string]: unknown };

/** Cowork: an agent on a folder on this machine; its changes are reviewed before they reach the folder. */
export class CoworkService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<CoworkInfo> {
    return this.client.get('/api/cowork/info');
  }

  browse(path?: string): Promise<Browse> {
    return this.client.get('/api/cowork/browse', { params: path ? { path } : {} });
  }

  grant(folder: string, access: Access, always: boolean): Promise<Permission> {
    return this.client.post('/api/cowork/permissions', { folder, access, always });
  }

  revoke(folder: string): Promise<void> {
    return this.client.post('/api/cowork/permissions/revoke', { folder });
  }

  start(folder: string): Promise<CoworkSession> {
    return this.client.post('/api/cowork/sessions', { folder });
  }

  task(
    chatId: string,
    text: string,
    model: string,
    onEvent: (e: CoworkEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream(`/api/cowork/sessions/${chatId}/tasks`, { text, model }, onEvent, signal);
  }

  changes(chatId: string): Promise<Change[]> {
    return this.client.get(`/api/cowork/sessions/${chatId}/changes`);
  }

  apply(chatId: string, paths: string[]): Promise<Applied> {
    return this.client.post(`/api/cowork/sessions/${chatId}/apply`, { paths });
  }

  discard(chatId: string): Promise<void> {
    return this.client.post(`/api/cowork/sessions/${chatId}/discard`, {});
  }

  backups(chatId: string): Promise<Backup[]> {
    return this.client.get(`/api/cowork/sessions/${chatId}/backups`);
  }

  /** Restores the files an apply wrote; one changed since then is kept, and listed in `conflicts`. */
  undo(chatId: string, backupId: string): Promise<{ restored: string[]; conflicts: string[] }> {
    return this.client.post(`/api/cowork/sessions/${chatId}/backups/${backupId}/undo`, {});
  }

  schedule(folder: string, task: string, every: Every, model: string): Promise<ScheduledTask> {
    return this.client.post('/api/cowork/schedules', { folder, task, every, model });
  }

  unschedule(id: string): Promise<void> {
    return this.client.delete(`/api/cowork/schedules/${id}`);
  }
}

export const coworkService = new CoworkService();
