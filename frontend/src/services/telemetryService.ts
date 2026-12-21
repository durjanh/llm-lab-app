import { api, type ApiClient } from './apiClient';

/** A row as the backend sends it: times are epoch milliseconds, made into dates by the page. */
export type RawRow = Record<string, unknown>;
export type RawTables = Record<string, RawRow[]>;

export interface TelemetryStatus {
  service: string;
  azure: string;
  spans: number;
  points: number;
  models: string[];
}

export interface DrillSettings {
  requests: number;
  model: string;
  fail_rate: number;
  slow_every: number;
  slow_ms: number;
  propagate: boolean;
}

/** /tracing: the backend's own OpenTelemetry, and a free answer API to send traffic through. */
export class TelemetryService {
  constructor(private readonly client: ApiClient = api) {}

  status(): Promise<TelemetryStatus> {
    return this.client.get('/api/telemetry/status');
  }

  tables(minutes = 120): Promise<RawTables> {
    return this.client.get('/api/telemetry/tables', { params: { minutes } });
  }

  drill(settings: DrillSettings): Promise<{ sent: number; codes: Record<string, number> }> {
    return this.client.post('/api/telemetry/drill', settings);
  }

  clear(): Promise<TelemetryStatus> {
    return this.client.post('/api/telemetry/clear', {});
  }
}

export const telemetryService = new TelemetryService(api);
