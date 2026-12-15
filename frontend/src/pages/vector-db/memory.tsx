import { fileSize } from '@/lib/format';
import type { VectorDbStatus } from '@/services/vectorDbService';

/* Size memory to the index: what each index takes on disk, read from this database, beside the memory PostgreSQL
   caches pages in and builds indexes with. The Azure notes are from Microsoft Learn, read on 15 December 2026. */

export const LEARN_SIZING = {
  pgbouncer: 'https://learn.microsoft.com/en-us/azure/postgresql/flexible-server/concepts-pgbouncer',
  compute: 'https://learn.microsoft.com/en-us/azure/postgresql/flexible-server/concepts-compute',
  scaling: 'https://learn.microsoft.com/en-us/azure/postgresql/flexible-server/concepts-scaling-resources',
  storage: 'https://learn.microsoft.com/en-us/azure/postgresql/flexible-server/concepts-storage',
};

/** Sizes in bytes as people read them (the shared formatter). */
export const size = fileSize;

const SETTINGS: [string, string][] = [
  ['shared_buffers', 'PostgreSQL’s own page cache: hot index pages read from memory, not disk'],
  ['effective_cache_size', 'what the planner assumes the operating system caches as well'],
  ['maintenance_work_mem', 'memory for building an index; an HNSW build that fits in it is much faster'],
  ['work_mem', 'memory for each sort, such as sorting rows by distance without an index'],
];

export function IndexMemory({ database }: { database: VectorDbStatus['database'] }) {
  const settings = database.settings ?? {};
  const buffers = settings.shared_buffers?.bytes ?? 0;
  const tables = (database.tables ?? []).filter((t) => t.indexes?.length);
  return (
    <section className="vd-memory" id="memory">
      <h2>Size memory to the index</h2>
      <p>
        A search is fast when the index pages it walks are already in memory. Each index’s size below is read from this
        database; the bar shows the HNSW index against <span className="mono">shared_buffers</span>, PostgreSQL’s own
        cache. These are this machine’s settings, not recommendations: measure your own.
      </p>
      {tables.map((t) => {
        const bars = [
          ['HNSW index', t.indexes!.find((i) => i.name.endsWith('_embedding'))],
          ['Half-precision HNSW index', t.indexes!.find((i) => i.name.endsWith('_embedding_half'))],
        ].filter((b): b is [string, { name: string; bytes: number }] => !!b[1]);
        return (
          <div key={t.name} className="vd-memory-table">
            <h3>
              {t.name} <span className="small muted">({t.rows.toLocaleString('en-GB')} chunks)</span>
            </h3>
            {buffers > 0 &&
              bars.map(([label, index]) => {
                const share = Math.min(100, (index.bytes / buffers) * 100);
                return (
                  <div key={index.name} className="vd-memory-bar" title={`${size(index.bytes)} of ${size(buffers)}`}>
                    <div style={{ width: `${Math.max(share, 0.5)}%` }} />
                    <span className="small">
                      {label} {size(index.bytes)} of {size(buffers)} shared_buffers ({share.toFixed(share < 1 ? 2 : 0)}
                      %)
                    </span>
                  </div>
                );
              })}
            <ul className="small vd-memory-indexes">
              {t.indexes!.map((i) => (
                <li key={i.name}>
                  <span className="mono">{i.name}</span> {size(i.bytes)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {Object.keys(settings).length > 0 && (
        <div className="table-wrap">
          <table className="t">
            <tbody>
              {SETTINGS.filter(([name]) => settings[name]).map(([name, what]) => (
                <tr key={name}>
                  <td className="mono">{name}</td>
                  <td className="num">{settings[name].value}</td>
                  <td className="small">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>On Azure Database for PostgreSQL</h3>
      <ul className="small vd-facts">
        <li>
          <b>Compute tiers.</b> Burstable is for workloads that do not need full CPU all the time, and Microsoft does
          not recommend it for production; General Purpose suits most production work; Memory Optimized keeps more in
          memory. Built-in PgBouncer (connection pooling) is not available on Burstable.
        </li>
        <li>
          <b>Changing compute restarts the server.</b> New connections fail and uncommitted transactions roll back for
          about a minute; near-zero downtime scaling makes it under 30 seconds, but not to or from a 1 or 2 vCore
          Burstable size. Plan the change for a quiet time.
        </li>
        <li>
          <b>Storage only grows.</b> It cannot be shrunk once increased. The server turns read-only at 95% full or under
          5 GiB free, so keep headroom, or turn on storage autogrow.
        </li>
      </ul>
      <p className="small muted">
        Sources, read on 15 December 2026: <a href={LEARN_SIZING.compute}>compute</a>,{' '}
        <a href={LEARN_SIZING.pgbouncer}>PgBouncer</a>, <a href={LEARN_SIZING.scaling}>scaling</a> and{' '}
        <a href={LEARN_SIZING.storage}>storage</a> on Microsoft Learn.
      </p>
    </section>
  );
}
