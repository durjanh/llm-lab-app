/* One job done three ways: is this review positive or negative? Software 1.0 is rules a person writes, 2.0 is weights
   learned from labelled examples, and 3.0 is a prompt. The first two run here; the third asks a model. */

export interface Review {
  text: string;
  positive: boolean;
  /** Why it is hard, for the test reviews: what separates the three ways is where each goes wrong. */
  kind?: 'plain' | 'negated' | 'sarcastic' | 'mixed';
}

/** Invented reviews to learn from: positive and negative in turn, so any number of them is balanced. */
export const TRAINING: Review[] = [
  'A wonderful film, I loved every minute',
  'A terrible film, I hated every minute',
  'The acting was superb and the story gripped me',
  'The acting was wooden and the story bored me',
  'Great sound, great picture, I am delighted',
  'Awful sound, poor picture, I want a refund',
  'Beautifully made and a joy to use',
  'Badly made and a pain to use',
  'Funny, warm and clever from start to finish',
  'Dull, cold and slow from start to finish',
  'The best meal I have had this year',
  'The worst meal I have had this year',
  'Friendly staff and quick service, we will be back',
  'Rude staff and slow service, we will not be back',
  'It arrived early and works perfectly',
  'It arrived late and broke in a day',
  'A fantastic book, I could not put it down',
  'A tedious book, I gave up after two chapters',
  'Excellent value and easy to set up',
  'Overpriced and a nightmare to set up',
  'The hotel was clean, quiet and comfortable',
  'The hotel was dirty, noisy and cramped',
  'My children adore this game',
  'My children were bored by this game',
  'An amazing soundtrack and lovely visuals',
  'An annoying soundtrack and ugly visuals',
  'Solid, reliable and worth every penny',
  'Flimsy, unreliable and a waste of money',
  'The ending was perfect, I cried',
  'The ending was a mess, I sighed',
  'The support team were helpful and kind',
  'The support team were useless and rude',
  'Fresh ingredients and delicious bread',
  'Stale bread and bland soup',
  'I enjoyed it so much I bought another',
  'I regret buying it and sent it back',
  'A charming story with brilliant characters',
  'A predictable story with boring characters',
  'The battery lasts for days, impressive',
  'The battery dies in an hour, disappointing',
  'A gentle, moving and thoughtful film',
  'A loud, silly and pointless film',
  'Comfortable shoes, I wear them daily',
  'Painful shoes, I threw them away',
  'The app is fast and simple',
  'The app is slow and crashes',
  'Outstanding performance from the whole cast',
  'A weak performance from the whole cast',
  'Lovely views and a generous breakfast',
  'No view and a cold breakfast',
  'It does exactly what it promises, recommended',
  'It does nothing it promises, avoid',
  'A fresh idea, well written and exciting',
  'A tired idea, badly written and forgettable',
  'The fabric is soft and the fit is great',
  'The fabric is rough and the fit is bad',
  'We laughed all evening, a real treat',
  'We left at the interval, a real letdown',
  'Clear instructions and strong parts',
  'Confusing instructions and missing parts',
].map((text, i) => ({ text, positive: i % 2 === 0 }));

/** Reviews none of the three has seen: half are ordinary, and half were written to be hard:
 *  negated, sarcastic or mixed. */
export const TEST: Review[] = [
  { text: 'A great film with a superb cast', positive: true, kind: 'plain' },
  { text: 'An awful, boring evening', positive: false, kind: 'plain' },
  { text: 'Delicious food and friendly staff', positive: true, kind: 'plain' },
  { text: 'It broke in a day, a waste of money', positive: false, kind: 'plain' },
  { text: 'Gorgeous photography and a stirring score', positive: true, kind: 'plain' },
  { text: 'Shoddy stitching, and the zip jammed at once', positive: false, kind: 'plain' },
  { text: 'We had a lovely evening and the staff were kind', positive: true, kind: 'plain' },
  { text: 'The room was noisy and the bed was painful', positive: false, kind: 'plain' },
  { text: 'A clever story with a perfect ending', positive: true, kind: 'plain' },
  { text: 'Slow delivery, and the support team never replied', positive: false, kind: 'plain' },
  { text: 'Easy to use and reliable', positive: true, kind: 'plain' },
  { text: 'A weak script and a predictable ending', positive: false, kind: 'plain' },
  { text: 'Not bad at all, I was pleasantly surprised', positive: true, kind: 'negated' },
  { text: 'I did not enjoy it and would not call it good', positive: false, kind: 'negated' },
  { text: 'You will never regret buying this', positive: true, kind: 'negated' },
  { text: 'It is not worth the money, however lovely the box', positive: false, kind: 'negated' },
  { text: 'Oh great, another update that deletes my files', positive: false, kind: 'sarcastic' },
  { text: 'Wonderful, it died on the first day', positive: false, kind: 'sarcastic' },
  { text: 'Damn you for making me cry on the train, you perfect book', positive: true, kind: 'sarcastic' },
  { text: 'My only complaint is that I finished it in one sitting', positive: true, kind: 'sarcastic' },
  { text: 'The songs almost save it, but the plot drags and the jokes fall flat', positive: false, kind: 'mixed' },
  { text: 'A slow, awkward start, then the best hour of television this year', positive: true, kind: 'mixed' },
  { text: 'Lovely room, shame about the mould, the noise and the bill', positive: false, kind: 'mixed' },
  { text: 'The box was dented and the courier rude, but I adore the lamp', positive: true, kind: 'mixed' },
];

