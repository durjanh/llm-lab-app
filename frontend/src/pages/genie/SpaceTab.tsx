import { useEffect, useState } from 'react';
import { errorText } from '@/lib/format';
import { genieService as svc, type GenieSpace, type GenieTableInfo } from '@/services';
import { Locked } from './Locked';

/* What the space's authors curate: the tables Genie may use, instructions that say what the business means by its
   words, sample questions, and trusted queries Genie prefers to its own SQL. Plus what people said about answers. */

export function SpaceTab({ space, onSaved }: { space: GenieSpace; onSaved: (s: GenieSpace) => void }) {
  const [title, setTitle] = useState(space.title);
  const [description, setDescription] = useState(space.description);
  const [tables, setTables] = useState(space.tables);
  const [instructions, setInstructions] = useState(space.instructions);
  const [samples, setSamples] = useState(space.samples.join('\n'));
  const [trusted, setTrusted] = useState(space.trusted);
  const [info, setInfo] = useState<GenieTableInfo[]>([]);
  const [said, setSaid] = useState('');
  useEffect(() => {
    svc.tables().then(
      (r) => setInfo(r.tables),
      () => setInfo([]),
    );
  }, []);

  async function save(call: () => Promise<GenieSpace>, done: string) {
    setSaid('');
    try {
      onSaved(await call());
      setSaid(done);
    } catch (err) {
      setSaid(errorText(err));
    }
  }

  const edit = {
    title,
    description,
    tables,
    instructions: instructions.filter((i) => i.text.trim()),
    samples: samples
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12),
    trusted: trusted.filter((t) => t.name.trim() && t.sql.trim()),
  };
  return (
    <div className="gn-space">
      {!space.editable && <Locked />}
      <fieldset className="gn-fields" disabled={!space.editable}>
        <label>
          Title
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Description
          <input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </label>

        <h3>Tables</h3>
        <p className="small muted">
          Read-only views with readable names and units, and no personal details. Genie is told only about the ticked
          ones, and its SQL may not read the others.
        </p>
        <div className="gn-tables">
          {space.views.map((v) => {
            const t = info.find((x) => x.table === v);
            return (
              <details key={v}>
                <summary>
                  <label onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={tables.includes(v)}
                      onChange={() => setTables(tables.includes(v) ? tables.filter((x) => x !== v) : [...tables, v])}
                    />{' '}
                    <b>{v}</b>
                  </label>{' '}
                  {t && (
                    <span className="small muted">
                      {t.rows.toLocaleString('en-GB')} rows. {t.note}
                    </span>
                  )}
                </summary>
                {t && (
                  <ul className="small">
                    {t.columns.map((c) => (
                      <li key={c.name}>
                        <code>{c.name}</code> <span className="muted">{c.type}</span>
                        {c.note && ` · ${c.note}`}
                        {c.values && <span className="muted"> · values: {c.values.join(', ')}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            );
          })}
        </div>

        <h3>Instructions</h3>
        <p className="small muted">What the business means by its words. Genie follows them in every answer.</p>
        {instructions.map((ins, i) => (
          <div key={ins.id ?? `new-${i}`} className="gn-row">
            <textarea
              rows={2}
              maxLength={1000}
              aria-label={`Instruction ${i + 1}`}
              value={ins.text}
              onChange={(e) =>
                setInstructions(instructions.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))
              }
            />
            {ins.source === 'feedback' && <span className="gn-tag">from feedback</span>}
            <button
              className="gn-x"
              aria-label={`Remove instruction ${i + 1}`}
              onClick={() => setInstructions(instructions.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        ))}
        <button className="btn small" onClick={() => setInstructions([...instructions, { text: '' }])}>
          Add an instruction
        </button>

        <h3>Sample questions</h3>
        <textarea
          rows={6}
          aria-label="Sample questions, one a line"
          value={samples}
          onChange={(e) => setSamples(e.target.value)}
        />

        <h3>Trusted queries</h3>
        <p className="small muted">
          SQL the authors have checked. When one answers a question as asked, Genie runs it instead of writing its own,
          and the answer says so.
        </p>
        {trusted.map((t, i) => (
          <div key={t.id ?? `new-${i}`} className="gn-trusted-edit">
            <input
              aria-label={`Trusted query ${i + 1} name`}
              value={t.name}
              maxLength={120}
              onChange={(e) => setTrusted(trusted.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            />
            <input
              aria-label={`Trusted query ${i + 1} question`}
              value={t.question}
              maxLength={500}
              onChange={(e) => setTrusted(trusted.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))}
            />
            <textarea
              aria-label={`Trusted query ${i + 1} SQL`}
              rows={3}
              value={t.sql}
              onChange={(e) => setTrusted(trusted.map((x, j) => (j === i ? { ...x, sql: e.target.value } : x)))}
            />
            <button
              className="gn-x"
              aria-label={`Remove trusted query ${i + 1}`}
              onClick={() => setTrusted(trusted.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        ))}
        <button className="btn small" onClick={() => setTrusted([...trusted, { name: '', question: '', sql: '' }])}>
          Add a trusted query
        </button>
      </fieldset>
      {space.editable && (
        <div className="gn-save">
          <button className="btn primary" onClick={() => void save(() => svc.saveSpace(edit), 'Saved.')}>
            Save the space
          </button>
          <button className="btn" onClick={() => void save(() => svc.resetSpace(), 'Back to the starting space.')}>
            Reset to the starting space
          </button>
          {said && (
            <span className="small" role="status">
              {said}
            </span>
          )}
        </div>
      )}

      <h3>Feedback</h3>
      {space.feedback.length === 0 ? (
        <p className="small muted">No feedback yet. Mark answers good or wrong in the chat.</p>
      ) : (
        <ul className="small gn-feedback-log">
          {[...space.feedback].reverse().map((f, i) => (
            <li key={i}>
              {f.rating === 'up' ? '👍' : '👎'} {f.question}
              {f.note && <span className="muted"> · {f.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
