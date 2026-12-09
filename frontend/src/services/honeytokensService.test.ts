import { describe, expect, it, vi } from 'vitest';
import { AbstentionService } from './abstentionService';
import { HoneytokensService } from './honeytokensService';

const fake = () => ({ get: vi.fn(async () => ({})), post: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) });

describe('the honeytokens service', () => {
  it('calls each route with its body, and sends no model as null', async () => {
    const client = fake();
    const svc = new HoneytokensService(client as never);
    await svc.info();
    await svc.generate(40, 3, null);
    await svc.scan('text', 'a log');
    await svc.clearTrips();
    await svc.leakTest('export', '', true);
    expect(client.get).toHaveBeenCalledWith('/api/honeytokens/info');
    expect(client.post).toHaveBeenCalledWith('/api/honeytokens/estate', { customers: 40, canaries: 3, seed: null });
    expect(client.post).toHaveBeenCalledWith('/api/honeytokens/scan', { text: 'text', source: 'a log' });
    expect(client.delete).toHaveBeenCalledWith('/api/honeytokens/trips');
    expect(client.post).toHaveBeenCalledWith('/api/honeytokens/leak-test', {
      scenario: 'export',
      model: null,
      guard: true,
    });
  });
});

describe('the abstention service', () => {
  it('reads the questions and runs on the chosen model', async () => {
    const client = fake();
    const svc = new AbstentionService(client as never);
    await svc.info();
    await svc.run('claude-sonnet-5-5');
    await svc.run('');
    expect(client.get).toHaveBeenCalledWith('/api/abstention/info');
    expect(client.post).toHaveBeenCalledWith('/api/abstention/run', { model: 'claude-sonnet-5-5' });
    expect(client.post).toHaveBeenCalledWith('/api/abstention/run', { model: null });
  });
});