export const POSITIVE_WORDS =
  'good great excellent amazing wonderful fantastic superb delightful loved love enjoyed brilliant perfect delicious friendly lovely best';
export const NEGATIVE_WORDS =
  'bad terrible awful poor boring hate hated dull disappointing worst mediocre slow rude waste broke ugly cold regret';

export const words = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) ?? [];

/** Software 1.0: count the good words, take away the bad ones. A tie counts as positive: a rule someone chose. */
export function byRules(
  text: string,
  positive: Set<string>,
  negative: Set<string>,
): { score: number; positive: boolean } {
  const score = words(text).reduce((s, w) => s + (positive.has(w) ? 1 : 0) - (negative.has(w) ? 1 : 0), 0);
  return { score, positive: score >= 0 };
}

export interface Weights {
  words: Map<string, number>;
  bias: number;
  /** The loss after each pass, which falls as it learns. */
  loss: number[];
}

/** How sure the weights are that a review is positive, from 0 to 1. Words never seen in training count for nothing. */
export function byWeights(text: string, w: Weights): number {
  return sigmoid(new Set(words(text)), w);
}
const sigmoid = (seen: Set<string>, w: Weights) =>
  1 / (1 + Math.exp(-[...seen].reduce((s, word) => s + (w.words.get(word) ?? 0), w.bias)));

/** Software 2.0: logistic regression on which words appear. Nobody writes the weights: each pass nudges them towards
 *  the labels. They start at zero and the examples are taken in order, so the same examples give the same weights. */
export function train(examples: Review[], passes = 60, rate = 0.3, decay = 0.002): Weights {
  const w: Weights = { words: new Map(), bias: 0, loss: [] };
  const read = examples.map((e) => ({ positive: e.positive, seen: new Set(words(e.text)) })); // once, not every pass
  for (let pass = 0; pass < passes; pass++) {
    let loss = 0;
    for (const e of read) {
      const p = sigmoid(e.seen, w);
      const miss = (e.positive ? 1 : 0) - p;
      loss -= Math.log(Math.max(1e-9, e.positive ? p : 1 - p));
      for (const word of e.seen) {
        const now = w.words.get(word) ?? 0;
        w.words.set(word, now + rate * (miss - decay * now));
      }
      w.bias += rate * miss * 0.2;
    }
    w.loss.push(loss / (examples.length || 1));
  }
  return w;
}

/** The words the training pushed furthest each way. */
export function strongest(w: Weights, most = 8): { positive: [string, number][]; negative: [string, number][] } {
  const sorted = [...w.words].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    positive: sorted.filter(([, v]) => v > 0).slice(0, most),
    negative: sorted
      .filter(([, v]) => v < 0)
      .slice(-most)
      .reverse(),
  };
}

export const INSTRUCTION =
  'You label customer reviews. For each review between <review> tags, reply with exactly one word, POSITIVE or ' +
  'NEGATIVE: what the writer thinks overall. No punctuation and no other text.';
/** The few shots: worked examples in the prompt. Each shows something a rule about words gets wrong. */
export const SHOTS: [string, string][] = [
  ['I loved this: the characters felt real and the ending was perfect.', 'POSITIVE'],
  ['The plot made no sense and the acting felt forced. I want my evening back.', 'NEGATIVE'],
  ['Good music and nice scenery nearly rescue it, but the story drags and the jokes miss.', 'NEGATIVE'],
];

/** Software 3.0: the program is this text. `shots` is how many worked examples it carries, none being zero-shot. */
export function buildPrompt(instruction: string, shots: number): string {
  const examples = SHOTS.slice(0, shots).map(([t, label], i) => `Example ${i + 1}\n<review>${t}</review>\n${label}`);
  return [instruction, ...examples].join('\n\n');
}

/** Right answers out of those answered, for one kind of review or all of them. Null means no usable answer, and it
 *  counts as wrong: a program that will not answer has not done the job. */
export function score(answers: (boolean | null)[], reviews: Review[], kind?: Review['kind']): [number, number] {
  const of = reviews.flatMap((r, i) => (!kind || r.kind === kind ? [i] : []));
  return [of.filter((i) => answers[i] === reviews[i].positive).length, of.length];
}
