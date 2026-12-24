import { api, type ApiClient } from './apiClient';

export interface VectorSource {
  collection: string;
  source: string;
  chunks: number;
  characters?: number;
  added?: string;
  access?: string;
  tags?: string[];
  region?: string | null;
  published?: string | null;
  metadata?: Record<string, string>;
}

/** What a search keeps, as the API takes it: any of these tags, one region, a date range and metadata to contain. */
export interface VectorFilters {
  tags: string[];
  region: string | null;
  since: string | null;
  until: string | null;
  metadata: Record<string, string>;
}

export interface VectorDbStatus {
  embedder: { configured: boolean; running?: boolean; has_model?: boolean; model?: string };
  database: {
    where: string;
    running: boolean;
    server?: string;
    pgvector?: string | null;
    has_pgvector?: boolean;
    tables?: { name: string; rows: number; bytes: number; indexes?: { name: string; bytes: number }[] }[];
    settings?: Record<string, { value: string; bytes: number }>;
    error?: string;
  };
  chunk_chars: number;
  readers?: Record<string, string[]>;
  access?: string[];
  regions?: string[];
  samples: Record<string, { title: string; collection: string; documents: number }>;
  dims?: number;
  create_sql?: string;
  sources?: VectorSource[];
}

export interface VectorAdded {
  source: string;
  collection: string;
  chunks: number;
  dims: number;
  embed_ms: number;
  store_ms: number;
  preview: { chunk: number; content: string; head: number[] }[];
}

export interface VectorRow {
  id: number;
  source: string;
  chunk: number;
  content: string;
  similarity?: number;
  rank?: number;
  score?: number;
  semantic_place?: number | null;
  access?: string;
  tags?: string[];
  region?: string | null;
  published?: string | null;
  metadata?: Record<string, string>;
  keyword_place?: number | null;
}

export interface VectorList {
  sql: string;
  ms: number;
  rows: VectorRow[];
}

export interface VectorSearchResult {
  semantic: VectorList;
  keyword: VectorList;
  hybrid: VectorList;
  plan: string;
  /** With the HNSW index ranking the rows, as on a large table. */
  plan_ranked?: string;
  /** With the filters' indexes narrowing the rows first; only when a filter is set. */
  plan_filtered?: string;
  /** Sorted by Euclidean distance (<->), which the cosine index cannot serve. */
  plan_euclidean?: string;
  embed_ms: number;
  dims: number;
  model: string;
  query_head: number[];
  visible?: number;
  hidden?: number;
  reader?: string | null;
  groups?: string[] | null;
}

export interface IndexLabResult {
  /** Another measurement is running: nothing else is set. */
  busy?: boolean;
  questions: number;
  k: number;
  half_index: boolean;
  /** How often the exact top k at half precision matched the exact top k at full precision, 0 to 1; null with no
      questions to measure. */
  precision_overlap: number | null;
  recall: { ef_search: number; full: number; full_returned: number; half?: number; half_returned?: number }[];
  sizes: { full: number | null; half: number | null };
}

/** One way of choosing the top k: plain search, topic sampling, balanced, or maximal marginal relevance. */
export interface DiversifyMethod {
  kind: 'none' | 'diverse' | 'balanced' | 'mmr';
  /** The diversity factor, or MMR's weight on relevance; null for plain search, which has neither. */
  setting: number | null;
  topics: number;
  similarity: number;
  rows: {
    /** Its place in plain similarity order, from 1. */
    place: number;
    topic: string;
    content: string;
    similarity: number;
  }[];
}

export interface DiversifyResult {
  pool: number;
  topics: { name: string; chunks: number; example: string }[];
  methods: DiversifyMethod[];
}

export interface DiversifyOptions {
  collection: string;
  query: string;
  k: number;
  reader: string | null;
  factor: number;
  weight: number;
  /** How many topics to find from the vectors; null makes each document a topic. */
  groups: number | null;
}

export interface HalfIndexResult {
  built?: boolean;
  dropped?: boolean;
  busy?: boolean;
  error?: string;
  ms?: number;
  bytes?: number | null;
  full_bytes?: number | null;
}

export interface VectorAnswer {
  answer: string;
  passages: VectorRow[];
  cited: number[];
  unknown: number[];
  cost_usd: number;
  model: string | null;
}

/** The vector database page: PostgreSQL with pgvector, filled and searched with the local embedding model. */
export class VectorDbService {
  constructor(private readonly client: ApiClient = api) {}

  status(): Promise<VectorDbStatus> {
    return this.client.get('/api/vectordb/status');
  }

  add(
    collection: string,
    source: string,
    text: string,
    access = 'everyone',
    tags: string[] = [],
  ): Promise<VectorAdded> {
    return this.client.post('/api/vectordb/documents', { collection, source, text, access, tags });
  }

  addSamples(key: string): Promise<{ collection: string; documents: number; chunks: number; embed_ms: number }> {
    return this.client.post(`/api/vectordb/samples/${encodeURIComponent(key)}`, {});
  }

  remove(collection: string, source?: string): Promise<{ deleted: number }> {
    return this.client.post('/api/vectordb/remove', { collection, source: source ?? null });
  }

  search(
    collection: string,
    query: string,
    k: number,
    reader: string | null,
    filters: VectorFilters,
  ): Promise<VectorSearchResult> {
    return this.client.post('/api/vectordb/search', { collection, query, k, reader, ...filters });
  }

  /** The search by meaning's plan with no HNSW index: null when the table was busy or the index could not be dropped. */
  planBefore(collection: string, query: string, k: number, filters: VectorFilters): Promise<{ plan: string | null }> {
    return this.client.post('/api/vectordb/plan-before', { collection, query, k, reader: null, ...filters });
  }

  /** One question's top k chosen several ways from the same pool, each result with its topic. */
  diversify(options: DiversifyOptions): Promise<DiversifyResult> {
    return this.client.post('/api/vectordb/diversify', options);
  }

  indexLab(collection: string, k: number): Promise<IndexLabResult> {
    return this.client.post('/api/vectordb/index-lab', { collection, k });
  }

  halfIndex(action: 'build' | 'drop'): Promise<HalfIndexResult> {
    return this.client.post('/api/vectordb/half-index', { action });
  }

  answer(
    collection: string,
    query: string,
    k: number,
    model: string,
    reader: string | null,
    filters: VectorFilters,
  ): Promise<VectorAnswer> {
    return this.client.post('/api/vectordb/answer', { collection, query, k, model, reader, ...filters });
  }
}

export const vectorDbService = new VectorDbService();
