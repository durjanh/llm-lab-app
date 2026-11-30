import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { startingModel } from '@/lib/models';
import {
  coworkService,
  type Access,
  type Applied,
  type Backup,
  type Browse,
  type Change,
  type CoworkEvent,
  type CoworkInfo,
  type CoworkSession,
  type Every,
} from '@/services/coworkService';
import { statusService } from '@/services/statusService';
import './cowork.css';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const TEMPLATES = [
  'Organise this folder: group the files into sensible subfolders and give unclear names clear ones.',
  'Read every document here and write a one-page summary as summary.docx.',
  'Make a spreadsheet of every receipt or invoice here: date, supplier, amount, in expenses.xlsx.',
  'Turn the notes here into a short slide deck, deck.pptx.',
];

/** One line of the task's progress, or null for events the page does not show. */
export function progressLine(e: CoworkEvent): string | null {
  switch (e.type) {
    case 'plan': {
      const steps = (e as { plan?: { steps: { text: string; status: string }[] } }).plan?.steps ?? [];
      return `Plan: ${steps.map((s) => `${s.status === 'done' ? '✓' : '·'} ${s.text}`).join('  ')}`;
    }
    case 'tool_call':
      return `→ ${String((e as { name?: string }).name ?? 'tool')}`;
    case 'file':
      return `Made ${String((e as { file?: { name?: string } }).file?.name ?? 'a file')}`;
    case 'note':
    case 'text':
      return String((e as { text?: string }).text ?? '').trim() || null;
    case 'error':
      return `Stopped: ${String((e as { message?: string }).message)}`;
    default:
      return null;
  }
}

