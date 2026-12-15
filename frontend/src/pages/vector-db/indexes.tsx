import { CodeBlock } from '@/components/CodeBlock';
import { highlight } from '@/components/highlight';
import { escapeHtml } from '@/lib/format';

/* The vector indexes compared: no index, IVFFlat, HNSW (which this page runs) and DiskANN, Microsoft's graph index in
   Azure Cosmos DB for NoSQL and Azure Database for PostgreSQL. Explained, not run: DiskANN is Azure only, and this
   page's PostgreSQL runs in Docker. Every figure is from the Microsoft Learn pages linked at the end, read on
   15 December 2026. */

export const LEARN = {
  cosmos: 'https://learn.microsoft.com/en-us/azure/cosmos-db/nosql/vector-search',
  diskann: 'https://learn.microsoft.com/en-us/azure/postgresql/flexible-server/how-to-use-pgdiskann',
  pgvector: 'https://learn.microsoft.com/en-us/azure/postgresql/flexible-server/how-to-optimize-performance-pgvector',
};

const COSMOS_POLICY = `{
  "vectorEmbeddings": [
    { "path": "/contentVector", "dataType": "float32", "dimensions": 1536, "distanceFunction": "cosine" }
  ]
}`;

const COSMOS_INDEX = `{
  "vectorIndexes": [
    { "path": "/contentVector", "type": "diskANN" }
  ]
}`;

const COSMOS_QUERY = `SELECT TOP 10 c.title, VectorDistance(c.contentVector, @question) AS score
FROM c
WHERE c.team = @team
ORDER BY VectorDistance(c.contentVector, @question)`;

const PG_DISKANN = `CREATE EXTENSION IF NOT EXISTS pg_diskann CASCADE;   -- needs vector, which CASCADE adds

CREATE INDEX chunks_embedding_diskann ON chunks
  USING diskann (embedding vector_cosine_ops)
  WITH (max_neighbors = 32, l_value_ib = 100);

SET diskann.l_value_is = 100;                            -- larger: better recall, slower
SELECT id, content FROM chunks
ORDER BY embedding <=> $1                                -- <=> cosine, <-> Euclidean, <#> inner product
LIMIT 10;`;

const PG_TUNING = `-- HNSW: build on an empty table or a full one; more memory, better speed for the recall
CREATE INDEX ON chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);
SET hnsw.ef_search = 100;          -- default 40: larger finds more of the true neighbours, slower

-- IVFFlat: load the rows first (it clusters them), then build; faster build, less memory
CREATE INDEX ON chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists = 1000);
SET ivfflat.probes = 100;          -- default 1: probes equal to lists is an exact search`;

const sql = (code: string) => escapeHtml(code).replace(/(--[^\n]*)/g, '<span class="c">$1</span>');

const INDEXES: [string, string, string, string, string][] = [
  [
    'No index (Cosmos DB: flat)',
    'Compares the question with every vector',
    'Exact: 100% recall',
    'Nothing to build; slower as rows grow. Cosmos DB flat holds up to 505 dimensions',
    'pgvector without an index; Cosmos DB',
  ],
  [
    'IVFFlat',
    'Clusters the vectors (k-means), then searches the nearest few clusters (ivfflat.probes)',
    'Approximate',
    'Faster to build and smaller than HNSW, but a worse speed for the same recall; trained on the rows, so build it after loading',
    'pgvector',
  ],
  [
    'HNSW (this page)',
    'Walks a layered graph of near neighbours (m, ef_construction; hnsw.ef_search when searching)',
    'Approximate',
    'More build time and memory than IVFFlat, a better speed for the same recall; can be built on an empty table',
    'pgvector, anywhere PostgreSQL runs',
  ],
  [
    'DiskANN',
    'Walks a graph of near neighbours built to stay fast at scale (max_neighbors; l_value_is when searching)',
    'Approximate',
    'Accurate queries with fast builds; up to 4,096 dimensions in Cosmos DB, 16,000 in PostgreSQL with product quantization',
    'Azure only: Cosmos DB for NoSQL, Azure Database for PostgreSQL (pg_diskann)',
  ],
];

