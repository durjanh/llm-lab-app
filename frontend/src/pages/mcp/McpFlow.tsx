import { useEffect, useRef, useState } from 'react';
import type { McpStep } from '@/services/mcpLabService';

export type Actor = 'model' | 'harness' | 'server';
export type Tone = 'setup' | 'read' | 'write' | 'declined' | 'answer' | 'error';

export interface FlowMsg {
  from: Actor;
  to: Actor;
  label: string;
  detail?: string;
  tone: Tone;
  /** The phase the message belongs to; consecutive messages of one phase are drawn inside one frame. */
  group?: string;
}

/** The messages that pass between the model, the harness (the MCP client) and the server, worked out from the steps the
 * run produced. The harness always lists the server's tools first, then relays each tool call and its result. */
export function buildFlow(steps: McpStep[], tools: { name: string; reads: boolean }[]): FlowMsg[] {
  const discovery = 'Discovery: the harness asks the server what it offers';
  const msgs: FlowMsg[] = [
    {
      from: 'harness',
      to: 'server',
      label: 'tools/list',
      detail: 'What tools do you have?',
      tone: 'setup',
      group: discovery,
    },
    {
      from: 'server',
      to: 'harness',
      label: `${tools.length} tool${tools.length === 1 ? '' : 's'}`,
      detail: tools.map((t) => `${t.name} (${t.reads ? 'reads' : 'writes'})`).join('\n'),
      tone: 'setup',
      group: discovery,
    },
    {
      from: 'harness',
      to: 'model',
      label: 'task + tools',
      detail: 'Here is the task and the tools you may use.',
      tone: 'setup',
      group: 'The task goes to the model, with the tool list',
    },
  ];
  let calls = 0;
  for (const s of steps) {
    if (s.kind === 'say') {
      msgs.push({ from: 'model', to: 'harness', label: 'thinking', detail: s.text, tone: 'setup' });
      continue;
    }
    if (s.kind === 'answer') {
      const group = 'The model answers without a tool call, so the loop ends';
      msgs.push({ from: 'model', to: 'harness', label: 'final answer', detail: s.text, tone: 'answer', group });
      continue;
    }
    const sig = `${s.tool}(${JSON.stringify(s.input ?? {})})`;
    const write = !!(s.writes || s.declined);
    const kind = s.declined ? 'declined by the harness' : write ? 'writes' : 'reads';
    const group = `Tool call ${++calls}: ${s.tool} (${kind})`;
    msgs.push({
      from: 'model',
      to: 'harness',
      label: `call ${s.tool}`,
      detail: sig,
      tone: write ? 'write' : 'read',
      group,
    });
    if (s.declined) {
      msgs.push({ from: 'harness', to: 'model', label: 'declined', detail: s.result, tone: 'declined', group });
    } else {
      const req: Tone = write ? 'write' : 'read'; // the request itself is fine; only the reply may be an error
      const res: Tone = s.is_error ? 'error' : req;
      msgs.push({ from: 'harness', to: 'server', label: `tools/call ${s.tool}`, detail: sig, tone: req, group });
      const reply = s.is_error ? 'error' : 'result';
      msgs.push({ from: 'server', to: 'harness', label: reply, detail: s.result, tone: res, group });
      msgs.push({ from: 'harness', to: 'model', label: 'result', detail: s.result, tone: res, group });
    }
  }
  return msgs;
}

const ACTORS: { key: Actor; name: string; sub: string }[] = [
  { key: 'model', name: 'Model', sub: 'decides what to call' },
  { key: 'harness', name: 'Harness', sub: 'the MCP client' },
  { key: 'server', name: 'MCP server', sub: 'runs the tools' },
];
const NAME: Record<Actor, string> = { model: 'Model', harness: 'Harness', server: 'MCP server' };
// Each actor's lifeline sits at the centre of its third of the width, so an arrow's ends are plain percentages.
const X: Record<Actor, number> = { model: 100 / 6, harness: 50, server: 500 / 6 };

/** Consecutive messages of the same phase, kept with their place in the whole flow. */
function blocks(messages: FlowMsg[]): { group?: string; items: { m: FlowMsg; i: number }[] }[] {
  const out: { group?: string; items: { m: FlowMsg; i: number }[] }[] = [];
  messages.forEach((m, i) => {
    const last = out[out.length - 1];
    if (last && m.group && last.group === m.group) last.items.push({ m, i });
    else out.push({ group: m.group, items: [{ m, i }] });
  });
  return out;
}

/** The flow as a sequence diagram: a lifeline for the model, the harness and the server, and one arrow per message,
 * drawn in turn. The whole diagram is laid out from the start, faint, so you can see where the run is going; each
 * message lights up as it is sent. Any sent message can be opened to read what it carried. */
