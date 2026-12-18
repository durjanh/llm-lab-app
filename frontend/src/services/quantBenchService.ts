import { api, type ApiClient } from './apiClient';

export type BenchModel = 'smollm2-135m' | 'qwen3.5-0.8b' | 'qwen3.5-4b';
export type Recipe = 'bf16' | 'w4a16' | 'w4a4' | 'vr-sparsequant';
export type Precision = 'float32' | 'bfloat16' | 'float16';
export type Layer = 'q_proj' | 'o_proj' | 'gate_proj' | 'up_proj' | 'down_proj';

export interface BenchInfo {
  ready: boolean;
  busy: boolean;
  setup: string;
  models: { id: BenchModel; label: string; repo: string; on_disk: boolean }[];
  wikitext: boolean;
  recipes: Recipe[];
  layers: Layer[];
  dtypes: Precision[];
}

/** One recipe's WikiText-2 perplexity, and how often each p was chosen across layers (VR-SparseQuant only). */
export interface RecipeResult {
  recipe: Recipe;
  perplexity: number;
  tokens: number;
  seconds: number;
  p_chosen: Record<string, number> | null;
}

/** One projection timed at one call shape. */
export interface ShapePoint {
  dtype: Precision;
  tokens: number;
  us: number;
  tflops: number;
  gbps: number;
}

export type KvPolicy = 'full' | 'window' | 'sinks' | 'h2o' | 'int8' | 'fp4';

/** One KV-cache policy's perplexity, and how much of the cache it kept. */
export interface PolicyResult {
  policy: KvPolicy;
  perplexity: number;
  tokens: number;
  kept_tokens: number;
  kv_mb: number;
  seconds: number;
}

export type BenchEvent =
  | { type: 'run'; run_id: string }
  | { type: 'progress'; step: string }
  | { type: 'setup'; device: string; model: string; layer?: string; out_features?: number; in_features?: number }
  | ({ type: 'recipe' } & RecipeResult)
  | ({ type: 'point' } & ShapePoint)
  | ({ type: 'policy' } & PolicyResult)
  | { type: 'result' }
  | { type: 'done' }
  | { type: 'error'; message: string };

/** 4-bit serving, measured on this machine: number formats against perplexity, call shapes against speed. */
export class QuantBenchService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<BenchInfo> {
    return this.client.get('/api/quant-bench/info');
  }

  perplexity(
    body: { model: BenchModel; recipes: Recipe[]; tokens: number },
    onEvent: (e: BenchEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream('/api/quant-bench/perplexity', body, onEvent, signal);
  }

  shapes(
    body: { model: BenchModel; layer: Layer; dtypes: Precision[] },
    onEvent: (e: BenchEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream('/api/quant-bench/shapes', body, onEvent, signal);
  }

  /** Perplexity with the KV cache whole, cut back by a policy, or rounded. */
  kvcache(
    body: { policies: KvPolicy[]; tokens: number; budget: number },
    onEvent: (e: BenchEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.client.stream('/api/quant-bench/kvcache', body, onEvent, signal);
  }

  cancel(): Promise<{ cancelled: boolean }> {
    return this.client.post('/api/quant-bench/cancel', {});
  }
}

export const quantBenchService = new QuantBenchService(api);