export function VectorIndexes() {
  return (
    <section id="diskann" className="vd-indexes">
      <h2>HNSW, IVFFlat or DiskANN</h2>
      <p>
        Cosine similarity compares the <b>direction</b> of two vectors: 1 means the same direction, so the same meaning.
        Comparing a question with every stored vector is exact but grows with the table. A vector index finds the
        nearest ones without reading every row, by giving up a little recall: an approximate nearest neighbour search.
        This page runs HNSW. DiskANN is Microsoft’s graph index, in Azure Cosmos DB for NoSQL and Azure Database for
        PostgreSQL; it is explained here, not run, because this page’s PostgreSQL runs in Docker.
      </p>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Index</th>
              <th>How it finds neighbours</th>
              <th>Recall</th>
              <th>Build, memory and size</th>
              <th>Where</th>
            </tr>
          </thead>
          <tbody>
            {INDEXES.map(([name, how, recall, cost, where]) => (
              <tr key={name}>
                <td>
                  <b>{name}</b>
                </td>
                <td>{how}</td>
                <td>{recall}</td>
                <td>{cost}</td>
                <td>{where}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="vd-index-grid">
        <div className="vd-index-card">
          <h3>Azure Cosmos DB for NoSQL</h3>
          <p className="small">
            A container gets a <b>vector embedding policy</b> (where the vector is, its type, its dimensions and the
            distance: <span className="mono">cosine</span>, the default, <span className="mono">dotproduct</span> or{' '}
            <span className="mono">euclidean</span>) and a <b>vector index</b> in its indexing policy.
          </p>
          <CodeBlock className="code" html={highlight(COSMOS_POLICY, 'json')} />
          <CodeBlock className="code" html={highlight(COSMOS_INDEX, 'json')} />
          <ul className="small">
            <li>
              <span className="mono">flat</span>: exact, brute force, up to 505 dimensions. For small searches,
              especially with filters and a partition key.
            </li>
            <li>
              <span className="mono">quantizedFlat</span>: vectors compressed, then brute force; recall can fall a
              little under 100%. Up to 4,096 dimensions; recommended up to 50,000 vectors in the search’s scope.
            </li>
            <li>
              <span className="mono">diskANN</span>: approximate, up to 4,096 dimensions; the fastest and cheapest in
              request units past 50,000 vectors.
            </li>
            <li>
              Both compressed indexes need at least 1,000 vectors; with fewer, the query scans everything. Their{' '}
              <span className="mono">quantizerType</span> is <span className="mono">product</span> (the default) or{' '}
              <span className="mono">spherical</span>.
            </li>
          </ul>
          <CodeBlock className="code" html={sql(COSMOS_QUERY)} />
          <ul className="small">
            <li>
              Always use <span className="mono">TOP N</span>. A <span className="mono">WHERE</span> clause filters as
              any other query does.
            </li>
            <li>
              A larger <span className="mono">searchListSizeMultiplier</span> in{' '}
              <span className="mono">VectorDistance</span> raises recall at the cost of latency and request units.
            </li>
            <li>
              A vector policy cannot be changed in place: drop it and add it back. Vector search is not available on
              shared-throughput accounts, and once on for a container it cannot be turned off.
            </li>
          </ul>
        </div>

        <div className="vd-index-card">
          <h3>Azure Database for PostgreSQL</h3>
          <p className="small">
            The same pgvector table as this page, with one more index type. Allow <span className="mono">vector</span>{' '}
            and <span className="mono">pg_diskann</span> in the server’s <span className="mono">azure.extensions</span>,
            then:
          </p>
          <CodeBlock className="code" html={sql(PG_DISKANN)} />
          <ul className="small">
            <li>
              <span className="mono">max_neighbors</span> (32): edges per point in the graph; more can raise recall.{' '}
              <span className="mono">l_value_ib</span>: the candidate list while building. Microsoft’s pg_diskann page
              gives its default as 100, its pgvector tuning page as 50: set it rather than rely on either.
            </li>
            <li>
              <span className="mono">diskann.l_value_is</span> (100): the candidate list while searching.{' '}
              <span className="mono">diskann.iterative_search</span> (<span className="mono">relaxed_order</span> by
              default) keeps searching when a <span className="mono">WHERE</span> filter removes results.
            </li>
            <li>
              Sizes, from Microsoft’s guide: under 1 million rows the defaults; 1 to 50 million,{' '}
              <span className="mono">max_neighbors = 64</span> with <span className="mono">product_quantized</span>;
              over 50 million, 96 with product quantization. Product quantization is in preview, and it is what allows
              up to 16,000 dimensions, where pgvector’s HNSW and IVFFlat stop at 2,000.
            </li>
            <li>
              Builds go faster with more <span className="mono">maintenance_work_mem</span> and parallel workers. For
              normalised vectors, such as OpenAI’s, inner product (<span className="mono">&lt;#&gt;</span>) is the
              fastest of the three distances.
            </li>
          </ul>
        </div>
      </div>

      <div className="vd-index-card">
        <h3>Tuning HNSW and IVFFlat in pgvector</h3>
        <CodeBlock className="code" html={sql(PG_TUNING)} />
        <ul className="small">
          <li>
            <b>HNSW</b>: <span className="mono">m</span> (16) is the most links per point on each layer,{' '}
            <span className="mono">ef_construction</span> (64) the candidates kept while building, and{' '}
            <span className="mono">hnsw.ef_search</span> (40) the candidates kept while searching. Each larger value
            raises recall and costs time.
          </li>
          <li>
            <b>IVFFlat</b>: <span className="mono">lists</span> is the number of clusters, rows ÷ 1,000 up to a million
            rows and the square root of the rows beyond. <span className="mono">ivfflat.probes</span> is how many
            clusters a search reads: start at lists ÷ 10 up to a million rows, the square root of lists beyond.
          </li>
          <li>
            Set a search setting per transaction with <span className="mono">SET LOCAL</span>, and check the plan with{' '}
            <span className="mono">EXPLAIN (ANALYZE, BUFFERS)</span>: an index that is not used does nothing.
          </li>
        </ul>
      </div>

      <h3>Which to choose</h3>
      <ul className="vd-facts">
        <li>
          <b>Few vectors, or a filter that leaves few</b> (one tenant, one partition): no index, or Cosmos DB{' '}
          <span className="mono">flat</span>. Exact, and fast enough.
        </li>
        <li>
          <b>Cosmos DB, up to about 50,000 vectors in scope:</b> <span className="mono">quantizedFlat</span>.{' '}
          <b>Beyond:</b> <span className="mono">diskANN</span>.
        </li>
        <li>
          <b>HNSW or IVFFlat:</b> HNSW when queries must be fast and the table keeps growing (it can be built before the
          data arrives); IVFFlat when build time or memory is short and the data is mostly loaded (it is built from the
          rows, so build it after loading, and again after the data changes a lot).
        </li>
        <li>
          <b>PostgreSQL:</b> HNSW is the usual choice and runs wherever pgvector does. On Azure, DiskANN suits large
          tables and embeddings over 2,000 dimensions.
        </li>
        <li>
          <b>Match the operator class to the query:</b> an index built with{' '}
          <span className="mono">vector_cosine_ops</span> serves <span className="mono">&lt;=&gt;</span> only, so a
          query sorted by <span className="mono">&lt;-&gt;</span> reads every row instead. Search above and open
          “Watching the plan change” to see it.
        </li>
        <li>
          <b>Whichever index:</b> measure recall against an exact search on a sample of real questions before trusting
          it.
        </li>
      </ul>
      <p className="small muted">
        These are typical trade-offs, not rules: benchmark recall and speed on your own data. Sources, read on 15
        December 2026: <a href={LEARN.cosmos}>Vector search in Azure Cosmos DB for NoSQL</a>,{' '}
        <a href={LEARN.diskann}>Enable and use DiskANN</a> and{' '}
        <a href={LEARN.pgvector}>Optimize performance when using pgvector</a> on Microsoft Learn.
      </p>
    </section>
  );
}