export default function McpFlow({ messages, speedMs = 1100 }: { messages: FlowMsg[]; speedMs?: number }) {
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [open, setOpen] = useState<number | null>(null);
  const [flowOf, setFlowOf] = useState(messages);
  const box = useRef<HTMLDivElement>(null);
  const latestRow = useRef<HTMLLIElement>(null);

  // A new run starts from the beginning. Reset while rendering, so no frame shows the old run's progress.
  if (flowOf !== messages) {
    setFlowOf(messages);
    setShown(0);
    setPlaying(true);
    setOpen(null);
  }

  useEffect(() => {
    if (!playing || shown >= messages.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), speedMs);
    return () => clearTimeout(t);
  }, [playing, shown, messages, speedMs]);

  useEffect(() => {
    // Follow a long run, but only while the diagram is on screen, so reading elsewhere on the page is not interrupted.
    const r = box.current?.getBoundingClientRect();
    const inView = !!r && r.bottom > 0 && r.top < window.innerHeight;
    if (playing && inView) latestRow.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [shown, playing]);

  if (!messages.length) return null;
  const done = shown >= messages.length;
  const current = shown > 0 ? messages[shown - 1] : null;
  const step = (n: number) => {
    const to = Math.max(0, Math.min(n, messages.length));
    setPlaying(false);
    setShown(to);
    if (open !== null && open >= to) setOpen(null); // a message stepped back past is closed, not reopened later
  };

  return (
    <div className="mc-flow" aria-label="MCP flow" ref={box}>
      <div className="mc-actors">
        {ACTORS.map((a) => {
          const sending = current?.from === a.key;
          const receiving = current?.to === a.key;
          return (
            <div
              key={a.key}
              className={`mc-actor ${a.key}${sending ? ' sending' : ''}${receiving ? ' receiving' : ''}`}
              // restart the pulse when the same actor receives again
              data-step={receiving ? shown : undefined}
            >
              <b>{a.name}</b>
              <span className="small muted">{a.sub}</span>
            </div>
          );
        })}
      </div>

      <p className="mc-caption small" aria-live="polite">
        {current ? (
          <>
            <b>
              {shown}/{messages.length}
            </b>{' '}
            {NAME[current.from]} → {NAME[current.to]}: <span className="mc-caption-label">{current.label}</span>
            {current.detail && <span className="muted"> · {current.detail.split('\n')[0].slice(0, 140)}</span>}
          </>
        ) : (
          <span className="muted">Press Play or Step to send the first message.</span>
        )}
      </p>

      <div className="mc-seq">
        {ACTORS.map((a) => (
          <span key={a.key} className={`mc-life ${a.key}`} style={{ left: `${X[a.key]}%` }} aria-hidden="true" />
        ))}
        {blocks(messages).map((b) => {
          const reached = b.items[0].i < shown;
          const rows = (
            <ol className="mc-rows">
              {b.items.map(({ m, i }) => {
                const sent = i < shown;
                const latest = i === shown - 1;
                const lo = Math.min(X[m.from], X[m.to]);
                const hi = Math.max(X[m.from], X[m.to]);
                const dir = X[m.from] < X[m.to] ? 'right' : 'left';
                return (
                  <li
                    key={i}
                    ref={latest ? latestRow : undefined}
                    className={`mc-row ${m.tone} ${dir}${sent ? ' sent' : ' ghost'}${latest ? ' latest' : ''}`}
                    aria-hidden={sent ? undefined : true}
                  >
                    {latest && (
                      <>
                        <span className="mc-bar-act" style={{ left: `${X[m.from]}%` }} />
                        <span className="mc-bar-act" style={{ left: `${X[m.to]}%` }} />
                      </>
                    )}
                    <span className="mc-line" style={{ left: `${lo}%`, width: `${hi - lo}%` }} />
                    {latest && (
                      // a sibling of the line, so the line's drawing animation does not squash the packet
                      <span className="mc-track" style={{ left: `${lo}%`, width: `${hi - lo}%` }}>
                        <span className="mc-dot" />
                      </span>
                    )}
                    {sent && (
                      <button
                        className="mc-label"
                        style={{ left: `${(lo + hi) / 2}%` }}
                        onClick={() => setOpen(open === i ? null : i)}
                        aria-expanded={m.detail ? open === i : undefined}
                        disabled={!m.detail}
                        title={m.detail ? `${m.label}: show what this message carried` : m.label}
                      >
                        <span className="mc-num">{i + 1}</span> {m.label}
                      </button>
                    )}
                    {sent && open === i && m.detail && <pre className="mc-detail">{m.detail}</pre>}
                  </li>
                );
              })}
            </ol>
          );
          return b.group ? (
            <div
              key={b.items[0].i}
              className={`mc-frame${reached ? ' reached' : ''}`}
              role="group"
              aria-label={b.group}
              aria-hidden={reached ? undefined : true}
            >
              <span className="mc-frame-tag">{b.group}</span>
              {rows}
            </div>
          ) : (
            <div key={b.items[0].i}>{rows}</div>
          );
        })}
      </div>

      <div className="mc-flow-bar small">
        <button className="btn small" onClick={() => setPlaying((p) => !p)} disabled={done}>
          {playing && !done ? 'Pause' : 'Play'}
        </button>
        <button className="btn small" onClick={() => step(shown - 1)} disabled={shown === 0}>
          Back
        </button>
        <button className="btn small" onClick={() => step(shown + 1)} disabled={done}>
          Step
        </button>
        <button
          className="btn small"
          onClick={() => {
            setShown(0);
            setOpen(null);
            setPlaying(true);
          }}
        >
          Replay
        </button>
        <span className="muted">
          {shown} / {messages.length} messages
        </span>
        <span className="mc-key muted" aria-label="Key">
          <i className="setup" /> set-up <i className="read" /> read <i className="write" /> write{' '}
          <i className="declined" /> declined or error <i className="answer" /> answer
        </span>
      </div>
    </div>
  );
}
