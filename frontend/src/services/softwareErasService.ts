import { api, type ApiClient } from './apiClient';

/** What the prompt made of one review. `positive` is null when the reply was not one of the two words asked for. */
export interface PromptResult {
  positive: boolean | null;
  reply: string;
  error: string | null;
}
export interface PromptRun {
  model: string;
  results: PromptResult[];
  cost_usd: number;
}
export interface CountryNames {
  model: string;
  names: string[];
  cost_usd: number;
}

/** Software 1.0, 2.0 and 3.0: the two steps of the page that call a model. Both are paid. */
export class SoftwareErasService {
  constructor(private readonly client: ApiClient = api) {}

  /** Runs the prompt on each review, one call each. */
  classify(prompt: string, reviews: string[], model?: string): Promise<PromptRun> {
    return this.client.post('/api/software-eras/classify', { prompt, reviews, model });
  }

  /** A place name for each country on the map of code, in one call. */
  names(countries: { topics: string[]; places: string[] }[], model?: string): Promise<CountryNames> {
    return this.client.post('/api/software-eras/names', { countries, model });
  }
}

export const softwareErasService = new SoftwareErasService(api);
