import { useState } from 'react';
import { COLOURS } from '@/components/chart/scale';
import { errorText } from '@/lib/format';
import {
  type DiversifyMethod,
  type DiversifyOptions,
  type DiversifyResult,
  vectorDbService,
} from '@/services/vectorDbService';
import { TRUSTED } from './filters';

/* Diversified search: the same question's top k chosen several ways from one pool, so the reader can see one subject
   crowd the others out, and what each way of spreading the results costs in similarity. */

const GREY = 'var(--faint)';
const DOCS = 'https://learn.microsoft.com/azure/search/vector-search-how-to-topic-graph';

/** The index update that turns this on in Azure AI Search, and the setting one query can change. */
const AZURE = `// 1. On the content index: a profile that names the topic index, and the vector field that uses it
"vectorSearch": {
  "topicGraphProfiles": [
    { "name": "content-topics", "indexName": "<topic-index>", "defaultKind": "balanced" }
  ]
},
"fields": [ { "name": "embedding", …, "topicGraphProfile": "content-topics" } ]

// 2. On one query, to change it
"vectorQueries": [
  { "kind": "text", "text": "…", "fields": "embedding", "k": 8,
    "topicGraph": { "kind": "diverse", "diversityFactor": 0.5 } }
]`;

/** What a way of choosing is called, what it does, and the Azure AI Search setting that asks for it. */
export function describeMethod({ kind, setting }: Pick<DiversifyMethod, 'kind' | 'setting'>) {
  if (kind === 'none')
    return { title: 'Nearest', help: 'Plain search: the most similar chunks, in order.', azure: '{"kind": "none"}' };
  if (kind === 'diverse')
    return {
      title: `Diverse, factor ${setting}`,
      help: 'In rounds: the leading topic gives its best chunk, and so does each topic that is close enough behind.',
      azure: `{"kind": "diverse", "diversityFactor": ${setting}}`,
    };
  if (kind === 'balanced')
    return {
      title: 'Balanced',
      help: `The nearest and the topic-sampled results (factor ${setting}), in turn.`,
      azure: '{"kind": "balanced"}',
    };
  return {
    title: `MMR, weight ${setting}`,
    help: 'Maximal marginal relevance: each pick is relevant but unlike those already picked. It needs no topics.',
    azure: null,
  };
}

