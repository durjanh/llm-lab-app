// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { IndexMemory, LEARN_SIZING, size } from './memory';

afterEach(cleanup);

const MB = 2 ** 20;

describe('memory sized to the index', () => {
  it('shows each index’s size and the HNSW index against shared_buffers', () => {
    const { container } = render(
      <IndexMemory
        database={{
          where: 'x',
          running: true,
          tables: [
            {
              name: 'chunks_768',
              rows: 1200,
              bytes: 20 * MB,
              indexes: [
                { name: 'chunks_768_embedding', bytes: 32 * MB },
                { name: 'chunks_768_embedding_half', bytes: 16 * MB },
                { name: 'chunks_768_metadata', bytes: 64 * 1024 },
              ],
            },
            { name: 'chunks_3', rows: 0, bytes: 0, indexes: [] },
          ],
          settings: {
            shared_buffers: { value: '128MB', bytes: 128 * MB },
            maintenance_work_mem: { value: '64MB', bytes: 64 * MB },
          },
        }}
      />,
    );
    expect(container.querySelectorAll('.vd-memory-table')).toHaveLength(1); // tables without indexes left out
    const bars = [...container.querySelectorAll('.vd-memory-bar')].map((b) => b.textContent);
    expect(bars[0]).toContain('HNSW index 32.0 MB of 128.0 MB');
    expect(bars[1]).toContain('Half-precision HNSW index 16.0 MB of 128.0 MB shared_buffers (13%)');
    expect((container.querySelector('.vd-memory-bar > div') as HTMLElement).style.width).toBe('25%');
    expect([...container.querySelectorAll('td.mono')].map((t) => t.textContent)).toEqual([
      'shared_buffers',
      'maintenance_work_mem',
    ]);
    const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([LEARN_SIZING.compute, LEARN_SIZING.pgbouncer, LEARN_SIZING.scaling, LEARN_SIZING.storage]);
    expect(container.textContent).toContain('not available on Burstable');
  });

  it('works with no settings and no HNSW index yet', () => {
    const { container } = render(
      <IndexMemory
        database={{
          where: 'x',
          running: true,
          tables: [{ name: 't', rows: 1, bytes: 1, indexes: [{ name: 't_pkey', bytes: 8192 }] }],
        }}
      />,
    );
    expect(container.querySelector('.vd-memory-bar')).toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });

  it('writes sizes in the largest unit that fits', () => {
    expect([size(500), size(5 * 1024), size(3 * MB), size(2 * 2 ** 30)]).toEqual(['1 KB', '5 KB', '3.0 MB', '2.0 GB']);
  });
});
