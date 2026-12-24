import { ApiClient } from './apiClient';
import type { Viz } from './dataagentService';

/* Genie: talk to the shop's data. Questions, widget drafts and benchmark runs are streamed as NDJSON; the rest are
   plain calls that cost nothing. */

export type Row = Record<string, string | number | null>;

export interface Result {
  sql: string;
  columns: string[];
  rows: Row[];
  row_count: number;
  truncated: boolean;
}

export interface Passage {
  source: string;
  content: string;
}

/** A file Genie made in the sandbox: a picture to show, or a document to download. */
export interface MadeFile {
  id: string;
  name: string;
  size_bytes: number;
  url: string;
}

/** One line of the activity log: a model turn, with its tokens and cost, or a tool call, with what went in and out. */
export interface Step {
  kind?: 'model' | 'tool'; // absent in chats saved before the log had both: those are tool calls
  label: string;
  detail: string;
  sql?: string;
  code?: string;
  error?: boolean;
  ms?: number;
  input?: string;
  output?: string;
  model?: string;
  thinking?: string;
  tokens_in?: number;
  cached?: number;
  tokens_out?: number;
  cost_usd?: number;
}

/** What Genie is doing at this moment. */
export interface Working {
  kind: 'model' | 'tool';
  label: string;
  detail: string;
}

export interface Turn {
  question: string;
  answer: string;
  result: Result | null;
  chart: (Viz & { auto?: boolean }) | null;
  trusted: string | null;
  steps: Step[];
  documents?: Passage[];
  files?: MadeFile[];
  notice?: string;
  feedback?: 'up' | 'down';
  ms?: number;
  cost_usd?: number;
  at?: number; // when its data was retrieved, in seconds since 1970
  cached?: { ms: number; cost_usd: number }; // served from the database: what the answer first took
}

export interface ChatInfo {
  id: string;
  title: string;
  updated: number;
  turns: number;
}

export interface Instruction {
  id?: string;
  text: string;
  source?: 'author' | 'feedback';
}

export interface Trusted {
  id?: string;
  name: string;
  question: string;
  sql: string;
}

export interface Benchmark {
  id?: string;
  question: string;
  sql: string;
}

export interface Space {
  title: string;
  description: string;
  tables: string[];
  views: string[];
  instructions: Instruction[];
  samples: string[];
  trusted: Trusted[];
  benchmarks: Benchmark[];
  feedback: { rating: 'up' | 'down'; question: string; note: string; sql: string | null; at: number }[];
  status: { ready: boolean; message: string };
  chats: ChatInfo[];
  key: string;
  spaces: { key: string; title: string }[];
  person: string;
  editable: boolean; // whether this person may change the space, its benchmarks and its briefing
  people: Person[];
}

/** Somebody who uses Genie, and what they may see in this space. */
export interface Person {
  key: string;
  name: string;
  title: string;
  sees: string;
}

/** One version of the briefing in the system prompt: the model's, or a person's edit. */
export interface Briefing {
  id: string;
  text: string;
  by: string;
  model: string | null;
  at: number; // seconds since 1970
}

export interface Prompt {
  text: string; // the whole system prompt, as this person's next question is sent
  versions: Briefing[]; // newest first: the current one and up to two before it
  max_chars: number;
  stale: boolean; // the tables have changed since the current briefing was written
}

/** How much data a space has, as last measured: at most twice a day, and stored. */
export interface Size {
  rows: number;
  data_bytes: number;
  index_bytes: number;
  database_bytes: number; // the whole database, with the lab's other data
  tables: { table: string; rows: number; data_bytes: number; index_bytes: number; count_ms: number }[]; // most rows first
  at: number; // seconds since 1970
  stale: boolean; // the data has changed since
}

export interface TableInfo {
  table: string;
  note: string;
  rows: number;
  columns: { name: string; type: string; note?: string; values?: string[] }[];
}

