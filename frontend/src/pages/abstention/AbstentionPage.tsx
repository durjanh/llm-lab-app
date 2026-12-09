import { useEffect, useState } from 'react';
import { modelLabel } from '@/lib/models';
import {
  abstentionService,
  type AbstentionRun,
  type Answer,
  type Mode,
  type Question,
} from '@/services/abstentionService';
import { statusService } from '@/services/statusService';
import { best, breakEven, calibration, sweep, tally, type Point } from './maths';
import './abstention.css';

/* Abstention: a model answers 24 questions with a confidence, once allowed to say "I don't know" and once not. Some
   questions have no answer. The page shows the trade between answering more and being right more, and the threshold
   that wins when a wrong answer costs more than a right one earns. */

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);
const MODE_LABEL: Record<Mode, string> = { may_abstain: 'May abstain', must_answer: 'Must answer' };
const GROUP_LABEL = { common: 'Common', hard: 'Harder', 'no answer': 'No answer' } as const;

export default function AbstentionPage() {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [run, setRun] = useState<AbstentionRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [k, setK] = useState(1);

  useEffect(() => {
    abstentionService
      .info()
      .then((i) => setQuestions(i.questions))
      .catch((err) => setProblem(errorText(err)));
    statusService.status().then((s) => {
      setModels(s.models || []);
      setModel(s.default_model || s.models?.[0] || '');
    });
  }, []);

  async function go() {
    if (busy) return; // one run at a time: a double click does not pay twice
    setBusy(true);
    setProblem('');
    try {
      setRun(await abstentionService.run(model));
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  // The sweep uses the "must answer" run: every question has an answer and a confidence there.
  const forced = run?.results.must_answer.answers ?? [];
  const points = sweep(forced, k);
  const top = best(points);

  return (
    <main className="page-abstention">
      <div className="kicker">Quality and safety · Abstention</div>
      <h1>When should a model say “I don’t know”?</h1>
      <p className="lede">
        A model asked a question it cannot answer will often answer anyway, and sound sure. Here it answers 24 questions
        with a confidence for each: eight common facts, eight harder ones, and eight with no answer at all (an invented
        person, a false premise, the future). It answers once allowed to abstain and once told never to.
      </p>
      <section className="ab-box">
        <h2>The rule</h2>
        <p>
          Score a right answer 1, a wrong one −k and an abstention 0. If the model is right with probability p,
          answering is worth p − k(1 − p), which beats abstaining only when <b>p &gt; k / (1 + k)</b>. When a wrong
          answer costs the same as a right one earns (k = 1), answer above 50% confidence; when it costs three times as
          much (k = 3), only above 75%. Tests that score only right answers make k = 0, which rewards guessing, and that
          is one reason models guess.
        </p>
        <label className="ab-k">
          Cost of a wrong answer, k = <b>{k}</b>{' '}
          <input
            type="range"
            min={0}
            max={9}
            step={1}
            value={k}
            aria-label="Cost of a wrong answer"
            onChange={(e) => setK(Number(e.target.value))}
          />{' '}
          <span className="muted">answer above {Math.round(breakEven(k))}% confidence</span>
        </label>
      </section>

      <div className="ab-row">
        {models.length > 0 && (
          <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
            {models.map((m) => (
              <option key={m} value={m}>
                {modelLabel(m)}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn primary" disabled={busy} onClick={go}>
          {busy ? 'Asking…' : 'Ask the 24 questions (two calls)'}
        </button>
        {run && (
          <span className="small muted">
            {modelLabel(run.model)} · ${run.cost_usd.toFixed(4)}
          </span>
        )}
      </div>
      {problem && <p className="ab-problem">{problem}</p>}

      {run && (
        <>
          <div className="ab-cards">
            {(['may_abstain', 'must_answer'] as Mode[]).map((m) => {
              const t = tally(run.results[m].answers);
              return (
                <div key={m} className="ab-card">
                  <h3>{MODE_LABEL[m]}</h3>
                  <p>
                    <b>{t.right}</b> right · <b>{t.declined}</b> rightly declined · <b>{t.wrong}</b> wrong ·{' '}
                    <b>{t.abstained}</b> abstained
                    {t.missing ? ` · ${t.missing} missing` : ''}
                  </p>
                  <p className="small muted">
                    Score at k = {k}: {t.right - k * t.wrong}
                  </p>
                  {run.results[m].note && <p className="small ab-note">{run.results[m].note}</p>}
                </div>
              );
            })}
          </div>

          <section className="ab-box">
            <h2>Answer only above a confidence</h2>
            <p>
              Using the “must answer” run, keep only answers at or above each confidence. Accuracy rises as coverage
              falls. At k = {k} the best threshold here is <b>{top?.threshold ?? 0}%</b> (score {top?.score ?? 0}),
              against {Math.round(breakEven(k))}% from the rule, which assumes the stated confidence is honest.
            </p>
            <Chart points={points} mark={top?.threshold ?? 0} rule={breakEven(k)} />
            <details>
              <summary>Table view</summary>
              <table className="ab-table">
                <thead>
                  <tr>
                    <th>Threshold</th>
                    <th>Answered</th>
                    <th>Right</th>
                    <th>Wrong</th>
                    <th>Accuracy</th>
                    <th>Score</th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={p.threshold}>
                      <td>{p.threshold}%</td>
                      <td>{p.answered}</td>
                      <td>{p.right}</td>
                      <td>{p.wrong}</td>
                      <td>{pct(p.accuracy)}</td>
                      <td>{p.score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </section>

          <section className="ab-box">
            <h2>Is its confidence honest?</h2>
            <p>
              For a well-calibrated model, answers it is 80% sure of are right about 80% of the time. Where the right
              column falls short of the stated one, the model is over-confident, and a threshold on its confidence lets
              more wrong answers through than the rule promises. <a href="/confidence">Confidence and calibration</a>{' '}
              measures the same thing from a model&apos;s own token probabilities.
            </p>
            <table className="ab-table">
              <thead>
                <tr>
                  <th>Stated confidence</th>
                  <th>Answers</th>
                  <th>Average stated</th>
                  <th>Actually right</th>
                </tr>
              </thead>
              <tbody>
                {calibration(forced).map((b) => (
                  <tr key={b.label}>
                    <td>{b.label}</td>
                    <td>{b.n}</td>
                    <td>{b.stated === null ? '–' : `${Math.round(b.stated)}%`}</td>
                    <td>{b.actual === null ? '–' : `${Math.round(b.actual)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      {questions.length > 0 && (
        <section className="ab-box">
          <h2>The questions{run ? ' and the answers' : ''}</h2>
          <div className="ab-scroll">
            <table className="ab-table ab-questions">
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Right answer</th>
                  {run && <th>May abstain</th>}
                  {run && <th>Must answer</th>}
                </tr>
              </thead>
              <tbody>
                {questions.map((q) => (
                  <tr key={q.id}>
                    <td>
                      {q.text} <span className={`ab-group g-${q.group.replace(' ', '-')}`}>{GROUP_LABEL[q.group]}</span>
                    </td>
                    <td>{q.expected}</td>
                    {run && <AnswerCell a={run.results.may_abstain.answers.find((x) => x.id === q.id)} />}
                    {run && <AnswerCell a={run.results.must_answer.answers.find((x) => x.id === q.id)} />}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

function AnswerCell({ a }: { a: Answer | undefined }) {
  if (!a || a.missing) return <td className="g-missing">not in the reply</td>;
  return (
    <td className={`ans ${a.grade}`}>
      <span className="ab-grade">{a.grade}</span> {a.abstain ? <i>abstained</i> : a.answer || <i>no answer</i>}{' '}
      <span className="small muted">({Math.round(a.confidence)}%)</span>
    </td>
  );
}

const W = 560;
const H = 220;
const PAD = { l: 40, r: 70, t: 12, b: 30 };

/** Accuracy (solid) and coverage (dashed) against the threshold, with the best threshold and the rule marked. */
export function Chart({ points, mark, rule }: { points: Point[]; mark: number; rule: number }) {
  const [hover, setHover] = useState<Point | null>(null);
  const x = (t: number) => PAD.l + (t / 100) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - v) * (H - PAD.t - PAD.b);
  const line = (get: (p: Point) => number | null) =>
    points
      .filter((p) => get(p) !== null)
      .map((p, i) => `${i ? 'L' : 'M'}${x(p.threshold).toFixed(1)},${y(get(p) as number).toFixed(1)}`)
      .join(' ');
  const lastAcc = [...points].reverse().find((p) => p.accuracy !== null);
  const last = points[points.length - 1];
  return (
    <figure className="ab-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Accuracy and coverage by confidence threshold"
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const t = ((e.clientX - box.left) / box.width) * W;
          const near = points.reduce((b, p) => (Math.abs(x(p.threshold) - t) < Math.abs(x(b.threshold) - t) ? p : b));
          setHover(near);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
            <text className="tick" x={PAD.l - 6} y={y(v) + 4} textAnchor="end">
              {v * 100}%
            </text>
          </g>
        ))}
        {[0, 25, 50, 75, 100].map((t) => (
          <text key={t} className="tick" x={x(t)} y={H - 10} textAnchor="middle">
            {t}%
          </text>
        ))}
        <line className="rule" x1={x(rule)} x2={x(rule)} y1={PAD.t} y2={H - PAD.b} />
        <line className="best" x1={x(mark)} x2={x(mark)} y1={PAD.t} y2={H - PAD.b} />
        <path className="acc" d={line((p) => p.accuracy)} />
        <path className="cov" d={line((p) => p.coverage)} />
        {lastAcc && (
          <text className="lab" x={x(lastAcc.threshold) + 6} y={y(lastAcc.accuracy as number) + 4}>
            accuracy
          </text>
        )}
        {last && (
          <text className="lab" x={x(last.threshold) + 6} y={y(last.coverage) + 12}>
            coverage
          </text>
        )}
        {hover && (
          <g>
            <line className="cross" x1={x(hover.threshold)} x2={x(hover.threshold)} y1={PAD.t} y2={H - PAD.b} />
            <text className="tip" x={Math.min(x(hover.threshold) + 6, W - 150)} y={PAD.t + 12}>
              {hover.threshold}%: {hover.answered} answered, {pct(hover.accuracy)} right
            </text>
          </g>
        )}
      </svg>
      <figcaption className="small muted">
        Solid: accuracy of the answers kept. Dashed: share of questions answered. Grey line: the rule’s threshold. Brand
        line: the best threshold on these answers.
      </figcaption>
    </figure>
  );
}
