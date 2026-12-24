import { useState } from 'react';
import practice from './practice.json';
import './practice.css';

/* Practice questions for a Databricks exam map, written for this lab in the exam's scenario style (none is taken from
   Databricks). Each answer is shown with the reason and the lab pages that cover it. Exams with no questions in
   practice.json show nothing. */

type Question = (typeof practice)['db-genai'][number];
const SETS: Record<string, Question[] | undefined> = practice;
const LETTERS = 'ABCD';

export function Practice({ examId, sections }: { examId: string; sections: string[] }) {
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [only, setOnly] = useState<number | null>(null);
  const questions = SETS[examId];
  if (!questions) return null;

  const answered = Object.keys(picked).length;
  const right = questions.filter((q, i) => picked[i] === q.answer).length;
  const shown = questions.map((q, i) => ({ q, i })).filter(({ q }) => only === null || q.section === only);
  return (
    <section className="dbx-practice" id="practice">
      <h2>Practice questions</h2>
      <p>
        {questions.length} questions in the style of the exam: a scenario, four options, one best answer. They were
        written for this lab, not taken from Databricks, so they test the same objectives but are not the real
        questions. Pick an answer to see whether it is right, why, and where the lab covers it.
      </p>
      <div className="dbx-bar small">
        <span role="status">
          Answered {answered} of {questions.length}
          {answered > 0 && `, ${right} right`}
        </span>
        {answered > 0 && (
          <button className="btn" onClick={() => setPicked({})}>
            Start again
          </button>
        )}
      </div>
      <div className="dbx-chips small" role="group" aria-label="Show questions from">
        <button className={only === null ? 'on' : ''} aria-pressed={only === null} onClick={() => setOnly(null)}>
          All
        </button>
        {sections.map((name, s) =>
          questions.some((q) => q.section === s + 1) ? (
            <button
              key={name}
              className={only === s + 1 ? 'on' : ''}
              aria-pressed={only === s + 1}
              onClick={() => setOnly(s + 1)}
            >
              {name}
            </button>
          ) : null,
        )}
      </div>
      <ol className="dbx-questions">
        {shown.map(({ q, i }) => {
          const choice = picked[i];
          const done = choice !== undefined;
          return (
            <li key={i} value={i + 1}>
              <div className="small muted">
                {sections[q.section - 1]} · objective {q.objective}
              </div>
              <p className="dbx-q">{q.question}</p>
              <div className="dbx-options">
                {q.options.map((o, j) => (
                  <button
                    key={j}
                    disabled={done}
                    className={done && j === q.answer ? 'right' : done && j === choice ? 'wrong' : ''}
                    onClick={() => setPicked((p) => (i in p ? p : { ...p, [i]: j }))}
                  >
                    <b>{LETTERS[j]}</b> {o}
                  </button>
                ))}
              </div>
              {done && (
                <p className="small dbx-why">
                  <b>{choice === q.answer ? 'Right.' : `Not quite: the answer is ${LETTERS[q.answer]}.`}</b> {q.why}{' '}
                  Practise it:{' '}
                  {q.links.map(([label, href], k) => (
                    <span key={href}>
                      {k > 0 && ' · '}
                      <a href={href}>{label}</a>
                    </span>
                  ))}
                  .
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
