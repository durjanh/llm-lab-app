import { api, type ApiClient } from './apiClient';

export type CheckType =
  'exact' | 'contains' | 'not_contains' | 'regex' | 'json_field' | 'number' | 'max_words' | 'judge';

export interface Check {
  type: CheckType;
  value: string;
  path?: string;
  tolerance?: number;
}

export interface EvalCase {
  id: string;
  input: string;
  checks: Check[];
}

export interface Dataset {
  id?: string;
  name: string;
  system?: string;
  builtin?: boolean;
  cases: EvalCase[];
}

export interface DatasetListing {
  id: string;
  name: string;
  cases: number;
  builtin: boolean;
}

export interface Variant {
  label: string;
  model: string;
  system: string;
}

export interface EvalInfo {
  check_types: Record<CheckType, string>;
  models: string[];
  default_model: string;
  limits: { cases: number; variants: number; checks: number; budget_usd: number };
}

export interface CheckResult {
  type: CheckType | 'complete'; // 'complete' fails an answer cut off at the token limit
  pass: boolean | null;
  why: string;
}

/** One case on one variant. pass is null when it could not be graded (the model failed, or the judge gave no verdict). */
export interface CaseResult {
  case_id: string;
  variant: string;
  model: string;
  pass: boolean | null;
  output: string;
  stop: string;
  checks: CheckResult[];
  ms: number;
  cost_usd: number;
  error?: string;
}

export interface VariantSummary {
  label: string;
  model: string;
  cases: number;
  graded: number;
  passed: number;
  errors: number;
  refused: number;
  cut_off: number;
  pass_rate: number | null;
  interval: [number, number] | null;
  cost_usd: number;
  p50_ms: number | null;
  p95_ms: number | null;
}

export interface Diff {
  fixed: string[];
  regressed: string[];
  still_pass: number;
  still_fail: number;
  not_compared: string[];
  p_value: number;
  against?: string;
}

export interface Gate {
  passed: boolean;
  reasons: string[];
}

export interface RunOutcome {
  run_id: string;
  summary: VariantSummary[];
  diffs: Record<string, Diff>;
  pairs: (Diff & { a: string; b: string })[];
  gates: Record<string, Gate>;
  stopped: string | null;
  cost_usd: number;
  threshold: number;
}

export interface RunRecord extends RunOutcome {
  at: string;
  dataset: Dataset;
  variants: Variant[];
  results: CaseResult[];
}

export interface RunListing {
  run_id: string;
  at: string;
  dataset: string;
  dataset_id: string | null;
  variants: VariantSummary[];
  gates: Record<string, Gate>;
  stopped: string | null;
}

export interface RunRequest {
  dataset: Dataset;
  variants: Variant[];
  judge_model: string;
  threshold: number;
  baseline_run_id: string;
  budget_usd: number;
}

/** One line of a run's stream: the plan, a graded case as each finishes, then the summary. */
export type EvalEvent =
  | { type: 'run'; run_id: string }
  | { type: 'start'; planned: number; variants: Variant[]; cap_usd: number; baseline: string | null }
  | { type: 'case'; result: CaseResult; spent_usd: number }
  | ({ type: 'done' } & RunOutcome)
  | { type: 'error'; message: string };

/** The eval harness: datasets, runs graded by fixed checks, and the runs kept for comparison. */
export class EvalHarnessService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<EvalInfo> {
    return this.client.get('/api/eval-harness/info');
  }

  datasets(): Promise<DatasetListing[]> {
    return this.client.get('/api/eval-harness/datasets');
  }

  dataset(id: string): Promise<Dataset> {
    return this.client.get(`/api/eval-harness/datasets/${encodeURIComponent(id)}`);
  }

  saveDataset(dataset: Dataset): Promise<Dataset> {
    return this.client.post('/api/eval-harness/datasets', dataset);
  }

  deleteDataset(id: string): Promise<unknown> {
    return this.client.delete(`/api/eval-harness/datasets/${encodeURIComponent(id)}`);
  }

  runs(): Promise<RunListing[]> {
    return this.client.get('/api/eval-harness/runs');
  }

  runRecord(id: string): Promise<RunRecord> {
    return this.client.get(`/api/eval-harness/runs/${encodeURIComponent(id)}`);
  }

  run(body: RunRequest, onEvent: (e: EvalEvent) => void, signal?: AbortSignal): Promise<void> {
    return this.client.stream('/api/eval-harness/run', body, onEvent, signal);
  }
}

export const evalHarnessService = new EvalHarnessService();
