import { describe, expect, it, vi } from 'vitest';
import { TelemetryService } from './telemetryService';

describe('the telemetry service', () => {
  it('reads the status and tables, sends a drill and clears, through the lab routes', async () => {
    const client = {
      get: vi.fn(async (path: string, config?: unknown) => ({ path, config })),
      post: vi.fn(async (path: string, body: unknown) => ({ path, body })),
    };
    const svc = new TelemetryService(client as never);
    expect(await svc.status()).toEqual({ path: '/api/telemetry/status', config: undefined });
    expect(await svc.tables()).toEqual({ path: '/api/telemetry/tables', config: { params: { minutes: 120 } } });
    const drill = { requests: 3, model: 'stub-small', fail_rate: 0, slow_every: 0, slow_ms: 0, propagate: true };
    expect(await svc.drill(drill)).toEqual({ path: '/api/telemetry/drill', body: drill });
    expect(await svc.clear()).toEqual({ path: '/api/telemetry/clear', body: {} });
  });
});
