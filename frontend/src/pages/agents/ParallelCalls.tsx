import { useEffect, useRef, useState } from 'react';
import { plan, runTools, TOOLS, type Way } from './toolTimings';

/* The same four tools called one a turn, asked for together but run in turn, and run together: drawn to one scale, and
   timed for real on stand-in tools. */

const WAYS: { way: Way; name: string; how: string }[] = [
  {
    way: 'turns',
    name: 'One tool a turn',
    how: 'The model asks for one tool, reads the result, then asks for the next.',
  },
  {
    way: 'queue',
    name: 'Asked together, run in turn',
    how: 'The model asks for them all in one reply, but your loop runs them one by one.',
  },
  {
    way: 'together',
    name: 'Asked and run together',
    how: 'One reply asks for them all, and your code runs them at the same time.',
  },
];
const W = 640;
const ROW = 15;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function ParallelCalls() {
  const [linked, setLinked] = useState(false);
  const [model, setModel] = useState(1000);
  const [timed, setTimed] = useState<{ queue: number; together?: number } | null>(null);
  const [running, setRunning] = useState('');
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const plans = WAYS.map((w) => ({ ...w, ...plan(w.way, TOOLS, linked, model) }));
  const longest = Math.max(...plans.map((p) => p.ms));
  const best = plans[2];

  async function time() {
    if (busy.current) return;
    busy.current = true;
    setTimed(null);
    setRunning('Running them one after another…');
    const queue = await runTools(TOOLS, linked, false);
    if (alive.current) {
      setTimed({ queue });
      setRunning('Running them together…');
      const together = await runTools(TOOLS, linked, true);
      if (alive.current) {
        setTimed({ queue, together });
        setRunning('');
      }
    }
    busy.current = false;
  }

  return (
    <section id="parallel-calls">
      <h2>What parallel tool calls save</h2>
      <p>
        Planning a trip needs four lookups. Asking for them together saves twice: the slow tools overlap, and the model
        takes fewer turns, each of which also sends the whole conversation again. It only works for calls that do not
        need each other's results. Make the hotel search wait for the flight's arrival date and see what is lost.
      </p>
      <div className="card pc">
        <div className="row">
          <label>
            <input
              type="checkbox"
              checked={linked}
              disabled={!!running}
              onChange={(e) => {
                setLinked(e.target.checked);
                setTimed(null); // measured for the other arrangement
              }}
            />{' '}
            The hotel search needs the flight's date
          </label>
          <label>
            One model turn{' '}
            <input
              type="range"
              min={200}
              max={3000}
              step={200}
              value={model}
              aria-label="One model turn"
              onChange={(e) => setModel(+e.target.value)}
            />{' '}
            <b>{seconds(model)}</b>
          </label>
        </div>
        {plans.map((p) => (
          <div key={p.way} className="pc-way">
            <div className="pc-head">
              <b>{p.name}</b>
              <span className="small muted">
                {seconds(p.ms)} · {p.turns} model turns
              </span>
            </div>
            <p className="small muted">{p.how}</p>
            <svg
              viewBox={`0 0 ${W} ${ROW * (TOOLS.length + 1)}`}
              role="img"
              aria-label={`${p.name}: ${seconds(p.ms)}, ${p.turns} model turns`}
            >
              {p.bars.map((b, i) => (
                <rect
                  key={i}
                  className={b.kind}
                  x={(b.start / longest) * W}
                  y={b.row * ROW + 1}
                  width={((b.end - b.start) / longest) * W}
                  height={ROW - 3}
                  rx={2}
                >
                  <title>{`${b.label}: ${seconds(b.start)} to ${seconds(b.end)}`}</title>
                </rect>
              ))}
            </svg>
          </div>
        ))}
        <p className="small">
          <span className="pc-key model" /> model turn <span className="pc-key tool" /> tool call, one row each:{' '}
          {TOOLS.map((t) => `${t.name} ${seconds(t.ms)}`).join(', ')}. Asking for and running them together is{' '}
          <b>{(plans[0].ms / best.ms).toFixed(1)}× faster</b> than one a turn here. The times are examples; the longest
          tool sets the pace.
        </p>
        <div className="row">
          <button className="btn primary" disabled={!!running} onClick={() => void time()}>
            Time the tools for real
          </button>
          <span className="small" role="status">
            {running}
            {timed &&
              ` One after another: ${(timed.queue / 1000).toFixed(2)} s.` +
                (timed.together === undefined
                  ? ''
                  : ` Together: ${(timed.together / 1000).toFixed(2)} s, ${(timed.queue / timed.together).toFixed(1)}× faster.`)}
          </span>
        </div>
        <p className="small muted">
          The button runs four stand-in tools that only wait, in your browser, without a model. In your own loop,
          collect every result even when one fails (<code>Promise.allSettled</code>, or <code>asyncio.gather</code> with{' '}
          <code>return_exceptions=True</code>), send them all back in one message, and keep calls that write to the same
          place in order.
        </p>
      </div>
    </section>
  );
}