export interface Widget {
  id?: string;
  title: string;
  sql: string;
  viz: Viz;
  columns?: string[];
  rows?: Row[];
  truncated?: boolean; // there were more rows than these
  error?: string;
  retrieved?: number; // when its rows were read, in seconds since 1970
  stale?: boolean; // the data has changed since
  shared?: boolean;
  by?: string; // who shared it
  removable?: boolean; // by this person
  kept?: boolean; // a shared widget this person also has on their own dashboard
}

export interface Dashboard {
  title: string;
  shared?: boolean;
  resettable?: boolean; // by this person
  widgets: Widget[];
}

export type GenieEvent =
  | { type: 'chat'; chat_id: string }
  | { type: 'text'; text: string }
  | ({ type: 'working' } & Working)
  | ({ type: 'step'; tool?: string } & Step)
  | ({ type: 'result'; trusted: string | null; ms: number } & Result)
  | { type: 'chart'; chart: Viz & { auto?: boolean } }
  | { type: 'documents'; passages: Passage[] }
  | { type: 'files'; files: MadeFile[] }
  | { type: 'turn'; turn: Turn } // the whole answer at once: it was saved within the hour
  | { type: 'notice'; text: string }
  | { type: 'draft'; widget: Widget }
  | { type: 'prompt'; prompt: Prompt }
  | { type: 'running'; id: string; question: string }
  | {
      type: 'benchmark';
      id: string;
      verdict: 'good' | 'bad' | 'error';
      detail?: string;
      expected?: Result;
      got?: Result | null;
      answer?: string;
      steps?: Step[];
    }
  | { type: 'done'; turn?: number; ms?: number; at?: number; cost_usd: number; good?: number; total?: number }
  | { type: 'error'; message: string };

export type SpaceEdit = Partial<
  Pick<Space, 'title' | 'description' | 'tables' | 'samples' | 'instructions' | 'trusted' | 'benchmarks'>
>;

export class GenieService {
  private key = 'shop';
  private who = 'andrew';
  constructor(private readonly client = new ApiClient()) {}

  /** The space every later call works on, shop or northwind, and the person it is for. */
  use(space: string, person = this.who): void {
    this.key = space;
    this.who = person;
  }
  get person(): string {
    return this.who;
  }
  get current(): string {
    return this.key;
  }
  private at(path: string, space = this.key, person = this.who): string {
    return `${path}?space=${encodeURIComponent(space)}&person=${encodeURIComponent(person)}`;
  }

  /** The same for a call on one of the two dashboards. */
  private on(shared: boolean, path = ''): string {
    return `${this.at(`/api/genie/dashboard${path}`)}&shared=${shared}`;
  }

