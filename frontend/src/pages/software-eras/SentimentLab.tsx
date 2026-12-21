import { useMemo, useState } from 'react';
import { errorText, usd } from '@/lib/format';
import { isLocalModel, modelLabel } from '@/lib/models';
import { softwareErasService, type PromptRun } from '@/services/softwareErasService';
import {
  buildPrompt,
  byRules,
  byWeights,
  INSTRUCTION,
  NEGATIVE_WORDS,
  POSITIVE_WORDS,
  score,
  SHOTS,
  strongest,
  TEST,
  TRAINING,
  train,
  words,
} from './sentiment';

/* One job, three programs. The rules and the training run here as you change them; the prompt runs when asked,
   because each review is a paid call. */

const KINDS = ['plain', 'negated', 'sarcastic', 'mixed'] as const;
const REVIEWS = TEST.map((r) => r.text);
const say = (p: boolean | null | undefined) =>
  p === undefined ? '–' : p === null ? 'no answer' : p ? 'positive' : 'negative';

/** The loss after each pass over the examples, falling as the weights are learned. */
function Loss({ loss }: { loss: number[] }) {
  const top = Math.max(...loss);
  const path = loss.map((l, i) => `${(i / (loss.length - 1)) * 198 + 1},${47 - (l / top) * 44}`).join(' ');
  return (
    <figure className="se-loss">
      <svg
        viewBox="0 0 200 48"
        role="img"
        aria-label={`Loss falls from ${top.toFixed(2)} to ${loss.at(-1)!.toFixed(2)}`}
      >
        <polyline points={path} fill="none" stroke="var(--brand)" strokeWidth="2" />
      </svg>
      <figcaption className="small muted">
        Loss over {loss.length} passes: {top.toFixed(2)} to {loss.at(-1)!.toFixed(2)}
      </figcaption>
    </figure>
  );
}

function Score({ answers }: { answers: (boolean | null)[] | null }) {
  const [right, of] = score(answers ?? [], TEST);
  return (
    <p className="se-score">
      {answers ? (
        <>
          <b>{right}</b> of {of} right
        </>
      ) : (
        <span className="muted">not run yet</span>
      )}
    </p>
  );
}

interface Props {
  models: string[];
  model: string;
  onModel: (m: string) => void;
}

