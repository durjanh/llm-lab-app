import { FRAMEWORKS, LADDER_NAMES, frameworkById, ladderOf, rungFor, scriptsOf, type Framework } from './catalog';
import { FrameworkOptions } from './Browse';
import { CodePanel, Result } from './parts';

/* Two frameworks side by side: the examples down the left, and the chosen one in each framework next to each other,
   so you can read how one does a thing against how the other does it. */

function Side({ fw, task }: { fw: Framework; task: string }) {
  const has = ladderOf(fw.id).some((r) => r.task === task);
  return (
    <section className="af-side" aria-label={`${fw.name}: ${rungFor(task).title}`}>
      <header className="af-side-head">
        <b>{fw.name}</b>
        {has && <Result folder={fw.id} task={task} />}
      </header>
      {!has ? (
        <p className="small muted">
          {fw.name} has no example of this yet ({ladderOf(fw.id).length} in its folder). The full ladder is in{' '}
          {LADDER_NAMES}.
        </p>
      ) : (
        <CodePanel fw={fw} task={task} />
      )}
    </section>
  );
}

function Picker({ label, value, onChange }: { label: string; value: string; onChange: (id: string) => void }) {
  return (
    <label>
      {label}{' '}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <FrameworkOptions />
      </select>
    </label>
  );
}

export function Compare({
  left,
  right,
  task,
  setLeft,
  setRight,
  setTask,
}: {
  left: string;
  right: string;
  task: string;
  setLeft: (id: string) => void;
  setRight: (id: string) => void;
  setTask: (task: string) => void;
}) {
  const a = frameworkById(left) ?? FRAMEWORKS[0];
  const b = frameworkById(right) ?? FRAMEWORKS[1];
  const haveA = scriptsOf(a.id);
  const haveB = scriptsOf(b.id);
  // The ladder's tasks in order, then any extra script either folder has (such as 06_responses).
  const tasks = ladderOf(a.id, b.id).map((r) => r.task);
  const current = tasks.includes(task) ? task : tasks[0];
  function swap() {
    setLeft(b.id);
    setRight(a.id);
  }
  return (
    <section className="af-compare" aria-label="Compare two frameworks">
      <div className="af-compare-pick">
        <Picker label="Left" value={a.id} onChange={(id) => (id === b.id ? swap() : setLeft(id))} />
        <button type="button" className="btn small" onClick={swap}>
          Swap
        </button>
        <Picker label="Right" value={b.id} onChange={(id) => (id === a.id ? swap() : setRight(id))} />
      </div>
      <div className="af-compare-body">
        <nav className="af-compare-list" aria-label="Examples">
          <ol>
            {tasks.map((t) => {
              const r = rungFor(t);
              const missing = [haveA.includes(t) ? '' : a.name, haveB.includes(t) ? '' : b.name].filter(Boolean);
              return (
                <li key={t}>
                  <button
                    type="button"
                    aria-current={t === current ? 'true' : undefined}
                    className={t === current ? 'on' : ''}
                    onClick={() => setTask(t)}
                  >
                    <span className="af-num">{t.slice(0, 2)}</span> {r.title}
                    {missing.length > 0 && <span className="small muted"> · not in {missing.join(' or ')}</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="af-compare-main">
          <h2>
            {rungFor(current).title} <span className="small muted">{current}.py</span>
          </h2>
          <p className="small muted">
            {rungFor(current).shows} Both do the same task on the same data, with the same check.
          </p>
          <div className="af-sides">
            <Side fw={a} task={current} />
            <Side fw={b} task={current} />
          </div>
        </div>
      </div>
    </section>
  );
}
