import { memo, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  COMPANIES,
  LADDER_NAMES,
  LEVELS,
  frameworkById,
  ladderOf,
  parseNotes,
  rungFor,
  type Framework,
} from './catalog';
import { CodePanel, Result, useFile } from './parts';

/* One framework at a time, laid out like the comparison: pick it from the list (grouped by company), the examples
   run down the left, simplest first, and the chosen one's code fills the middle. */

const INLINE = ['code', 'strong', 'em', 'a', 'p'];

/** Every framework, grouped by its company, for a select. */
export function FrameworkOptions() {
  return (
    <>
      {COMPANIES.map((c) => (
        <optgroup key={c.id} label={c.name}>
          {c.frameworks.map((id) => (
            <option key={id} value={id}>
              {frameworkById(id)?.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** The framework's NOTES.md as facts and a cheatsheet; kept between renders, as picking an example does not change it. */
const Notes = memo(function Notes({ fw }: { fw: Framework }) {
  const md = useFile(fw.id, 'NOTES.md');
  const notes = useMemo(() => (md ? parseNotes(md) : null), [md]);
  if (!notes) return null;
  return (
    <details className="af-cheats">
      <summary>About {fw.name}: versions, model and a cheatsheet of each concept</summary>
      <ul className="af-facts small">
        {notes.facts.map((f) => (
          <li key={f}>
            <ReactMarkdown allowedElements={INLINE} unwrapDisallowed>
              {f}
            </ReactMarkdown>
          </li>
        ))}
      </ul>
      {notes.cheatsheet.length > 0 && (
        <table>
          <tbody>
            {notes.cheatsheet.map(([concept, how]) => (
              <tr key={concept}>
                <th scope="row">{concept}</th>
                <td>
                  <ReactMarkdown allowedElements={INLINE} unwrapDisallowed>
                    {how}
                  </ReactMarkdown>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
});

export function Browse({
  fw,
  open,
  setFramework,
  setOpen,
  onCompare,
}: {
  fw: Framework;
  open: string;
  setFramework: (id: string) => void;
  setOpen: (task: string) => void;
  onCompare: (task: string) => void;
}) {
  const rungs = ladderOf(fw.id);
  const current = rungs.some((r) => r.task === open) ? open : rungs[0].task;
  const rung = rungFor(current);
  const levels = [...LEVELS, 'More'].filter((l) => rungs.some((r) => r.level === l));
  return (
    <section className="af-browse" aria-label={fw.name}>
      <div className="af-compare-pick">
        <label>
          Framework{' '}
          <select value={fw.id} onChange={(e) => setFramework(e.target.value)}>
            <FrameworkOptions />
          </select>
        </label>
        <span className="small muted">{fw.about}</span>
      </div>
      {fw.needs && (
        <p className="af-needs small">
          Needs {fw.needs}. Without it each script prints <code>SKIP</code> and stops; the code is complete, and its
          requests are checked offline, but it has not run against the service.
        </p>
      )}
      {!fw.ladder && (
        <p className="small muted">
          {rungs.length} examples here. The full ladder (hello, streaming, memory, workflow, RAG, tracing, harness) is
          in {LADDER_NAMES}.
        </p>
      )}
      <Notes fw={fw} />
      <div className="af-compare-body">
        <nav className="af-compare-list" aria-label="Examples">
          {levels.map((level) => (
            <div key={level} className="af-list-level">
              <h3>{level}</h3>
              <ol>
                {rungs
                  .filter((r) => r.level === level)
                  .map((r) => (
                    <li key={r.task}>
                      <button
                        type="button"
                        aria-current={r.task === current ? 'true' : undefined}
                        className={r.task === current ? 'on' : ''}
                        onClick={() => setOpen(r.task)}
                      >
                        <span className="af-num">{r.task.slice(0, 2)}</span> {r.title}
                      </button>
                    </li>
                  ))}
              </ol>
            </div>
          ))}
        </nav>
        <div className="af-compare-main">
          <div className="af-side-head">
            <h2>
              {rung.title} <span className="small muted">{current}.py</span>
            </h2>
            <Result folder={fw.id} task={current} />
          </div>
          <p className="small muted">{rung.shows}</p>
          <CodePanel fw={fw} task={current} wide>
            <button type="button" className="btn small" onClick={() => onCompare(current)}>
              Compare with another framework
            </button>
          </CodePanel>
        </div>
      </div>
    </section>
  );
}
