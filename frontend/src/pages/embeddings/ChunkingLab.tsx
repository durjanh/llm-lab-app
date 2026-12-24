import { useRef, useState } from 'react';
import { Embedder } from '@/lib/embedder';
import {
  STRATEGIES,
  allSentences,
  fixedUnits,
  leads,
  parentUnits,
  parseDoc,
  rankPassages,
  score,
  sectionUnits,
  semanticUnits,
  windowUnits,
  type Score,
  type Strategy,
  type Unit,
} from './chunking';
import { POLICY, QUESTIONS } from './chunkingData';
import { useEmbedderRun } from './useEmbedderRun';

/* The five chunking strategies scored on the same twelve questions with MiniLM in the browser, then a guide to
   choosing one from the documents, the questions and the limits. */

const SECTIONS = parseDoc(POLICY);
type Settings = { k: number; size: number; overlap: number };
type Result = { id: Strategy; units: number; s: Score };

/** Embeds what each strategy needs, ranks every unit for every question and scores the passages it would send. */
async function compare({ k, size, overlap }: Settings): Promise<Result[]> {
  const sents = allSentences(SECTIONS).map((s) => s.text);
  const sv: number[][] = await Embedder.embed(sents);
  const sims = sv.slice(1).map((v, i) => Embedder.cosine(sv[i], v));
  const units: Record<Strategy, Unit[]> = {
    fixed: fixedUnits(SECTIONS, size, overlap),
    section: sectionUnits(SECTIONS),
    semantic: semanticUnits(SECTIONS, sims),
    window: windowUnits(SECTIONS),
    parent: parentUnits(SECTIONS),
  };
  const qv: number[][] = await Embedder.embed(QUESTIONS.map((q) => q.q));
  const out: Result[] = [];
  for (const { id } of STRATEGIES) {
    const uv: number[][] = await Embedder.embed(units[id].map((u) => u.match));
    const ranked = qv.map((q) =>
      rankPassages(
        units[id],
        uv.map((v) => Embedder.cosine(q, v)),
      ),
    );
    out.push({ id, units: units[id].length, s: score(QUESTIONS, ranked, k) });
  }
  return out;
}

