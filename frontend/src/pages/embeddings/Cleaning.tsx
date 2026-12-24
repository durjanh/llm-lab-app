import { useMemo, useRef, useState } from 'react';
import { Embedder } from '@/lib/embedder';
import { FILTERS, PAGES, chunkWords, clean, mentions, taggedChunks, wordCount, type Filter } from './cleanText';
import { useEmbedderRun } from './useEmbedderRun';

/* Text extracted from a PDF, cleaned filter by filter; then the chunk each question retrieves, raw and cleaned. */

const SIZE = 25; // words a chunk, the same for raw and cleaned text
export const CHECKS = [
  'How long does a refund take?',
  'My kettle broke after three months. What are my options?',
  'Do I get my delivery charge back?',
];
const RAW = clean(PAGES, new Set()).text;
const ALL_NOISE = new Set(clean(PAGES, new Set(FILTERS.map((f) => f.id))).removed.map((r) => r.line));
const RAW_CHUNKS = taggedChunks(PAGES, SIZE, ALL_NOISE);

type Check = { raw: { text: string; noise: number }; clean: string };

/** The best chunk for each question, by meaning. */
async function best<T>(chunks: T[], text: (c: T) => string, qv: number[][]): Promise<T[]> {
  const cv: number[][] = await Embedder.embed(chunks.map(text));
  return qv.map((q) => {
    let top = 0;
    cv.forEach((v, i) => {
      if (Embedder.cosine(q, v) > Embedder.cosine(q, cv[top])) top = i;
    });
    return chunks[top];
  });
}

export default function Cleaning() {
  const [on, setOn] = useState<Set<Filter>>(new Set(FILTERS.map((f) => f.id)));
  const [checks, setChecks] = useState<Check[] | null>(null);
  const { busy, error, run } = useEmbedderRun();
  const result = useMemo(() => clean(PAGES, on), [on]);
  const current = useRef(result.text);
  current.current = result.text;
  const rawWords = wordCount(RAW),
    cleanWords = wordCount(result.text);

  function toggle(id: Filter) {
    const next = new Set(on);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOn(next);
    setChecks(null); // the old search was for other filters
  }

  const search = () =>
    run(async (alive) => {
      const qv: number[][] = await Embedder.embed(CHECKS);
      const text = result.text;
      const raw = await best(RAW_CHUNKS, (c) => c.text, qv);
      const cleaned = await best(chunkWords(text, SIZE), (c) => c, qv);
      // Filters changed while it ran: this search is for text no longer shown.
      if (alive() && current.current === text) setChecks(raw.map((r, j) => ({ raw: r, clean: cleaned[j] })));
    });

  return (
    <section className="card" id="cleaning" style={{ marginTop: '18px' }}>
      <h2 style={{ marginTop: 0 }}>Filtering what does not belong</h2>
      <p>
        Text pulled from a PDF or a web page carries more than the author wrote: headers and footers on every page, page
        numbers, navigation, cookie banners, and words split across lines. Every one of them is chunked, embedded,
        stored and sometimes retrieved in place of a real answer. Here is a three-page returns policy saved from a
        website, as a text extractor returns it. Turn the filters on and off.
      </p>
      <div className="clean-filters">
        {FILTERS.map((f) => (
          <label key={f.id} className="small">
            <input type="checkbox" checked={on.has(f.id)} onChange={() => toggle(f.id)} /> <b>{f.name}</b>: {f.why}
          </label>
        ))}
      </div>
      <div className="grid2" style={{ marginTop: '10px' }}>
        <div>
          <h3 style={{ marginTop: 0 }}>Removed ({result.removed.length} lines)</h3>
          <ul className="small clean-removed">
            {result.removed.map((r, i) => (
              <li key={i}>
                <s>{r.line}</s>{' '}
                <span className="muted">· {FILTERS.find((f) => f.id === r.why)!.name.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 style={{ marginTop: 0 }}>What gets chunked</h3>
          <pre className="clean-text small">{result.text}</pre>
        </div>
      </div>
      <p className="small">
        {cleanWords < rawWords
          ? `The raw text has ${rawWords} words; cleaned, ${cleanWords}. ${Math.round((100 * (rawWords - cleanWords)) / rawWords)}% of what would have been embedded and stored was noise.`
          : `With no filter on, all ${rawWords} words are chunked, noise included.`}
      </p>
      <div className="row">
        <button className="btn primary" disabled={!!busy} onClick={() => void search()}>
          {Embedder.isReady() ? 'Search raw and cleaned' : `Load MiniLM (${Embedder.sizeMB} MB) and search`}
        </button>{' '}
        <span className="small muted" role="status">
          {busy}
        </span>
      </div>
      {error && <p className="small err">The search failed: {error}</p>}
      {checks && (
        <div className="table-wrap" style={{ marginTop: '10px' }}>
          <table className="t">
            <thead>
              <tr>
                <th>Question</th>
                <th>Raw: the chunk retrieved</th>
                <th>Cleaned: the chunk retrieved</th>
              </tr>
            </thead>
            <tbody>
              {CHECKS.map((q, j) => (
                <tr key={q}>
                  <td className="small">{q}</td>
                  <td className="small">
                    {checks[j].raw.text}{' '}
                    <b>
                      ({checks[j].raw.noise} of {wordCount(checks[j].raw.text)} words are noise)
                    </b>
                  </td>
                  <td className="small">{checks[j].clean}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small">
        Every noise word in a retrieved chunk is a word of the prompt spent on nothing, and a chunk that is mostly
        header can be cited as a source. Words split across lines hurt keyword search: “refund” appears{' '}
        {mentions(RAW, 'refund')} times in the raw text and {mentions(result.text, 'refund')} times as it is now, and
        the sentence that says a refund takes 14 days is the one whose “re- fund” is split.
      </p>
      <p className="small">
        Clean before chunking, and keep the rules with the pipeline so every new document gets the same treatment. When
        a source cannot be cleaned (scanned pages, text that is mostly boilerplate), leave it out: retrieval is only as
        good as what was indexed. Text that must not reach the model, such as personal data, is masked or removed at
        this step too.
      </p>
    </section>
  );
}