function Method({ method, colours }: { method: DiversifyMethod; colours: Map<string, string> }) {
  const { title, help, azure } = describeMethod(method);
  return (
    <div className="vd-way">
      <h3>{title}</h3>
      <p className="small muted">{help}</p>
      <p className="small">
        <b>
          {method.topics} topic{method.topics === 1 ? '' : 's'}
        </b>
        , average similarity {method.similarity.toFixed(3)}
      </p>
      <ol>
        {method.rows.map((r) => (
          <li key={r.place} style={{ borderLeftColor: colours.get(r.topic) }}>
            <div className="vd-way-topic">{r.topic}</div>
            <div className="vd-way-text" title={r.content}>
              {r.content.replace(/^#+ /, '')}
            </div>
            <div className="small muted">
              {r.similarity.toFixed(3)}, nearest no. {r.place}
            </div>
          </li>
        ))}
      </ol>
      <p className="small muted">
        {azure ? (
          <>
            Azure: <span className="mono">{azure}</span>
          </>
        ) : (
          'Not one of Azure’s topic graph kinds: do it in your own code.'
        )}
      </p>
    </div>
  );
}

export function Diversify({
  collections,
  sample,
  readers,
  ready,
  onChanged,
}: {
  collections: string[];
  /** The collection the "reviews" sample set loads into. */
  sample: string | undefined;
  readers: string[];
  ready: boolean;
  onChanged: () => void | Promise<void>;
}) {
  const [chosen, setChosen] = useState('');
  // The reader's choice while it is stored, then the sample made for this section, then the first there is.
  const collection = [chosen, sample, ...collections].find((c) => c && collections.includes(c)) ?? '';
  const [query, setQuery] = useState('What problems do customers have with these headphones?');
  const [k, setK] = useState(8);
  const [groups, setGroups] = useState(0); // 0: each document is a topic
  const [reader, setReader] = useState('');
  const [factor, setFactor] = useState(0.5);
  const [weight, setWeight] = useState(0.5);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  // Kept with what was asked, so results still on the page after a setting changes say what they are for.
  const [found, setFound] = useState<{ asked: DiversifyOptions; result: DiversifyResult } | null>(null);

  async function run(label: string, task: () => Promise<void>) {
    setBusy(label);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }
  const load = () =>
    run('Embedding and storing the reviews…', async () => {
      await vectorDbService.addSamples('reviews');
      setChosen(''); // the sample
      await onChanged();
    });
  const compare = () =>
    run('Searching…', async () => {
      setFound(null);
      const asked = {
        collection,
        query: query.trim(),
        k,
        factor,
        weight,
        groups: groups || null,
        reader: reader || null,
      };
      setFound({ asked, result: await vectorDbService.diversify(asked) });
    });

  // Eight colours, and no colour used twice: any further topics are grey. Every chunk names its topic anyway.
  const colours = new Map((found?.result.topics ?? []).map((t, i) => [t.name, COLOURS[i] ?? GREY]));

  return (
    <section className="vd-diversify" id="diversified-search">
      <h2>Diversified search: more than one point of view</h2>
      <p>
        A search by meaning returns the nearest chunks. When many documents say the same thing, they are all near, and
        they fill the results: ask what is wrong with a product and you get one complaint eight times. A model answering
        from those eight never hears about the others. Diversified search picks from a larger pool so that several
        topics get a place.
      </p>
      <ul className="vd-facts">
        <li>
          <b>A topic is a centre.</b> It is the average of its chunks’ vectors, and each chunk belongs to the nearest
          centre. Here each document is a topic, or the topics are groups found from the vectors alone (k-means).
        </li>
        <li>
          <b>Variety costs similarity.</b> A higher factor lets in chunks that match the question less well. Watch the
          average similarity fall, and check that the new topics still answer the question.
        </li>
        <li>
          <b>Use it for broad questions</b>, such as “what do people say about…”, summaries and research. For a question
          with one answer, plain search is better: variety only pushes the answer’s own details out.
        </li>
      </ul>
      {ready && sample && !collections.includes(sample) && (
        <p>
          <button type="button" className="btn" disabled={!!busy} onClick={() => void load()}>
            Load the headphone reviews
          </button>{' '}
          <span className="small muted">Invented, and mostly about the battery: made to show the problem.</span>
        </p>
      )}
      {ready && collections.length > 0 && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void compare();
          }}
        >
          <div className="vd-form">
            <label className="vd-diversify-question">
              Question
              <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={500} />
            </label>
            <label>
              Collection to search
              <select value={collection} onChange={(e) => setChosen(e.target.value)}>
                {collections.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Topics
              <select value={groups} onChange={(e) => setGroups(Number(e.target.value))}>
                <option value={0}>each document</option>
                {[4, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} groups found
                  </option>
                ))}
              </select>
            </label>
            <label>
              Results
              <select value={k} onChange={(e) => setK(Number(e.target.value))}>
                {[5, 8, 12].map((n) => (
                  <option key={n} value={n}>
                    top {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Read as
              <select value={reader} onChange={(e) => setReader(e.target.value)}>
                <option value="">{TRUSTED}</option>
                {readers.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="vd-form">
            <label>
              Diversity factor: {factor}
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={factor}
                onChange={(e) => setFactor(Number(e.target.value))}
              />
            </label>
            <label>
              MMR weight on relevance: {weight}
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
              />
            </label>
            <button type="submit" className="btn primary" disabled={!!busy || !query.trim()}>
              Compare
            </button>
          </div>
        </form>
      )}
      <div aria-live="polite">
        {busy && <p className="small muted">{busy}</p>}
        {error && <p className="vd-bad small">{error}</p>}
      </div>
      {found?.result.pool === 0 && (
        <p className="small">There are no chunks here that this reader may see, so there is nothing to choose from.</p>
      )}
      {found && found.result.pool > 0 && (
        <>
          <p className="small">
            “{found.asked.query}” in {found.asked.collection}, read as {found.asked.reader ?? 'the server'}. Chosen from
            the {found.result.pool} nearest chunks, in {found.result.topics.length} topic
            {found.result.topics.length === 1 ? '' : 's'}:
          </p>
          <ul className="vd-topics small">
            {found.result.topics.slice(0, COLOURS.length).map((t) => (
              <li key={t.name} title={t.example}>
                <span className="vd-dot" style={{ background: colours.get(t.name) }} /> {t.name} ({t.chunks})
              </li>
            ))}
            {found.result.topics.length > COLOURS.length && (
              <li>
                <span className="vd-dot" style={{ background: GREY }} /> {found.result.topics.length - COLOURS.length}{' '}
                more. With this many small topics, groups found from the vectors are easier to compare.
              </li>
            )}
          </ul>
          {found.result.topics.length === 1 && (
            <p className="small">
              With one topic there is nothing to spread the results over. Choose groups found from the vectors instead.
            </p>
          )}
          <div className="vd-ways">
            {found.result.methods.map((m, i) => (
              <Method key={i} method={m} colours={colours} />
            ))}
          </div>
        </>
      )}
      <details className="vd-sql">
        <summary>The same in Azure AI Search (preview)</summary>
        <p className="small">
          Azure calls this <b>topic graph sampling</b>. The topics live in a second index on the same service, one
          document for each: <span className="mono">subject_id</span> (its name) and{' '}
          <span className="mono">object_vector</span> (its centre). You fill that index yourself, beforehand; this page
          works the centres out from the pool each time instead. Microsoft suggests starting with{' '}
          <span className="mono">balanced</span>.
        </p>
        <pre>{AZURE}</pre>
        <ul className="small">
          <li>
            It needs REST API version <span className="mono">2026-11-01-preview</span> or a preview SDK. A query with{' '}
            <span className="mono">2026-10-01</span> ignores the profile and returns the nearest chunks.
          </li>
          <li>
            Neither index may use document-level access control. Here PostgreSQL’s row-level security still applies,
            because the pool, and so the topics, hold only what the chosen reader may see.
          </li>
          <li>
            Create the index first and add the profile in an update: one profile an index, and the topic index must
            match the field’s vector type, length and metric.
          </li>
          <li>
            The pool is at least 1,000 chunks by default (<span className="mono">minDiversityPoolSize</span>, 250 to
            10,000). Scores do not change, so the results may not be in score order, and the reply does not name the
            topics.
          </li>
          <li>
            This page measures the drop on cosine similarity. Check a factor on your own data rather than copying one
            from here.
          </li>
        </ul>
        <p className="small">
          Source:{' '}
          <a href={DOCS} target="_blank" rel="noreferrer">
            Diversify vector query results with a topic graph
          </a>
          , Microsoft Learn.
        </p>
      </details>
    </section>
  );
}
