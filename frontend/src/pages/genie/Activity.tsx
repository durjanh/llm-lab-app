import { useEffect, useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import type { GenieStep, GenieWorking } from '@/services';

/* What Genie did to answer, line by line: every model turn with its tokens and cost, and every tool call with what went
   in and what came back. Open while it works, with the step under way at the end; folded to one line afterwards. */

export const seconds = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const isTool = (s: { kind?: string }) => s.kind !== 'model';

/** Whole seconds since `since` last changed, while it is not null. */
function useSeconds(since: unknown): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(0);
    if (since === null) return;
    const started = Date.now();
    const timer = setInterval(() => setNow(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return now;
}

/** The whole log in one line: "2 model turns · 3 tool calls · 12.3 s · 4,210 tokens · $0.0011". */
export function summary(steps: GenieStep[], ms?: number, cost?: number): string {
  const tools = steps.filter(isTool).length;
  const turns = steps.length - tools;
  const tokens = steps.reduce((n, s) => n + (s.tokens_in ?? 0) + (s.tokens_out ?? 0), 0);
  return [
    turns && count(turns, 'model turn'),
    tools && count(tools, 'tool call'),
    ms !== undefined && seconds(ms),
    tokens && `${tokens.toLocaleString('en-GB')} tokens`,
    cost !== undefined && (cost ? `$${cost.toFixed(4)}` : 'free'),
  ]
    .filter(Boolean)
    .join(' · ');
}

function Part({ title, text }: { title: string; text: string }) {
  return (
    <div className="ga-part">
      <div className="ga-part-head">
        <span>{title}</span>
        <CopyButton className="ga-copy" text={text} />
      </div>
      <pre>{text}</pre>
    </div>
  );
}

function Line({ step }: { step: GenieStep }) {
  const parts: [string, string | undefined][] = [
    ['Reasoning', step.thinking],
    ['SQL', step.sql],
    ['Python', step.code],
    ['Input', step.sql || step.code ? undefined : step.input],
    ['Result the model read', step.output],
  ];
  const shown = parts.filter((p): p is [string, string] => !!p[1]);
  const facts = [
    step.model,
    step.tokens_in !== undefined &&
      `${step.tokens_in.toLocaleString('en-GB')} tokens in${step.cached ? `, ${step.cached.toLocaleString('en-GB')} from cache` : ''}`,
    step.tokens_out !== undefined && `${step.tokens_out.toLocaleString('en-GB')} out`,
    !!step.cost_usd && `$${step.cost_usd.toFixed(4)}`,
  ].filter(Boolean);
  const head = (
    <>
      <span className="ga-label">{step.label}</span>{' '}
      <span className="ga-detail">{step.detail || facts.join(' · ')}</span>
      {step.ms !== undefined && <span className="ga-ms">{seconds(step.ms)}</span>}
    </>
  );
  return (
    <li className={`${isTool(step) ? 'tool' : 'model'}${step.error ? ' bad' : ''}`}>
      {shown.length || (step.detail && facts.length) ? (
        <details>
          <summary>{head}</summary>
          {step.detail && facts.length > 0 && <p className="ga-facts">{facts.join(' · ')}</p>}
          {shown.map(([title, text]) => (
            <Part key={title} title={title} text={text} />
          ))}
        </details>
      ) : (
        <div className="ga-row">{head}</div>
      )}
    </li>
  );
}

export function Activity({
  steps,
  working = null,
  running = false,
  ms,
  cost,
}: {
  steps: GenieStep[];
  working?: GenieWorking | null;
  running?: boolean;
  ms?: number;
  cost?: number;
}) {
  const [chosen, setChosen] = useState<boolean | null>(null); // the person's own choice wins over open-while-running
  const total = useSeconds(running ? 'run' : null);
  const step = useSeconds(running ? working : null);
  const open = chosen ?? running;
  if (!running && !steps.length) return null;
  return (
    <div className={`ga${running ? ' running' : ''}`}>
      <button type="button" className="ga-head" aria-expanded={open} onClick={() => setChosen(!open)}>
        <span className="ga-state" aria-hidden="true" />
        <span className="ga-title">{running ? (working?.label ?? 'Starting') : 'Activity'}</span>
        <span className="ga-sum">{running ? `${total} s` : summary(steps, ms, cost)}</span>
        <span className="ga-chevron" aria-hidden="true" />
      </button>
      {open && (
        <ol className="ga-list">
          {steps.map((s, i) => (
            <Line key={i} step={s} />
          ))}
          {running && working && (
            <li className="now">
              <div className="ga-row">
                <span className="ga-label">{working.label}…</span> <span className="ga-detail">{working.detail}</span>
                <span className="ga-ms">{step} s</span>
              </div>
            </li>
          )}
        </ol>
      )}
    </div>
  );
}
