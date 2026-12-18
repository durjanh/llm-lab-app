import { api, type ApiClient } from './apiClient';

export type BoardId = 'vectorsum' | 'prefixsum' | 'grayscale' | 'histogram';

/** One dispatch in a plan: a kernel, its total thread count (an expression in n) and its threadgroup size. */
export interface Step {
  kernel: string;
  threads: string;
  group: number;
}

export interface Board {
  id: BoardId;
  title: string;
  pattern: string;
  operation: string;
  input: string;
  output: string;
  check: string;
  sizes: number[];
  starter: { source: string; plan: Step[] };
}

export interface SizeTiming {
  n: number;
  us: number;
  reference_us: number;
  speedup: number;
}

export interface LeaderboardEntry {
  score: number;
  source: string;
  plan: Step[];
  by: string;
  at: number;
  sizes: SizeTiming[];
}

export interface KernelsInfo {
  ready: boolean;
  busy: boolean;
  setup: string;
  boards: Board[];
  leaderboard: Partial<Record<BoardId, LeaderboardEntry[]>>;
}

export type KernelEvent =
  | { type: 'run'; run_id: string }
  | { type: 'check-compile'; ok: boolean; message?: string }
  | { type: 'check-rejected'; problems: string[] }
  | { type: 'check-wrong'; n: number; position: number; expected: number; got: number; wrong: number }
  | ({ type: 'check-size' } & SizeTiming)
  | { type: 'check-result'; correct: boolean; score: number | null }
  | { type: 'check-error'; message: string }
  | { type: 'attempt'; attempt: number; of: number }
  | { type: 'candidate'; attempt: number; explanation: string; source: string; plan: Step[]; cost_usd: number }
  | { type: 'verdict'; attempt: number; correct: boolean; score: number | null; feedback: string }
  | { type: 'done'; correct?: boolean; score?: number | null; best?: number | null; cost_usd?: number; model?: string }
  | { type: 'error'; message: string };

/** The kernel lab: Metal kernels for four boards, checked and timed on this machine's GPU. */
export class KernelsService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<KernelsInfo> {
    return this.client.get('/api/kernels/info');
  }

  /** Your kernel, checked and timed. Free: no model is called. */
  check(
    body: { board: BoardId; source: string; plan: Step[] },
    onEvent: (e: KernelEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream('/api/kernels/check', body, onEvent, signal);
  }

  /** The model writes a kernel and improves it from the harness's findings. Costs model calls. */
  agent(
    body: { board: BoardId; rounds: number; model: string },
    onEvent: (e: KernelEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream('/api/kernels/agent', body, onEvent, signal);
  }

  cancel(): Promise<{ cancelled: boolean }> {
    return this.client.post('/api/kernels/cancel', {});
  }
}

export const kernelsService = new KernelsService(api);
