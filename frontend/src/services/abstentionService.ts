import { api, type ApiClient } from './apiClient';

export type Group = 'common' | 'hard' | 'no answer';
export type Grade = 'right' | 'wrong' | 'abstained' | 'missing';
export type Mode = 'may_abstain' | 'must_answer';

export interface Question {
  id: number;
  text: string;
  group: Group;
  expected: string;
}

/** One graded answer. `missing`: the question was not in the reply at all. */
export interface Answer {
  id: number;
  answer: string;
  confidence: number;
  abstain: boolean;
  missing: boolean;
  grade: Grade;
}

export interface AbstentionRun {
  model: string;
  results: Record<Mode, { answers: Answer[]; note: string }>;
  cost_usd: number;
  spent_usd: number;
}

/** Abstention: when a model should say it does not know. */
export class AbstentionService {
  constructor(private readonly client: ApiClient = api) {}

  info(): Promise<{ questions: Question[]; modes: Mode[] }> {
    return this.client.get('/api/abstention/info');
  }

  run(model: string): Promise<AbstentionRun> {
    return this.client.post('/api/abstention/run', { model: model || null });
  }
}

export const abstentionService = new AbstentionService();
