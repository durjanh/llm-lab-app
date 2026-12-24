import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '@/lib/format';
import {
  genieService as svc,
  type GenieDashboard,
  type GenieStep,
  type GenieWidget,
  type GenieWorking,
} from '@/services';
import { Chart } from '@/components/chart/Chart';
import { Activity } from './Activity';
import { period } from './period';
import { when } from './retrieved';
import { Star } from './Star';

/* The dashboards: a person's own, and one everybody shares. Counters and charts, each from saved SQL and showing the
   rows this person last had, with when they were read. They change only when refreshed, one at a time or all together,
   which runs the SQL again and costs nothing. A shared widget shares its SQL and chart and never its rows: everybody
   sees their own. A widget can be described in a sentence; Genie drafts it, and it is only saved when accepted. */

function WidgetView({
  w,
  onRemove,
  onRefresh,
  onCopy,
  draft = false,
}: {
  w: GenieWidget;
  onRemove?: () => void;
  onCopy?: () => void; // to the person's own dashboard from the shared one, or the other way
  onRefresh?: () => Promise<void>;
  draft?: boolean;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const covers = w.viz.kind === 'number' ? '' : period(w, w.viz.x);
  const refresh = async () => {
    setRefreshing(true);
    await onRefresh?.();
    setRefreshing(false);
  };
  return (
    <div className={`gn-widget ${w.viz.kind === 'number' ? 'counter' : 'chart'}${draft ? ' draft' : ''}`}>
      <div className="gn-widget-head">
        <b>{w.title}</b>
        {onCopy && w.shared && (
          <button
            className={`gn-keep${w.kept ? ' on' : ''}`}
            aria-label={w.kept ? `${w.title} is on your dashboard` : `Add ${w.title} to my dashboard`}
            title={w.kept ? 'On your dashboard' : 'Add to my dashboard'}
            disabled={w.kept}
            onClick={onCopy}
          >
            <Star />
          </button>
        )}
        {onCopy && !w.shared && (
          <button className="gn-share" aria-label={`Share ${w.title} with everybody`} onClick={onCopy}>
            Share
          </button>
        )}
        {onRemove && (
          <button className="gn-x" aria-label={`Remove ${w.title}`} onClick={onRemove}>
            ×
          </button>
        )}
      </div>
      {covers && <p className="gn-period">{covers}</p>}
      {w.error && <p className="small err">{w.error}</p>}
      {(!w.error || !!w.rows?.length) && (
        <Chart rows={w.rows ?? []} columns={w.columns ?? []} viz={w.viz} height={220} />
      )}
      {w.viz.kind !== 'number' && (
        <details className="gn-sql">
          <summary className="small">SQL</summary>
          <pre>{w.sql}</pre>
        </details>
      )}
      {onRefresh && (
        <div className="gn-updated">
          <span role="status">
            {refreshing ? 'Updating…' : w.retrieved ? `Updated ${when(w.retrieved)}` : 'Not updated yet'}
          </span>
          <button
            className={`gn-refresh${refreshing ? ' on' : ''}`}
            aria-label={`Refresh ${w.title}`}
            title="Refresh"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7" />
            </svg>
          </button>
          {w.stale && !refreshing && (
            <span className="gn-stale" title="Refresh to see the newest figures">
              data has changed since
            </span>
          )}
          {w.by && <span className="gn-by">shared by {w.by}</span>}
        </div>
      )}
    </div>
  );
}

export function DashboardTab({ model }: { model?: string }) {
  const [shared, setShared] = useState(false);
  return (
    <>
      <div className="gn-spaces" role="group" aria-label="Dashboards">
        {[false, true].map((s) => (
          <button
            key={String(s)}
            className={s === shared ? 'on' : ''}
            aria-pressed={s === shared}
            onClick={() => setShared(s)}
          >
            {s ? 'Shared with everybody' : 'My dashboard'}
          </button>
        ))}
      </div>
      <Board key={String(shared)} shared={shared} model={model} />
    </>
  );
}

function Board({ shared, model }: { shared: boolean; model?: string }) {
  const [board, setBoard] = useState<GenieDashboard | null>(null);
  const [request, setRequest] = useState('');
  const [asked, setAsked] = useState('');
  const [draft, setDraft] = useState<GenieWidget | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [working, setWorking] = useState<GenieWorking | null>(null);
  const [steps, setSteps] = useState<GenieStep[]>([]);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const busy = useRef(false);
  const latest = useRef(0); // the newest change asked for, and the newest that has been answered
  const settled = useRef(0);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const load = useCallback(async () => {
    try {
      setBoard(await svc.dashboard(shared));
    } catch (err) {
      setError(errorText(err));
    }
  }, [shared]);
  useEffect(() => void load(), [load]);

  async function make(text: string) {
    const q = text.trim();
    if (!q || busy.current) return;
    busy.current = true;
    setError('');
    setDraft(null);
    setAsked(q);
    setDrafting(true);
    setSteps([]);
    abort.current = new AbortController();
    try {
      await svc.draft(
        q,
        model,
        (e) => {
          if (e.type === 'working') setWorking(e);
          else if (e.type === 'step') setSteps((all) => [...all, e]);
          else if (e.type === 'draft') setDraft(e.widget);
          else if (e.type === 'notice' || e.type === 'error') setError('text' in e ? e.text : e.message);
        },
        abort.current.signal,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      busy.current = false;
      setDrafting(false);
      setWorking(null);
    }
  }

  /** Removes, resets or refreshes: the server answers with the dashboard as it now is. Only the newest answer counts,
      so a slow refresh cannot bring back a widget removed meanwhile; what it read is still used for those that remain. */
  async function change(call: () => Promise<GenieDashboard>) {
    setError('');
    setSaid('');
    const mine = ++latest.current;
    try {
      const now = await call();
      if (mine === latest.current) {
        settled.current = mine;
        setBoard(now);
      } else {
        const read = new Map(now.widgets.map((w) => [w.id, w]));
        setBoard(
          (b) =>
            b && {
              ...b,
              widgets: b.widgets.map((w) => {
                const other = read.get(w.id);
                return other && (other.retrieved ?? 0) >= (w.retrieved ?? 0) ? other : w;
              }),
            },
        );
      }
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function refresh() {
    setRefreshing(true);
    await change(() => svc.refreshDashboard(shared));
    setRefreshing(false);
  }

  async function refreshOne(id: string) {
    setError('');
    try {
      const now = await svc.refreshWidget(id);
      setBoard(
        (b) => b && { ...b, widgets: b.widgets.map((w) => (w.id === id ? { ...w, ...now, error: now.error } : w)) },
      );
    } catch (err) {
      setError(errorText(err));
    }
  }

  /** A shared widget onto the person's own dashboard, or one of theirs onto the shared one. */
  async function copy(w: GenieWidget) {
    setError('');
    setSaid('');
    try {
      await svc.copyWidget(w.id!, !shared);
      setSaid(
        shared ? `Added “${w.title}” to your dashboard.` : `Everybody can now see “${w.title}”, with their own rows.`,
      );
      if (shared)
        setBoard((b) => b && { ...b, widgets: b.widgets.map((x) => (x.id === w.id ? { ...x, kept: true } : x)) });
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function accept(w: GenieWidget) {
    setError('');
    try {
      const saved = await svc.addWidget(w);
      const others = ++latest.current !== settled.current + 1; // a change under way, whose answer may lack this widget
      settled.current = latest.current;
      setBoard((b) => b && { ...b, widgets: [...b.widgets.filter((x) => x.id !== saved.id), saved] });
      if (others) void change(() => svc.dashboard(shared));
      setDraft(null);
      setSteps([]);
      setRequest('');
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (!board)
    return error ? <p className="small err">{error}</p> : <p className="small muted">Loading the dashboard…</p>;
  const views = (counters: boolean) =>
    board.widgets
      .filter((w) => (w.viz.kind === 'number') === counters)
      .map((w) => (
        <WidgetView
          key={w.id}
          w={w}
          onRemove={w.removable === false ? undefined : () => void change(() => svc.removeWidget(w.id!, shared))}
          onCopy={() => void copy(w)}
          onRefresh={() => refreshOne(w.id!)}
        />
      ));
  return (
    <div className="gn-board">
      <div className="gn-board-head">
        <h2>{board.title}</h2>
        <button className="btn small" disabled={refreshing} onClick={() => void refresh()}>
          {refreshing ? 'Refreshing…' : 'Refresh all'}
        </button>
        {board.resettable && (
          <button className="btn small" onClick={() => void change(() => svc.resetDashboard())}>
            Reset to the starting widgets
          </button>
        )}
      </div>
      {shared && (
        <p className="small muted">
          Everybody sees these widgets, each with the rows they may see. Use the star to keep one on your own dashboard.
        </p>
      )}
      {!shared && (
        <form
          className="gn-ask"
          onSubmit={(e) => {
            e.preventDefault();
            void make(request);
          }}
        >
          <input
            value={request}
            maxLength={500}
            onChange={(e) => setRequest(e.target.value)}
            placeholder="Describe a widget, such as “pie chart of sales by category”"
            aria-label="Describe a widget"
          />
          <button className="btn primary" disabled={!request.trim() || drafting}>
            Draft
          </button>
        </form>
      )}
      <Activity steps={steps} working={working} running={drafting} />
      {error && <p className="small err">{error}</p>}
      <p className="small gn-said" role="status">
        {said}
      </p>
      {!board.widgets.length && !draft && (
        <p className="gn-empty">
          Nothing here yet.{' '}
          {shared
            ? 'Share a widget from your own dashboard and everybody will see it here.'
            : 'Use the star on an answer in the chat, the star on a shared widget, or describe a widget above.'}
        </p>
      )}
      {draft && (
        <div className="gn-draft">
          <WidgetView w={draft} draft />
          <div className="gn-draft-actions">
            <button className="btn primary" onClick={() => void accept(draft)}>
              Accept
            </button>
            <button className="btn" onClick={() => setDraft(null)}>
              Reject
            </button>
            <button className="btn" onClick={() => void make(asked)}>
              Regenerate
            </button>
          </div>
        </div>
      )}
      <div className="gn-counters">{views(true)}</div>
      <div className="gn-charts">{views(false)}</div>
    </div>
  );
}