  /** The current space and person, or others before switching to them. */
  space(key?: string, person?: string): Promise<Space> {
    return this.client.get(this.at('/api/genie/space', key, person));
  }
  saveSpace(edit: SpaceEdit): Promise<Space> {
    return this.client.put(this.at('/api/genie/space'), edit);
  }
  resetSpace(): Promise<Space> {
    return this.client.post(this.at('/api/genie/space/reset'), {});
  }
  addInstruction(text: string): Promise<Instruction> {
    return this.client.post(this.at('/api/genie/space/instructions'), { text });
  }
  addTrusted(t: Trusted): Promise<Trusted> {
    return this.client.post(this.at('/api/genie/space/trusted'), t);
  }
  addBenchmark(b: Benchmark): Promise<Benchmark> {
    return this.client.post(this.at('/api/genie/space/benchmarks'), b);
  }
  tables(): Promise<{ tables: TableInfo[] }> {
    return this.client.get(this.at('/api/genie/tables'));
  }
  /** The stored size, or with `measure` one counted now. */
  size(measure = false): Promise<Size> {
    return measure
      ? this.client.post(this.at('/api/genie/size/measure'), {})
      : this.client.get(this.at('/api/genie/size'));
  }
  setup(): Promise<{ views: string[]; documents?: number; documents_error?: string }> {
    return this.client.post(this.at('/api/genie/setup'), {});
  }
  sql(sql: string): Promise<Result & { ms: number }> {
    return this.client.post(this.at('/api/genie/sql'), { sql });
  }
  ask(
    body: { question: string; chat_id?: string; model?: string; fresh?: boolean },
    onEvent: (e: GenieEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream(this.at('/api/genie/ask'), body, onEvent, signal);
  }
  chats(): Promise<{ chats: ChatInfo[] }> {
    return this.client.get(this.at('/api/genie/chats'));
  }
  chat(id: string): Promise<{ id: string; title: string; turns: Turn[] }> {
    return this.client.get(this.at(`/api/genie/chats/${encodeURIComponent(id)}`));
  }
  deleteChat(id: string): Promise<{ chats: ChatInfo[] }> {
    return this.client.delete(this.at(`/api/genie/chats/${encodeURIComponent(id)}`));
  }
  feedback(body: { chat_id: string; turn: number; rating: 'up' | 'down'; note?: string }): Promise<unknown> {
    return this.client.post(this.at('/api/genie/feedback'), body);
  }
  /** The system prompt, whole, with the briefing's versions. */
  prompt(): Promise<Prompt> {
    return this.client.get(this.at('/api/genie/prompt'));
  }
  /** Saves an edited briefing. `base` is the version it was edited from, so nobody else's change is lost. */
  saveBriefing(text: string, base: string): Promise<Prompt> {
    return this.client.put(this.at('/api/genie/prompt/briefing'), { text, base });
  }
  restoreBriefing(id: string): Promise<Prompt> {
    return this.client.post(this.at(`/api/genie/prompt/briefing/${encodeURIComponent(id)}/restore`), {});
  }
  /** The model reads the tables afresh and writes the briefing again. */
  writeBriefing(model: string | undefined, onEvent: (e: GenieEvent) => void, signal?: AbortSignal): Promise<void> {
    return this.client.stream(this.at('/api/genie/prompt/briefing/write'), { model }, onEvent, signal);
  }
  /** The person's own dashboard, or the shared one, with the rows each widget last had. */
  dashboard(shared = false): Promise<Dashboard> {
    return this.client.get(this.on(shared));
  }
  refreshDashboard(shared = false): Promise<Dashboard> {
    return this.client.post(this.on(shared, '/refresh'), {});
  }
  /** Puts a shared widget on the person's own dashboard, or with `shared` one of theirs on the shared one. */
  copyWidget(id: string, shared: boolean): Promise<Widget> {
    return this.client.post(this.on(shared, `/widgets/${encodeURIComponent(id)}/copy`), {});
  }
  refreshWidget(id: string): Promise<Widget> {
    return this.client.post(this.at(`/api/genie/dashboard/widgets/${encodeURIComponent(id)}/refresh`), {});
  }
  /** Saves a widget. `from` is the answer it comes from, whose rows are kept as they were shown. */
  addWidget(w: Widget, from?: { chat_id: string; turn: number }): Promise<Widget> {
    const { title, sql, viz } = w;
    return this.client.post(this.at('/api/genie/dashboard/widgets'), { title, sql, viz, ...from });
  }
  removeWidget(id: string, shared = false): Promise<Dashboard> {
    return this.client.delete(this.on(shared, `/widgets/${encodeURIComponent(id)}`));
  }
  resetDashboard(): Promise<Dashboard> {
    return this.client.post(this.at('/api/genie/dashboard/reset'), {});
  }
  draft(
    request: string,
    model: string | undefined,
    onEvent: (e: GenieEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream(this.at('/api/genie/dashboard/draft'), { request, model }, onEvent, signal);
  }
  runBenchmarks(model: string | undefined, onEvent: (e: GenieEvent) => void, signal?: AbortSignal): Promise<void> {
    return this.client.stream(this.at('/api/genie/benchmarks/run'), { model }, onEvent, signal);
  }
}

export const genieService = new GenieService();
