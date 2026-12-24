/* Five ways to cut one document into retrievable passages, and the retrieval measures that compare them. Pure
   functions: the page embeds the texts each strategy asks for, then ranks and scores here, so the same arithmetic
   runs in tests without a model. */

export type Section = { title: string; sentences: string[] };

/**
 * One retrievable unit. `match` is the text that is embedded and compared with the question; `context` is what is
 * sent to the model when it wins. They differ for parent-child (match a sentence, send its section) and sentence
 * windows (match a sentence, send it with its neighbours). Units with the same `group` send the same context, so only
 * the best of them is kept.
 */
export type Unit = { match: string; context: string; group: string };

export type Strategy = 'fixed' | 'section' | 'semantic' | 'window' | 'parent';

export const STRATEGIES: { id: Strategy; name: string; how: string }[] = [
  {
    id: 'fixed',
    name: 'Fixed size',
    how: 'Every N words, with some overlap, wherever the cut falls. The same text is matched and sent.',
  },
  { id: 'section', name: 'By section', how: 'One chunk per heading, with the heading kept at its start.' },
  {
    id: 'semantic',
    name: 'Semantic',
    how: 'Sentences in order, cut where the next sentence’s meaning moves away from the last (the lowest third of neighbour similarities), at most six sentences.',
  },
  {
    id: 'window',
    name: 'Sentence window',
    how: 'Each sentence is matched on its own, and sent with the sentence before and after it.',
  },
  {
    id: 'parent',
    name: 'Parent-child',
    how: 'Each sentence (the child) is matched on its own, and its whole section (the parent) is sent.',
  },
];

/** Splits markdown into sections under `## ` headings, and each section's text into sentences. */
export function parseDoc(md: string): Section[] {
  const out: Section[] = [];
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) out.push({ title: line.slice(3).trim(), sentences: [] });
    else if (line.trim() && out.length) out[out.length - 1].sentences.push(...sentences(line));
  }
  return out;
}

/** Sentences end at . ! or ? followed by a space; amounts such as £4.95 stay whole. */
export const sentences = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** The words of a text, split at white space. */
export const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);

/** Fixed-size chunks over the whole document, headings included, cut every `size` words with `overlap` words shared. */
export function fixedUnits(sections: Section[], size: number, overlap: number): Unit[] {
  const words = sections.flatMap((s) => [...wordsOf(s.title), ...s.sentences.flatMap(wordsOf)]);
  const step = Math.max(1, size - overlap);
  const out: Unit[] = [];
  for (let start = 0; start < words.length; start += step) {
    const text = words.slice(start, start + size).join(' ');
    out.push({ match: text, context: text, group: `f${start}` });
    if (start + size >= words.length) break;
  }
  return out;
}

const sectionText = (s: Section) => `${s.title}. ${s.sentences.join(' ')}`;

export const sectionUnits = (sections: Section[]): Unit[] =>
  sections.map((s, i) => ({ match: sectionText(s), context: sectionText(s), group: `s${i}` }));

/** Every sentence in order, with its section's index, for the strategies that work sentence by sentence. */
export const allSentences = (sections: Section[]) =>
  sections.flatMap((s, si) => s.sentences.map((text, i) => ({ text, si, i })));

/**
 * Semantic chunks: walk the sentences in order and start a new chunk where a sentence's similarity to the one before
 * falls in the lowest third of all neighbour similarities, or when a chunk reaches `max` sentences. `sims[i]` is the
 * similarity between sentence i and sentence i + 1.
 */
export function semanticUnits(sections: Section[], sims: number[], max = 6): Unit[] {
  const sents = allSentences(sections);
  const sorted = [...sims].sort((a, b) => a - b);
  const cut = sorted[Math.floor(sorted.length / 3)] ?? -Infinity;
  const out: Unit[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur.join(' ');
    out.push({ match: text, context: text, group: `m${out.length}` });
    cur = [];
  };
  sents.forEach((s, i) => {
    cur.push(s.text);
    if (i < sims.length && (sims[i] < cut || cur.length >= max)) flush();
  });
  flush();
  return out;
}

/** Sentence windows: match one sentence, send it with up to `n` neighbours either side from the same section. */
export function windowUnits(sections: Section[], n = 1): Unit[] {
  return sections.flatMap((s, si) =>
    s.sentences.map((text, i) => ({
      match: text,
      context: s.sentences.slice(Math.max(0, i - n), i + n + 1).join(' '),
      group: `w${si}.${i}`,
    })),
  );
}

/** Parent-child: match each sentence, send its whole section; children of one section share a group. */
export const parentUnits = (sections: Section[]): Unit[] =>
  sections.flatMap((s, si) => s.sentences.map((text) => ({ match: text, context: sectionText(s), group: `s${si}` })));

/** The passages sent to the model, best first: units ranked by score, keeping only the best unit of each group. */
export function rankPassages(units: Unit[], scores: number[]): string[] {
  const order = units.map((u, i) => i).sort((a, b) => scores[b] - scores[a]);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const i of order) {
    if (seen.has(units[i].group)) continue;
    seen.add(units[i].group);
    out.push(units[i].context);
  }
  return out;
}

export type Question = { q: string; answer: string };
export type Score = {
  hits: number; // questions whose answer sentence is whole in one of the top k passages
  mrr: number; // mean of 1 / rank of the first passage holding the whole answer, 0 when none does
  words: number; // average words sent to the model for the top k passages
  ranks: (number | null)[]; // per question: the rank of the first passage with the answer, null if none
};

/** Scores one strategy: `ranked[j]` holds the passages for question j, best first. */
export function score(questions: Question[], ranked: string[][], k: number): Score {
  const ranks = questions.map((q, j) => {
    const r = ranked[j].findIndex((p) => p.includes(q.answer));
    return r < 0 ? null : r + 1;
  });
  const n = Math.max(1, questions.length);
  return {
    hits: ranks.filter((r) => r !== null && r <= k).length,
    mrr: ranks.reduce<number>((a, r) => a + (r ? 1 / r : 0), 0) / n,
    words: ranked.reduce((a, ps) => a + ps.slice(0, k).reduce((b, p) => b + wordsOf(p).length, 0), 0) / n,
    ranks,
  };
}

/** True for the strategy with the most hits; none leads when every strategy answered nothing. */
export const leads = (hits: number, all: number[]): boolean => hits > 0 && hits === Math.max(...all);
