import { useState } from 'react';
import { Embedder } from '@/lib/embedder';
import { useEmbedderRun } from './useEmbedderRun';

/* An embedding model reads only so many tokens and drops the rest without an error. One answer sentence is placed at
   the start or the end of a growing passage; the passage's similarity to the question shows dilution, and comparing
   its vector with the same passage without the answer shows the point where the end is no longer read. */

export const QUESTION = 'How long does a refund take after I send something back?';
export const ANSWER = 'Once the warehouse has checked a returned item, we pay the refund within 14 days.';
const FILLER = [
  'Northwind opened its first shop in Leeds in 1998 and now has forty stores across the country.',
  'Most stores open from nine in the morning until six in the evening, and until eight on Thursdays.',
  'The company employs about two thousand people in its shops, offices and distribution centres.',
  'Our head office moved to a new building beside the canal in 2019.',
  'Every store has a customer service desk near the main entrance.',
  'We publish a sustainability report each spring that describes our packaging and energy use.',
  'Staff receive training in product knowledge during their first month.',
  'The online shop launched in 2006 and now takes more than half of all orders.',
  'Our catalogue lists furniture, kitchen appliances, electronics, clothing and garden equipment.',
  'Local stores run free workshops on home repairs on the first Saturday of each month.',
  'The loyalty scheme gives members early access to seasonal sales.',
  'Car parks at our larger stores have charging points for electric vehicles.',
];
export const LENGTHS = [0, 100, 200, 300, 400, 450, 500];

/** About `n` words of unrelated text about the company, whole sentences only. */
export function filler(n: number): string {
  const out: string[] = [];
  let words = 0;
  for (let i = 0; words < n; i++) {
    const s = FILLER[i % FILLER.length];
    out.push(s);
    words += s.split(' ').length;
  }
  return out.join(' ');
}

type Row = { words: number; first: number; last: number; read: boolean };

/** One row per length: similarity with the answer first, with it last, and whether the last one was read at all. */
async function measure(): Promise<Row[]> {
  const fills = LENGTHS.map(filler);
  const texts = fills.flatMap((f) => (f ? [`${ANSWER} ${f}`, `${f} ${ANSWER}`, f] : [ANSWER]));
  const [q] = await Embedder.embed([QUESTION]);
  const v: number[][] = await Embedder.embed(texts);
  const at = new Map(texts.map((t, i) => [t, v[i]]));
  return fills.map((f, i) => {
    if (!f) {
      const s = Embedder.cosine(q, at.get(ANSWER)!);
      return { words: LENGTHS[i], first: s, last: s, read: true };
    }
    const last = at.get(`${f} ${ANSWER}`)!;
    return {
      words: f.split(' ').length,
      first: Embedder.cosine(q, at.get(`${ANSWER} ${f}`)!),
      last: Embedder.cosine(q, last),
      // Adding a sentence the model reads always moves the vector; an identical vector means it was cut off.
      read: Embedder.cosine(last, at.get(f)!) < 0.99999,
    };
  });
}

export default function ContextLength() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const { busy, error, run } = useEmbedderRun();
  const measureAll = () =>
    run(async (alive) => {
      const r = await measure();
      if (alive()) setRows(r);
    });

  const cut = rows?.find((r) => !r.read);
  return (
    <section className="card" id="context-length" style={{ marginTop: '18px' }}>
      <h2 style={{ marginTop: 0 }}>An embedding model’s context length</h2>
      <p>
        An embedding model reads a fixed number of tokens, its context length, and ignores the rest without any error or
        warning. Below, the answer to “{QUESTION}” is placed at the start or at the end of a passage padded with
        unrelated text about the company, and each passage is compared with the question.
      </p>
      <div className="row">
        <button className="btn primary" disabled={!!busy} onClick={() => void measureAll()}>
          {Embedder.isReady() ? 'Measure' : `Load MiniLM (${Embedder.sizeMB} MB) and measure`}
        </button>{' '}
        <span className="small muted" role="status">
          {busy}
        </span>
      </div>
      {error && <p className="small err">The measurement failed: {error}</p>}
      {rows && (
        <>
          <div className="table-wrap" style={{ marginTop: '10px' }}>
            <table className="t">
              <thead>
                <tr>
                  <th className="num">Other words in the passage</th>
                  <th className="num">Answer first: similarity</th>
                  <th className="num">Answer last: similarity</th>
                  <th>Answer last: read?</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.words} className={r.read ? undefined : 'below'}>
                    <td className="num">{r.words}</td>
                    <td className="num">{r.first.toFixed(2)}</td>
                    <td className="num">{r.last.toFixed(2)}</td>
                    <td>{r.read ? 'Yes' : 'No: cut off, the vector is the same as without it'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small">
            {cut
              ? `With about ${cut.words} other words in front, the answer falls past MiniLM’s limit here (512 word pieces, a little over 400 words of plain English like this), so that passage could never be found by this question. `
              : 'Every answer was read: the passages are inside the limit. '}
            The answer-first column shows the second effect: even when the answer is read, one vector for a long passage
            is an average of everything in it, so the match weakens as unrelated text grows.
          </p>
        </>
      )}
      <h3>Choosing a context length</h3>
      <ul className="small">
        <li>
          <b>Fit the chunks to the model, or the model to the chunks.</b> Measure your documents in the model’s own
          tokens, not words or characters, and keep every chunk below the limit. A 1,000-token section sent to a
          512-token model loses its second half.
        </li>
        <li>
          <b>Look at the sources and the questions.</b> Short, separate facts (FAQs, product data) suit a short limit
          and small chunks. Long passages that must stay whole to make sense (contract clauses, procedures) need a
          longer limit, or a parent-child design that matches small pieces and sends the whole.
        </li>
        <li>
          <b>Longer is not free.</b> A longer context costs more compute per embedding, and a vector for a long passage
          blurs its topics. Queries are short, so the limit matters for documents, not questions.
        </li>
        <li>
          <b>Know your model’s numbers.</b> MiniLM was trained on 256 word pieces, and the sentence-transformers library
          cuts it there; the browser library here cuts at 512. BGE-large-en reads 512 tokens and GTE-large-en reads
          8,192; Databricks serves both through its Foundation Model APIs. Changing models means re-embedding
          everything, because vectors only compare within one model.
        </li>
      </ul>
    </section>
  );
}
