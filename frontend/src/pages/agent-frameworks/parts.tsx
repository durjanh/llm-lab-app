import { useEffect, useState, type ReactNode } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { highlight } from '@/components/highlight';
import { REPO } from '@/lib/author';
import { RAN, RESULTS, loadFile, runCommand, type Framework } from './catalog';

/* Small pieces both views of the agent frameworks page use: the result badge, a file's text, and one script's code
   (highlighted) with its run command, copy buttons and link. */

/** The last run's result for one script, as a badge (PASS in green, SKIP and the rest muted or red), and the day it ran,
    since a rerun of some tasks leaves the others with their own earlier days. */
export function Result({ folder, task }: { folder: string; task: string }) {
  const value = RESULTS[folder]?.[task];
  if (!value || value === '—') return <span className="af-badge none">not run yet</span>;
  const kind = value.split(' ')[0].toLowerCase();
  const day = RAN[folder]?.[task];
  return (
    <span className="af-result">
      <span className={`af-badge ${kind}`}>{value}</span>
      {day && <span className="small muted"> on {day}</span>}
    </span>
  );
}

/** One file's text, once it has loaded: null while loading, '' when the folder has no such file or it could not be
    loaded (a dropped connection, or a page older than the site, after a new deploy). */
export function useFile(folder: string, name: string): string | null {
  const [state, setState] = useState<{ key: string; text: string } | null>(null);
  const key = `${folder}/${name}`;
  useEffect(() => {
    let live = true;
    loadFile(folder, name).then(
      (text) => live && setState({ key, text: text ?? '' }),
      () => live && setState({ key, text: '' }),
    );
    return () => {
      live = false;
    };
  }, [key, folder, name]);
  return state?.key === key ? state.text : null;
}

/** One script: its copy buttons, its link on GitHub and its code. `wide` also shows the run command, for Browse. */
export function CodePanel({
  fw,
  task,
  wide = false,
  children,
}: {
  fw: Framework;
  task: string;
  wide?: boolean;
  children?: ReactNode;
}) {
  const code = useFile(fw.id, `${task}.py`);
  const command = runCommand(fw, task);
  return (
    <>
      <div className="af-run">
        {wide && <code>{command}</code>}
        <CopyButton text={command} label="Copy command" />
        {code ? <CopyButton text={code} label="Copy code" /> : null}
        <a
          className="btn small"
          href={`${REPO}/blob/main/examples/sdks/${fw.id}/${task}.py`}
          target="_blank"
          rel="noreferrer"
        >
          On GitHub
        </a>
        {children}
      </div>
      {code === null ? (
        <p className="small muted">Loading…</p>
      ) : !code ? (
        <p className="small muted">
          This file could not be loaded. Reload the page to try again, or read it on GitHub.
        </p>
      ) : (
        <pre
          className={wide ? 'code af-code af-code-main' : 'code af-code'}
          aria-label={`${fw.name} code`}
          dangerouslySetInnerHTML={{ __html: highlight(code) }}
        />
      )}
    </>
  );
}
