/* Four tool calls run three ways, as arithmetic (plan) and for real on stand-in tools that only wait (runTools). */

export interface Tool {
  name: string;
  ms: number;
  after?: string; // a tool whose result this one needs, when the dependency is switched on
}

export const TOOLS: Tool[] = [
  { name: 'get_weather', ms: 600 },
  { name: 'search_flights', ms: 1400 },
  { name: 'search_hotels', ms: 1100, after: 'search_flights' },
  { name: 'get_exchange_rate', ms: 400 },
];

export type Way = 'turns' | 'queue' | 'together';

export interface Bar {
  label: string;
  kind: 'model' | 'tool';
  row: number;
  start: number;
  end: number;
}

/** The tools in groups that can run at the same time: a tool that needs another's result waits for the next group. */
export function waves(tools: Tool[], linked: boolean): Tool[][] {
  const later = linked ? tools.filter((t) => t.after) : [];
  const first = tools.filter((t) => !later.includes(t));
  return later.length ? [first, later] : [first];
}

/** When each model turn and tool call starts and ends. `turns` asks for one tool a turn; the other two ask for a whole
 *  group in one reply, and your code runs it one after another (`queue`) or at the same time (`together`). */
export function plan(
  way: Way,
  tools: Tool[],
  linked: boolean,
  modelMs: number,
): { bars: Bar[]; ms: number; turns: number } {
  const groups =
    way === 'turns'
      ? waves(tools, linked)
          .flat()
          .map((t) => [t])
      : waves(tools, linked);
  const bars: Bar[] = [];
  let now = 0;
  let turns = 0;
  const model = (label: string) => {
    bars.push({ label, kind: 'model', row: 0, start: now, end: now + modelMs });
    now += modelMs;
    turns += 1;
  };
  for (const group of groups) {
    model('model asks');
    const from = now;
    group.forEach((t) => {
      const start = way === 'together' ? from : now;
      bars.push({ label: t.name, kind: 'tool', row: 1 + tools.indexOf(t), start, end: start + t.ms });
      now = Math.max(now, start + t.ms);
    });
  }
  model('model answers');
  return { bars, ms: now, turns };
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Runs the stand-in tools and returns the time it really took. allSettled, not all: one failed tool must not lose the
 *  results of the others. */
export async function runTools(tools: Tool[], linked: boolean, together: boolean): Promise<number> {
  const started = performance.now();
  for (const group of waves(tools, linked)) {
    if (together) await Promise.allSettled(group.map((t) => wait(t.ms)));
    else for (const t of group) await wait(t.ms);
  }
  return performance.now() - started;
}
