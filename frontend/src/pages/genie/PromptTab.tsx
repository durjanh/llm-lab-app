import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '@/lib/format';
import { modelLabel } from '@/lib/models';
import { genieService as svc, type GenieBriefing, type GeniePrompt } from '@/services';
import { Locked } from './Locked';
import { when } from './retrieved';

/* What the model is told before every question. The rules and the tables are written by code and only shown; the
   briefing is drafted by the model from the tables, corrected by a person, and kept with the two versions before it. */

const author = (v: GenieBriefing) => (v.model ? `Written by ${modelLabel(v.model)}` : `Edited by ${v.by}`);

export function PromptTab({ model, editable }: { model?: string; editable: boolean }) {
  const [prompt, setPrompt] = useState<GeniePrompt | null>(null);
  const [text, setText] = useState('');
  const [doing, setDoing] = useState('');
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const show = useCallback((p: GeniePrompt) => {
    setPrompt(p);
    setText(p.versions[0]?.text ?? '');
  }, []);

  /** One change at a time: what it says while it runs, and what `call` returns once it has worked. */
  const run = useCallback(async (label: string, call: () => Promise<string>) => {
    setDoing(label);
    setSaid('');
    setError('');
    try {
      setSaid(await call());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDoing('');
    }
  }, []);
  /** A call that answers with the prompt as it now is. */
  const change = useCallback(
    (label: string, call: () => Promise<GeniePrompt>, done = '') =>
      run(label, async () => {
        show(await call());
        return done;
      }),
    [run, show],
  );
  useEffect(() => void change('Loading…', () => svc.prompt()), [change]);

  const current = prompt?.versions[0];
  const edited = text.trim() !== (current?.text ?? '');

  function regenerate() {
    if (edited && !window.confirm('Your unsaved changes to the briefing will be lost. Regenerate it?')) return;
    abort.current = new AbortController();
    const { signal } = abort.current;
    void run('Reading the tables…', async () => {
      let notice = '';
      await svc.writeBriefing(
        model,
        (e) => {
          if (e.type === 'working') setDoing(`${e.label}…`);
          else if (e.type === 'prompt') {
            show(e.prompt);
            notice =
              'Written from the tables as they are now. Check it before you rely on it.' +
              (e.prompt.versions.length > 1 ? ' The version before it is below.' : '');
          } else if (e.type === 'notice') notice = e.text;
          else if (e.type === 'error') throw new Error(e.message);
        },
        signal,
      );
      return notice;
    });
  }

  if (!prompt) return error ? <p className="small err">{error}</p> : <p className="small muted">Loading…</p>;
  const busy = !!doing;
  return (
    <div className="gn-prompt">
      <p className="small muted">
        Every question is sent with this system prompt. It has fixed rules, the tables exactly as the database describes
        them, your instructions from the Space tab, and the briefing below. A new briefing or an edit counts from the
        next question, for everybody using this space.
      </p>
      {!editable && <Locked />}
      {prompt.stale && (
        <p className="gn-prompt-stale small" role="status">
          The tables have changed since this briefing was written.
          {editable && ' Regenerate it, or check it still holds.'}
        </p>
      )}
      <div className="gn-prompt-head">
        <h3>Briefing</h3>
        {current && (
          <span className="small muted">
            {author(current)}, {when(current.at)}
          </span>
        )}
        {editable && (
          <button className="btn small" disabled={busy} onClick={regenerate}>
            {current ? 'Regenerate from the tables' : 'Write it from the tables'}
          </button>
        )}
      </div>
      <textarea
        aria-label="Briefing"
        rows={16}
        maxLength={prompt.max_chars}
        value={text}
        disabled={busy}
        readOnly={!editable}
        placeholder={
          editable ? 'No briefing yet. The model can write one from the tables, or write your own.' : 'No briefing yet.'
        }
        onChange={(e) => setText(e.target.value)}
      />
      {editable && (
        <div className="gn-prompt-actions">
          <button
            className="btn primary"
            disabled={busy || !edited}
            onClick={() => void change('Saving…', () => svc.saveBriefing(text, current?.id ?? ''), 'Saved.')}
          >
            Save changes
          </button>
          <button className="btn" disabled={busy || !edited} onClick={() => setText(current?.text ?? '')}>
            Undo changes
          </button>
          <span className="small" role="status">
            {doing || said}
          </span>
        </div>
      )}
      {error && <p className="small err">{error}</p>}
      {prompt.versions.length > 1 && (
        <>
          <h3>Compare versions</h3>
          <div className="gn-versions">
            {prompt.versions.map((v, i) => (
              <section key={v.id} aria-label={i === 0 ? 'Current version' : `Version ${i + 1}`}>
                <header>
                  <b>{i === 0 ? 'Current' : i === 1 ? 'Before that' : 'Two before'}</b>
                  <span className="small muted">
                    {author(v)}, {when(v.at)}
                  </span>
                  {editable && i > 0 && (
                    <button
                      className="btn small"
                      disabled={busy || edited}
                      title={edited ? 'Save or undo your changes first' : undefined}
                      onClick={() =>
                        void change('Restoring…', () => svc.restoreBriefing(v.id), 'Restored. The others are kept.')
                      }
                    >
                      Use this one
                    </button>
                  )}
                </header>
                <pre>{v.text || '(empty)'}</pre>
              </section>
            ))}
          </div>
        </>
      )}
      <details className="gn-prompt-whole">
        <summary>See the whole system prompt</summary>
        <pre>{prompt.text}</pre>
      </details>
    </div>
  );
}
