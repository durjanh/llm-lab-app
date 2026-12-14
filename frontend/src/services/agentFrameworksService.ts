import { api, type ApiClient } from './apiClient';

/** What the designer sent the model: the framework's example files, and any left out for length. */
export interface DesignContext {
  type: 'context';
  framework: string;
  files: string[];
  skipped: string[];
}

export interface DesignDone {
  type: 'done';
  truncated: boolean;
  usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
  total_ms: number;
  cost_usd: number | null;
}

type DesignLine =
  DesignContext | { type: 'text'; text: string } | DesignDone | { type: 'error'; message: string; cost_usd?: number };

/** The agent frameworks page's designer: a design and code for what a developer wants to build, from the examples. */
export class AgentFrameworksService {
  constructor(private readonly client: ApiClient) {}

  /** Streams the design; resolves with the final line, and throws the server's message on an error line. */
  async design(
    body: { framework: string; request: string; model?: string },
    on: { context?: (c: DesignContext) => void; text?: (chunk: string) => void },
    signal?: AbortSignal,
  ): Promise<DesignDone> {
    let done: DesignDone | null = null;
    await this.client.stream<DesignLine>(
      '/api/agent-frameworks/design',
      body,
      (line) => {
        if (line.type === 'context') on.context?.(line);
        else if (line.type === 'text') on.text?.(line.text);
        else if (line.type === 'done') done = line;
        else throw new Error(line.message);
      },
      signal,
    );
    if (!done) throw new Error('The design stopped before it finished. Try again.');
    return done;
  }
}

export const agentFrameworksService = new AgentFrameworksService(api);