export default function ChunkingLab() {
  const [settings, setSettings] = useState<Settings>({ k: 1, size: 40, overlap: 0 });
  const [results, setResults] = useState<Result[] | null>(null);
  const { busy, error, run } = useEmbedderRun();
  const latest = useRef(settings);

  // A change made while a comparison runs is picked up when it finishes.
  const compareAll = () =>
    run(async (alive) => {
      let done: Settings | null = null;
      while (alive() && done !== latest.current) {
        done = latest.current;
        const r = await compare(done);
        if (alive()) setResults(r);
      }
    });

  function change(next: Partial<Settings>) {
    const s = { ...latest.current, ...next };
    s.overlap = Math.min(s.overlap, s.size - 5);
    latest.current = s;
    setSettings(s);
    if (results) void compareAll();
  }

  return (
    <section className="card chunk-lab" id="chunking-strategies" style={{ marginTop: '18px' }}>
      <h2 style={{ marginTop: 0 }}>Choosing a chunking strategy, measured</h2>
      <p>
        No chunking method is best everywhere. The best one is the one that puts the right passage in front of the model
        most often, for your documents and your questions. So measure it: write questions whose answers you know, try a
        few strategies, and count. Here an invented returns policy of {SECTIONS.length} sections is cut five ways, and
        each way answers the same {QUESTIONS.length} questions. A question counts as answered when its whole answer
        sentence is inside one of the passages sent to the model.
      </p>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Strategy</th>
              <th>How it cuts</th>
            </tr>
          </thead>
          <tbody>
            {STRATEGIES.map((s) => (
              <tr key={s.id}>
                <td>
                  <b>{s.name}</b>
                </td>
                <td className="small">{s.how}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="rag-controls" style={{ marginTop: '12px' }}>
        <label>
          Passages sent, k <span className="mono">{settings.k}</span>
          <input
            type="range"
            min="1"
            max="3"
            value={settings.k}
            aria-label="Passages sent"
            onChange={(e) => change({ k: +e.target.value })}
          />
        </label>{' '}
        <label>
          Fixed size, words <span className="mono">{settings.size}</span>
          <input
            type="range"
            min="15"
            max="120"
            step="5"
            value={settings.size}
            aria-label="Fixed size"
            onChange={(e) => change({ size: +e.target.value })}
          />
        </label>{' '}
        <label>
          Fixed overlap, words <span className="mono">{settings.overlap}</span>
          <input
            type="range"
            min="0"
            max="30"
            step="5"
            value={settings.overlap}
            aria-label="Fixed overlap"
            onChange={(e) => change({ overlap: +e.target.value })}
          />
        </label>{' '}
        <button className="btn primary" disabled={!!busy} onClick={() => void compareAll()}>
          {Embedder.isReady() ? 'Compare the five' : `Load MiniLM (${Embedder.sizeMB} MB) and compare`}
        </button>{' '}
        <span className="small muted" role="status">
          {busy}
        </span>
      </div>
      {error && <p className="small err">The comparison failed: {error}</p>}
      {results && (
        <>
          <div className="table-wrap" style={{ marginTop: '12px' }}>
            <table className="t">
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th className="num">Vectors stored</th>
                  <th className="num">
                    Answered in the top {settings.k} (Hit@{settings.k})
                  </th>
                  <th className="num">MRR</th>
                  <th className="num">Words sent per question</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr
                    key={r.id}
                    className={
                      leads(
                        r.s.hits,
                        results.map((x) => x.s.hits),
                      )
                        ? 'best'
                        : undefined
                    }
                  >
                    <td>
                      <b>{STRATEGIES.find((s) => s.id === r.id)!.name}</b>
                    </td>
                    <td className="num">{r.units}</td>
                    <td className="num">
                      {r.s.hits} of {QUESTIONS.length}
                    </td>
                    <td className="num">{r.s.mrr.toFixed(2)}</td>
                    <td className="num">{Math.round(r.s.words)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">
            Hit@k: the share of questions whose answer is in the first k passages. MRR (mean reciprocal rank): 1 when
            the answer comes first, 0.5 when second, and so on, averaged. Words sent is the cost side: the prompt grows
            with it.
          </p>
          <details>
            <summary className="small">Where each question’s answer ranked</summary>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Question</th>
                    {results.map((r) => (
                      <th key={r.id} className="num">
                        {STRATEGIES.find((s) => s.id === r.id)!.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {QUESTIONS.map((q, j) => (
                    <tr key={q.q}>
                      <td className="small" title={q.answer}>
                        {q.q}
                      </td>
                      {results.map((r) => {
                        const rank = r.s.ranks[j];
                        return (
                          <td key={r.id} className="num">
                            {rank === null ? 'cut' : `#${rank}`}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">
              “cut” means no passage holds the whole answer sentence: a fixed-size cut fell through it.
            </p>
          </details>
          <p className="small muted">
            Try this: with k at 1, compare fixed size against the sentence strategies, then add 10 words of overlap and
            watch fewer answers get cut. Raise k to 3 and see that every strategy improves, at the price of more words
            sent.
          </p>
        </>
      )}
      <h3>Choosing from the documents, the questions and the limits</h3>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>When</th>
              <th>Start with</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {GUIDE.map(([when, use, why]) => (
              <tr key={when}>
                <td>{when}</td>
                <td>
                  <b>{use}</b>
                </td>
                <td className="small">{why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">
        Then check the limits. A chunk must fit the embedding model’s context length, or its end is never read (see the
        next section). The top k chunks must fit the prompt, together with the question and instructions. Smaller chunks
        mean more vectors to store and search. A common start for prose is 200 to 500 tokens with 10 to 20% overlap;
        treat that as the first thing to test, not the answer.
      </p>
    </section>
  );
}

/** Scenario, strategy, reason: the choices an exam question or a real project usually turns on. */
const GUIDE: [string, string, string][] = [
  [
    'Documents with clear headings: policies, manuals, wiki pages, markdown or HTML',
    'By section, capped in size',
    'The author already grouped each topic. Keep the heading on the chunk so it carries its context.',
  ],
  [
    'Long prose with no structure: transcripts, articles, emails',
    'Fixed size or recursive splitting, with 10 to 20% overlap',
    'Simple and predictable. Overlap keeps a sentence that crosses a cut whole in at least one chunk.',
  ],
  [
    'Prose whose topic drifts without headings',
    'Semantic chunking',
    'Cuts where the meaning changes, not at a word count. It costs an embedding per sentence at ingestion.',
  ],
  [
    'Questions about one small fact that needs its surroundings to make sense',
    'Parent-child (small to big) or sentence windows',
    'A small unit matches the question precisely; the larger context it returns lets the model answer properly.',
  ],
  [
    'Answers cut off at chunk edges',
    'More overlap, larger chunks, or splitting on structure',
    'The answer was never whole in any chunk, so no retriever could find it.',
  ],
  [
    'Chunks match too many questions loosely',
    'Smaller chunks',
    'A long chunk’s vector averages several topics, so it is a weak match for each.',
  ],
  [
    'Tables, FAQs and code',
    'Keep each table, question and answer pair, or function whole',
    'Cutting through them separates a value from its header, an answer from its question, a body from its name.',
  ],
  [
    'Questions that need many sections at once (“list everything about…”)',
    'Not a chunking fix: retrieve more, add document summaries, or read every section',
    'Top-k retrieval returns a few passages; see RAG, CAG and reading everything compared below.',
  ],
];
