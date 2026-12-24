import { describe, expect, it, vi } from 'vitest';
import { VectorDbService } from './vectorDbService';

const FILTERS = { tags: ['pay'], region: 'UK', since: '2026-03-01', until: null, metadata: { priority: 'high' } };
const DIVERSIFY = { collection: 'notes', query: 'pay', k: 8, reader: null, factor: 0.5, weight: 0.5, groups: null };

describe('the vector database service', () => {
  it('sends the filters flat in the body, as the API takes them', async () => {
    const client = { post: vi.fn(async () => ({})) };
    const svc = new VectorDbService(client as never);
    await svc.search('tickets', 'invoice', 5, null, FILTERS);
    await svc.answer('tickets', 'invoice', 5, 'claude-haiku-5-5', 'Sam (staff)', FILTERS);
    await svc.planBefore('tickets', 'invoice', 5, FILTERS);
    await svc.indexLab('tickets', 3);
    await svc.halfIndex('build');
    await svc.diversify(DIVERSIFY);
    expect(client.post.mock.calls).toEqual([
      ['/api/vectordb/search', { collection: 'tickets', query: 'invoice', k: 5, reader: null, ...FILTERS }],
      [
        '/api/vectordb/answer',
        { collection: 'tickets', query: 'invoice', k: 5, model: 'claude-haiku-5-5', reader: 'Sam (staff)', ...FILTERS },
      ],
      ['/api/vectordb/plan-before', { collection: 'tickets', query: 'invoice', k: 5, reader: null, ...FILTERS }],
      ['/api/vectordb/index-lab', { collection: 'tickets', k: 3 }],
      ['/api/vectordb/half-index', { action: 'build' }],
      ['/api/vectordb/diversify', DIVERSIFY],
    ]);
  });
});