/** Cowork: an agent on a folder on this machine, its changes reviewed before they reach the folder. */
export default function CoworkPage() {
  const [info, setInfo] = useState<CoworkInfo | null>(null);
  const [problem, setProblem] = useState('');
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [asking, setAsking] = useState<string | null>(null); // a folder waiting for permission
  const [session, setSession] = useState<CoworkSession | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [text, setText] = useState('');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [every, setEvery] = useState<Every>('weekly');
  const abort = useRef<AbortController | null>(null);

  const reload = () =>
    coworkService
      .info()
      .then(setInfo)
      .catch((err) => setProblem(errorText(err)));

  useEffect(() => {
    void reload();
    coworkService
      .browse()
      .then(show)
      .catch((err) => setProblem(errorText(err)));
    statusService
      .status()
      .then((s) => {
        const offered = s.models || [];
        setModels(offered);
        setModel(startingModel(s.default_model, offered));
      })
      .catch(() => undefined);
    return () => abort.current?.abort();
  }, []);

  const show = (b: Browse) => {
    setBrowse(b);
    setPathInput(b.path); // keep the path box in step with wherever we navigated
  };

  const go = (path?: string) =>
    coworkService
      .browse(path)
      .then(show)
      .catch((err) => setProblem(errorText(err)));

  async function choose(folder: string) {
    setProblem('');
    if (!info?.permissions[folder]) {
      setAsking(folder);
      return;
    }
    await open(folder);
  }

  async function allow(access: Access, always: boolean) {
    const folder = asking as string;
    setAsking(null);
    try {
      await coworkService.grant(folder, access, always);
      await open(folder);
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  async function open(folder: string) {
    try {
      const s = await coworkService.start(folder);
      setSession(s);
      setChanges(null);
      setApplied(null);
      setProgress([]);
      setBackups([]);
      await reload();
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  async function resume(s: CoworkSession) {
    setSession(s);
    setApplied(null);
    setProgress([]);
    try {
      const pending = s.pending ? await coworkService.changes(s.chat_id) : null;
      setChanges(pending);
      setChosen((pending ?? []).map((c) => c.path));
      setBackups(await coworkService.backups(s.chat_id));
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  async function run() {
    const current = session as CoworkSession; // these controls are shown only with a session
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    setProblem('');
    setProgress([]);
    setChanges(null);
    setApplied(null);
    try {
      await coworkService.task(
        current.chat_id,
        text,
        model,
        (e) => {
          if (e.type === 'cowork_changes') {
            const { changes: found, error } = e as { changes: Change[]; error?: string };
            if (error) setProblem(`The changes could not be compared: ${error}`);
            setChanges(found);
            setChosen(found.map((c) => c.path));
            return;
          }
          const line = progressLine(e);
          if (line) setProgress((p) => [...p, line]);
        },
        controller.signal,
      );
    } catch (err) {
      if (!controller.signal.aborted) setProblem(errorText(err));
    } finally {
      setRunning(false);
      await reload();
    }
  }

  async function apply() {
    const current = session as CoworkSession; // these controls are shown only with a session
    try {
      setApplied(await coworkService.apply(current.chat_id, chosen));
      setChanges(null);
      setBackups(await coworkService.backups(current.chat_id));
      await reload();
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  async function discard() {
    const current = session as CoworkSession; // these controls are shown only with a session
    await coworkService.discard(current.chat_id).catch((err) => setProblem(errorText(err)));
    setChanges(null);
    await reload();
  }

  async function undo(id: string) {
    const current = session as CoworkSession; // these controls are shown only with a session
    try {
      const { conflicts } = await coworkService.undo(current.chat_id, id);
      if (conflicts.length)
        setProblem(`Kept as you left them, because they changed after the apply: ${conflicts.join(', ')}`);
      setBackups(await coworkService.backups(current.chat_id));
      setApplied(null);
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  async function schedule() {
    const current = session as CoworkSession; // these controls are shown only with a session
    try {
      await coworkService.schedule(current.folder, text, every, model);
      await reload();
    } catch (err) {
      setProblem(errorText(err));
    }
  }

  const act = (p: Promise<unknown>) => p.then(reload).catch((err) => setProblem(errorText(err)));
  const toggle = (path: string) => setChosen((c) => (c.includes(path) ? c.filter((x) => x !== path) : [...c, path]));

  return (
    <main className="page-cowork">
      <p className="kicker">Building</p>
      <h1>Cowork: an Agent on Your Own Folder</h1>
      <p className="lede">
        Anthropic&apos;s Cowork (January 2026) gives Claude one folder on your computer to read and change;
        OpenAI&apos;s ChatGPT Work (July 2026) does the same kind of work from the cloud, through Slack, Drive and
        email. This is the lab&apos;s version, on the <Link to="/assistant">assistant</Link>&apos;s engine: its plan,
        tools, sub-agents and its skills for documents, decks and spreadsheets.
      </p>
      <p className="note">
        The agent works on a copy of your folder in the sandbox, never on the folder itself. When it finishes you see
        every file it added, changed or deleted, and only what you approve is written back, each replaced or deleted
        file backed up first so it can be undone. A file you changed meanwhile is never overwritten.
      </p>
      {problem && <p className="error">{problem}</p>}
      {info && info.waiting > 0 && (
        <p className="cw-waiting" role="status">
          {info.waiting} task{info.waiting === 1 ? '' : 's'} waiting for your review.
        </p>
      )}

      <div className="cw-layout">
        <section className="card" aria-label="Folder">
          <h2>1. A folder</h2>
          {browse && (
            <>
              <form
                className="cw-path"
                onSubmit={(e) => {
                  e.preventDefault();
                  void go(pathInput.trim());
                }}
              >
                <input
                  aria-label="Folder path"
                  value={pathInput}
                  spellCheck={false}
                  placeholder="Type or paste a folder path"
                  onChange={(e) => setPathInput(e.target.value)}
                />
                <button type="submit" className="btn">
                  Go
                </button>
              </form>
              <ul className="cw-folders">
                {browse.parent && (
                  <li>
                    <button type="button" className="link" onClick={() => void go(browse.parent as string)}>
                      ↑ Up
                    </button>
                  </li>
                )}
                {browse.folders.map((f) => (
                  <li key={f}>
                    <button type="button" className="link" onClick={() => void go(`${browse.path}/${f}`)}>
                      📁 {f}
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn"
                disabled={!browse.can_choose || running}
                onClick={() => void choose(browse.path)}
              >
                Work in this folder
              </button>
            </>
          )}
          {asking && (
            <div className="cw-permission" role="dialog" aria-label="Allow Cowork">
              <p>
                Allow Cowork to use <b className="mono">{asking}</b>?
              </p>
              <div className="row">
                <button type="button" className="btn" onClick={() => void allow('edit', false)}>
                  Allow edits once
                </button>
                <button type="button" className="btn" onClick={() => void allow('edit', true)}>
                  Always allow edits
                </button>
                <button type="button" className="btn ghost" onClick={() => void allow('read', false)}>
                  Read only
                </button>
                <button type="button" className="btn ghost" onClick={() => setAsking(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {info && info.sessions.length > 0 && (
            <>
              <h3>Recent</h3>
              <ul className="cw-sessions">
                {info.sessions.slice(0, 8).map((s) => (
                  <li key={s.chat_id}>
                    <button type="button" className="link" onClick={() => void resume(s)}>
                      {s.title}
                    </button>{' '}
                    <span className="muted small">{s.access}</span>
                    {s.pending && <span className="cw-badge">review</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="card" aria-label="Task">
          <h2>2. A task</h2>
          {!session ? (
            <p className="muted">Choose a folder first.</p>
          ) : (
            <>
              <p className="small">
                Working in <b className="mono">{session.folder}</b> (
                {session.access === 'edit' ? 'can edit' : 'read only'})
              </p>
              <div className="cw-templates">
                {TEMPLATES.map((t) => (
                  <button key={t} type="button" className="chip" onClick={() => setText(t)}>
                    {t.split(':')[0]}
                  </button>
                ))}
              </div>
              <textarea
                aria-label="What should Cowork do?"
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="What should Cowork do in this folder?"
              />
              <div className="row">
                <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
                  {models.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn primary"
                  disabled={running || !text.trim() || !!changes?.length}
                  onClick={() => void run()}
                >
                  {running ? 'Working…' : 'Start'}
                </button>
                {running && (
                  <button type="button" className="btn ghost" onClick={() => abort.current?.abort()}>
                    Stop
                  </button>
                )}
              </div>
              {progress.length > 0 && (
                <ol className="cw-progress" aria-label="Progress">
                  {progress.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ol>
              )}
              <div className="row small">
                Run this task on its own:{' '}
                <select aria-label="How often" value={every} onChange={(e) => setEvery(e.target.value as Every)}>
                  {(info?.every ?? []).map((e) => (
                    <option key={e}>{e}</option>
                  ))}
                </select>
                <button type="button" className="btn ghost" disabled={!text.trim()} onClick={() => void schedule()}>
                  Schedule it
                </button>
              </div>
            </>
          )}
        </section>
      </div>

      {changes && (
        <section className="card" aria-label="Changes">
          <h2>3. Review the changes</h2>
          {changes.length === 0 ? (
            <p>No changes: the folder stays as it is.</p>
          ) : (
            <>
              <ul className="cw-changes">
                {changes.map((c) => (
                  <li key={c.path}>
                    <label>
                      <input type="checkbox" checked={chosen.includes(c.path)} onChange={() => toggle(c.path)} />{' '}
                      <span className={`cw-${c.change}`}>{c.change}</span> <span className="mono">{c.path}</span>
                    </label>
                    {c.diff && (
                      <details>
                        <summary>What changed</summary>
                        <pre>{c.diff}</pre>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={!chosen.length || session?.access !== 'edit'}
                  onClick={() => void apply()}
                >
                  Apply {chosen.length} change{chosen.length === 1 ? '' : 's'} to the folder
                </button>
                <button type="button" className="btn ghost" onClick={() => void discard()}>
                  Discard
                </button>
              </div>
              {session?.access !== 'edit' && <p className="muted small">Read only: nothing can be written back.</p>}
            </>
          )}
        </section>
      )}

      {applied && (
        <p className="cw-applied" role="status">
          Wrote {applied.applied.length} change{applied.applied.length === 1 ? '' : 's'} to the folder.
          {applied.conflicts.length > 0 &&
            ` Left alone, because you changed them meanwhile: ${applied.conflicts.join(', ')}.`}
        </p>
      )}

      {backups.length > 0 && (
        <section className="card" aria-label="Backups">
          <h2>Undo</h2>
          <ul>
            {backups.map((b) => (
              <li key={b.id}>
                {new Date(b.at).toLocaleString()}: {b.applied.length} file{b.applied.length === 1 ? '' : 's'}{' '}
                <button type="button" className="btn ghost" onClick={() => void undo(b.id)}>
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {info && (info.schedules.length > 0 || Object.keys(info.permissions).length > 0) && (
        <section className="card" aria-label="Scheduled and allowed">
          {info.schedules.length > 0 && (
            <>
              <h2>Scheduled tasks</h2>
              <ul>
                {info.schedules.map((s) => (
                  <li key={s.id}>
                    <b>{s.every}</b> in <span className="mono">{s.folder}</span>: {s.task}{' '}
                    <span className="muted small">
                      next {new Date(s.next_run).toLocaleString()}
                      {s.last_result && `; last: ${s.last_result}`}
                    </span>{' '}
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => void act(coworkService.unschedule(s.id))}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {Object.keys(info.permissions).length > 0 && (
            <>
              <h2>Folders allowed</h2>
              <ul>
                {Object.entries(info.permissions).map(([folder, p]) => (
                  <li key={folder}>
                    <span className="mono">{folder}</span>: {p.access}, {p.always ? 'always' : 'once'}{' '}
                    <button type="button" className="btn ghost" onClick={() => void act(coworkService.revoke(folder))}>
                      Take back
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </main>
  );
}