export function SentimentLab({ models, model, onModel }: Props) {
  const [good, setGood] = useState(POSITIVE_WORDS);
  const [bad, setBad] = useState(NEGATIVE_WORDS);
  const [count, setCount] = useState(TRAINING.length);
  const [instruction, setInstruction] = useState(INSTRUCTION);
  const [shots, setShots] = useState(0);
  const [runs, setRuns] = useState<(PromptRun & { shots: number; prompt: string })[]>([]);
  const [own, setOwn] = useState('');
  const [ownAnswer, setOwnAnswer] = useState<{ text: string; positive: boolean | null } | null>(null);
  const [busy, setBusy] = useState<'' | 'all' | 'own'>('');
  const [error, setError] = useState('');

  const lists = useMemo(() => [new Set(words(good)), new Set(words(bad))] as const, [good, bad]);
  const weights = useMemo(() => train(TRAINING.slice(0, count)), [count]);
  const rules = (t: string) => byRules(t, lists[0], lists[1]).positive;
  const learned = (t: string) => byWeights(t, weights) >= 0.5;
  const prompt = buildPrompt(instruction, shots);
  const last = runs.at(-1);
  const byRule = useMemo(() => REVIEWS.map((t) => byRules(t, lists[0], lists[1]).positive), [lists]);
  const byWeight = useMemo(() => REVIEWS.map((t) => byWeights(t, weights) >= 0.5), [weights]);
  const answers = { rules: byRule, weights: byWeight, prompt: last ? last.results.map((r) => r.positive) : null };
  const pushed = useMemo(() => strongest(weights), [weights]);

  async function ask(which: 'all' | 'own') {
    setBusy(which);
    setError('');
    try {
      const text = own.trim();
      const run = await softwareErasService.classify(prompt, which === 'all' ? REVIEWS : [text], model);
      if (which === 'all') setRuns((r) => [...r, { ...run, shots, prompt }]);
      else setOwnAnswer({ text, positive: run.results[0].positive });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <div className="se-three">
        <section className="card">
          <h3>1.0: you write the rules</h3>
          <p className="small">
            Count the good words, take away the bad ones, and call it positive at zero or above. Change the lists and
            the score follows.
          </p>
          <label className="small">
            Good words
            <textarea rows={3} value={good} onChange={(e) => setGood(e.target.value)} />
          </label>
          <label className="small">
            Bad words
            <textarea rows={3} value={bad} onChange={(e) => setBad(e.target.value)} />
          </label>
          <Score answers={answers.rules} />
        </section>

        <section className="card">
          <h3>2.0: examples write the weights</h3>
          <p className="small">
            The same idea, a number for every word, but learned from labelled reviews by logistic regression, here in
            your browser. You change it by changing the examples.
          </p>
          <label className="small">
            Labelled examples: {count}
            <input
              type="range"
              min={4}
              max={TRAINING.length}
              step={4}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            />
          </label>
          <Loss loss={weights.loss} />
          <p className="small">
            {weights.words.size} weights learned. Most positive:{' '}
            {pushed.positive
              .slice(0, 5)
              .map(([w]) => w)
              .join(', ')}
            . Most negative:{' '}
            {pushed.negative
              .slice(0, 5)
              .map(([w]) => w)
              .join(', ')}
            .
          </p>
          <Score answers={answers.weights} />
        </section>

        <section className="card">
          <h3>3.0: the program is a prompt</h3>
          <label className="small">
            Instruction
            <textarea rows={4} maxLength={3000} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
          </label>
          <div className="se-row">
            <label className="small">
              Examples in the prompt{' '}
              <select value={shots} onChange={(e) => setShots(Number(e.target.value))}>
                <option value={0}>none (zero-shot)</option>
                {SHOTS.map((_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1} ({i ? 'few-shot' : 'one-shot'})
                  </option>
                ))}
              </select>
            </label>
            {models.length > 0 && (
              <label className="small">
                Model{' '}
                <select value={model} onChange={(e) => onModel(e.target.value)}>
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {modelLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <details className="small">
            <summary>The whole program</summary>
            <pre>{prompt}</pre>
          </details>
          <div className="se-row">
            <button
              className="btn primary"
              onClick={() => void ask('all')}
              disabled={!!busy || !model || !instruction.trim()}
            >
              {busy === 'all' ? 'Running…' : 'Run the prompt'}
            </button>
            <span className="small muted">
              {model
                ? `${TEST.length} ${isLocalModel(model) ? 'free' : 'paid'} calls, one per review`
                : 'Needs the backend and a model'}
            </span>
          </div>
          <p className="small muted">
            Examples cost tokens on every call, so add them when the instruction alone is not enough: an odd format, a
            fine distinction, or a small model. Run it without, then with, and compare.
          </p>
          {error && <p className="se-bad small">{error}</p>}
          <Score answers={answers.prompt} />
          {last && (last.prompt !== prompt || last.model !== model) && (
            <p className="small muted">This is from the last run. You have changed the program since: run it again.</p>
          )}
          {runs.length > 0 && (
            <ol className="small se-runs">
              {runs.map((r, i) => (
                <li key={i}>
                  {r.shots} example{r.shots === 1 ? '' : 's'}, {modelLabel(r.model)}:{' '}
                  {
                    score(
                      r.results.map((x) => x.positive),
                      TEST,
                    )[0]
                  }{' '}
                  right, {usd(r.cost_usd)}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="card">
        <h3>Where each goes wrong</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Kind of review</th>
                <th>1.0 rules</th>
                <th>2.0 weights</th>
                <th>3.0 prompt</th>
              </tr>
            </thead>
            <tbody>
              {KINDS.map((k) => (
                <tr key={k}>
                  <td>{k}</td>
                  {[answers.rules, answers.weights, answers.prompt].map((a, i) => (
                    <td key={i}>{a ? score(a, TEST, k).join(' of ') : '–'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details>
          <summary>All {TEST.length} reviews</summary>
          <div className="table-wrap">
            <table className="small">
              <thead>
                <tr>
                  <th>Review</th>
                  <th>Right answer</th>
                  <th>1.0</th>
                  <th>2.0</th>
                  <th>3.0</th>
                </tr>
              </thead>
              <tbody>
                {TEST.map((r, i) => (
                  <tr key={r.text}>
                    <td>{r.text}</td>
                    <td>{say(r.positive)}</td>
                    {[answers.rules[i], answers.weights[i], answers.prompt?.[i]].map((a, j) => (
                      <td key={j} className={a === undefined ? '' : a === r.positive ? 'se-good' : 'se-bad'}>
                        {a === undefined ? '' : a === r.positive ? '✓ ' : '✗ '}
                        {j === 2 && last?.results[i].error ? last.results[i].error : say(a)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <p className="small muted">
          The reviews are invented for this page. Half are ordinary; half were written to be hard, so the scores show
          how the three differ, not how well each does on real reviews. With {TRAINING.length} examples the weights have
          seen little: real classifiers learn from thousands.
        </p>
        <div className="se-row">
          <input
            className="se-own"
            aria-label="Your own review"
            placeholder="Try a review of your own"
            maxLength={400}
            value={own}
            onChange={(e) => setOwn(e.target.value)}
          />
          <button className="btn" onClick={() => void ask('own')} disabled={!!busy || !own.trim() || !model}>
            {busy === 'own' ? 'Asking…' : 'Ask the prompt'}
          </button>
        </div>
        {own.trim() && (
          <p className="small" role="status">
            1.0 says <b>{say(rules(own))}</b>, 2.0 says <b>{say(learned(own))}</b>
            {ownAnswer?.text === own.trim() && (
              <>
                , 3.0 says <b>{say(ownAnswer.positive)}</b>
              </>
            )}
            .
          </p>
        )}
      </section>
    </>
  );
}
