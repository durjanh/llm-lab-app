import { useEffect, useMemo, useRef, useState } from 'react';
import type { McpStep } from '@/services/mcpLabService';

export type Actor = 'model' | 'harness' | 'server';
export type Tone = 'setup' | 'read' | 'write' | 'declined' | 'answer' | 'error';

export interface FlowMsg {
  from: Actor;
  to: Actor;
  label: string;
  detail?: string;
  tone: Tone;
}

const COL: Record<Actor, number> = { model: 0, harness: 1, server: 2 };

/** The messages that pass between the model, the harness (the MCP client) and the server, worked out from the steps the
 * run produced. The harness always lists the server's tools first, then relays each tool call and its result. */
export function buildFlow(steps: McpStep[], tools: { name: string; reads: boolean }[]): FlowMsg[] {
  const msgs: FlowMsg[] = [
    { from: 'harness', to: 'server', label: 'tools/list', detail: 'What tools do you have?', tone: 'setup' },
    {
      from: 'server',
      to: 'harness',
      label: `${tools.length} tool${tools.length === 1 ? '' : 's'}`,
      detail: tools.map((t) => `${t.name} (${t.reads ? 'reads' : 'writes'})`).join('\n'),
      tone: 'setup',
    },
    {
      from: 'harness',
      to: 'model',
      label: 'task + tools',
      detail: 'Here is the task and the tools you may use.',
      tone: 'setup',
    },
  ];
  for (const s of steps) {
    if (s.kind === 'say') {
      msgs.push({ from: 'model', to: 'harness', label: 'thinking', detail: s.text, tone: 'setup' });
      continue;
    }
    if (s.kind === 'answer') {
      msgs.push({ from: 'model', to: 'harness', label: 'final answer', detail: s.text, tone: 'answer' });
      continue;
    }
    const sig = `${s.tool}(${JSON.stringify(s.input ?? {})})`;
    const write = !!(s.writes || s.declined);
    msgs.push({ from: 'model', to: 'harness', label: `call ${s.tool}`, detail: sig, tone: write ? 'write' : 'read' });
    if (s.declined) {
      msgs.push({ from: 'harness', to: 'model', label: 'declined', detail: s.result, tone: 'declined' });
    } else {
      const req: Tone = write ? 'write' : 'read'; // the request itself is fine; only the reply may be an error
      const res: Tone = s.is_error ? 'error' : req;
      msgs.push({ from: 'harness', to: 'server', label: `tools/call ${s.tool}`, detail: sig, tone: req });
      msgs.push({ from: 'server', to: 'harness', label: s.is_error ? 'error' : 'result', detail: s.result, tone: res });
      msgs.push({ from: 'harness', to: 'model', label: 'result', detail: s.result, tone: res });
    }
  }
  return msgs;
}

const LANES: { key: Actor; name: string; sub: string }[] = [
  { key: 'model', name: 'Model', sub: 'decides what to call' },
  { key: 'harness', name: 'Harness', sub: 'the MCP client' },
  { key: 'server', name: 'Server', sub: 'runs the tools' },
];

/** The flow, played out one message at a time. The animation is the progressive reveal; the whole log stays on the
 * page so nothing is lost. */
export default function McpFlow({ messages, speedMs = 850 }: { messages: FlowMsg[]; speedMs?: number }) {
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(true);
  const end = useRef<HTMLLIElement>(null);

  useEffect(() => {
    setShown(0);
    setPlaying(true);
  }, [messages]);

  useEffect(() => {
    if (!playing || shown >= messages.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), speedMs);
    return () => clearTimeout(t);
  }, [playing, shown, messages, speedMs]);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' }); // keep the newest message in view on a long run
  }, [shown]);

  const done = shown >= messages.length;
  const visible = useMemo(() => messages.slice(0, shown), [messages, shown]);
  if (!messages.length) return null;

  const current = shown > 0 ? messages[shown - 1] : null; // the message in flight along the wires
  const moving = !!current && !done; // still animating across; once done it rests at its node
  const wireOf = (m: FlowMsg) => Math.min(COL[m.from], COL[m.to]); // 0 = model↔harness, 1 = harness↔server
  const activeNode = (actor: Actor) => (current && (current.from === actor || current.to === actor) ? ' active' : '');

  function Packet({ wire }: { wire: number }) {
    if (!current || wireOf(current) !== wire) return <span className="mc-wire-line" />;
    const rightward = COL[current.from] < COL[current.to];
    return (
      <span className="mc-wire-line">
        <span
          className={`mc-packet ${current.tone} ${rightward ? 'right' : 'left'}${moving ? ' moving' : ''}`}
          key={shown} // restart the travel animation on each new message
        >
          {rightward ? '▶' : '◀'} {current.label}
        </span>
      </span>
    );
  }

  return (
    <div className="mc-flow" aria-label="MCP flow">
      <div className="mc-stage" role="presentation">
        <div className={`mc-node model${activeNode('model')}`}>
          <b>Model</b>
          <span className="small muted">{LANES[0].sub}</span>
        </div>
        <Packet wire={0} />
        <div className={`mc-node harness${activeNode('harness')}`}>
          <b>Harness</b>
          <span className="small muted">{LANES[1].sub}</span>
        </div>
        <Packet wire={1} />
        <div className={`mc-node server${activeNode('server')}`}>
          <b>Server</b>
          <span className="small muted">{LANES[2].sub}</span>
        </div>
      </div>
      <ol className="mc-msgs" aria-label="Messages">
        {visible.map((m, i) => {
          const rightward = COL[m.from] < COL[m.to];
          const latest = i === visible.length - 1 && !done;
          const lane = `${m.from} → ${m.to}`;
          return (
            <li
              key={i}
              ref={i === visible.length - 1 ? end : undefined}
              className={`mc-msg ${m.tone}${latest ? ' latest' : ''}`}
            >
              {m.detail ? (
                <details>
                  <summary>
                    <span className="mc-arrow">{rightward ? '→' : '←'}</span>
                    <span className="mc-label">{m.label}</span>
                    <span className="mc-hop small muted">{lane}</span>
                  </summary>
                  <pre className="mc-detail">{m.detail}</pre>
                </details>
              ) : (
                <div className="mc-msg-head">
                  <span className="mc-arrow">{rightward ? '→' : '←'}</span>
                  <span className="mc-label">{m.label}</span>
                  <span className="mc-hop small muted">{lane}</span>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="mc-flow-bar small">
        <button className="btn small" onClick={() => setPlaying((p) => !p)} disabled={done}>
          {playing && !done ? 'Pause' : 'Play'}
        </button>
        <button
          className="btn small"
          onClick={() => {
            setPlaying(false);
            setShown((n) => Math.min(n + 1, messages.length));
          }}
          disabled={done}
        >
          Step
        </button>
        <button
          className="btn small"
          onClick={() => {
            setShown(0);
            setPlaying(true);
          }}
        >
          Replay
        </button>
        <span className="muted">
          {Math.min(shown, messages.length)} / {messages.length} messages
        </span>
      </div>
    </div>
  );
}
