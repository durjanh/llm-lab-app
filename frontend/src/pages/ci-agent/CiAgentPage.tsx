import { useState } from 'react';
import { CodeBlock } from '@/components/CodeBlock';
import { highlight } from '@/components/highlight';
import { ALL_OFF, AREAS, GATES, SCENARIOS, simulate, total, type AreaId, type PushCost, type Savings } from './ciAgent';
import './ci-agent.css';

/* CI for coding agents: why CI built for people wastes an agent's time, the three fixes, a branch's pushes costed
   with each fix on or off, and the CI-fixing agent this repository runs. Everything here runs in the browser. */

const SAVINGS: [keyof Savings, string, string][] = [
  ['since', 'Only what the branch changes', 'Areas the branch never touches are left out (--since the base branch).'],
  ['skip', 'Never the same work twice', 'An area unchanged since it last passed is skipped, its coverage report kept.'],
  ['cache', 'No set-up waste', 'Installs come from cache on their lock files; Node only when the frontend runs.'],
];

const LABEL: Record<AreaId, string> = Object.fromEntries(AREAS.map((a) => [a.id, a.label])) as Record<AreaId, string>;

const COMMANDS = `./tools/ci.sh --list                  # what would run, and why; runs nothing
./tools/ci.sh                         # the areas changed since they last passed
./tools/ci.sh --since origin/main     # only what this branch changes, as its pull request's CI does
./tools/ci.sh frontend                # one area
./tools/coverage.sh                   # the coverage gate: every changed line covered`;

function What({ cost }: { cost: PushCost }) {
  const parts = [
    ...cost.runs.map((a) => `${LABEL[a]}${cost.failed.includes(a) ? ' (fails)' : ''}`),
    ...cost.skipped.map((a) => `${LABEL[a]}: skipped, passed before`),
  ];
  return <>{parts.length ? parts.join('; ') : 'Nothing to run'}</>;
}

const minutes = (n: number) => `${n} minute${n === 1 ? '' : 's'}`;

export default function CiAgentPage() {
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id);
  const [savings, setSavings] = useState<Savings>({ since: true, skip: true, cache: true });
  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];
  const costs = simulate(scenario.pushes, savings);
  const naive = simulate(scenario.pushes, ALL_OFF);
  const most = Math.max(...naive.map((c) => c.total), ...costs.map((c) => c.total));
  const saved = total(naive) - total(costs);

  return (
    <main className="page-ci-agent">
      <div className="kicker">Cost and operations · CI for coding agents</div>
      <h1>CI that a coding agent can afford</h1>
      <p className="lede">
        A coding agent pushes far more often than a person, and waits for CI each time. CI built for people runs every
        check from a clean machine on every push, so most of that wait is work already done. Three changes fix it: run
        CI on demand from the command line, never do the same work twice, and waste nothing on set-up. Stripe also caps
        its agents at two CI rounds before a person takes over. This repository does all four.
      </p>

      <section className="ca-ideas">
        <div className="ca-box">
          <h2>Run it from the command line</h2>
          <p>
            <code>tools/ci.py</code> is the CI: GitHub Actions calls it, and so can you or an agent, before pushing. An
            agent that runs it locally finds its own failures in seconds, so CI confirms rather than discovers.
          </p>
        </div>
        <div className="ca-box">
          <h2>Never the same work twice</h2>
          <p>
            Each area (backend, frontend, stack) has a fingerprint: a hash of every file it reads. When an area passes,
            the fingerprint and its coverage report are kept, locally and in CI&apos;s cache. An unchanged area is
            skipped and its report reused, so the coverage gate still sees it.
          </p>
        </div>
        <div className="ca-box">
          <h2>No set-up waste</h2>
          <p>
            CI plans first, with the runner&apos;s own Python, then installs only what the plan needs. The virtual
            environment and <code>node_modules</code> are cached on their lock files, so a run restores them in seconds
            instead of installing them.
          </p>
        </div>
      </section>

      <section className="ca-sim" aria-labelledby="ca-sim-h">
        <h2 id="ca-sim-h">A branch&apos;s pushes, costed</h2>
        <p className="muted">
          Minutes of CI for each push, with each saving on or off, against CI with none of them (grey). The minutes are
          this lab&apos;s own, rounded.
        </p>
        <div className="ca-row">
          <label>
            Branch{' '}
            <select value={scenario.id} onChange={(e) => setScenarioId(e.target.value)}>
              {SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="ca-row">
          {SAVINGS.map(([key, label, why]) => (
            <label key={key} className="ca-toggle" title={why}>
              <input
                type="checkbox"
                checked={savings[key]}
                onChange={(e) => setSavings({ ...savings, [key]: e.target.checked })}
              />{' '}
              {label}
            </label>
          ))}
        </div>
        <ol className="ca-pushes">
          {costs.map((c, i) => (
            <li key={i}>
              <div className="ca-push-head">
                <b>Push {i + 1}.</b> {scenario.pushes[i].note}
              </div>
              <div
                className="ca-bars"
                role="img"
                aria-label={`${c.total} minutes, against ${naive[i].total} with no savings`}
              >
                <div className="ca-bar ca-bar-naive" style={{ width: `${(naive[i].total / most) * 100}%` }} />
                <div className="ca-bar ca-bar-now" style={{ width: `${(c.total / most) * 100}%` }} />
                <span className="ca-min">{c.total} min</span>
              </div>
              <div className="small muted">
                <What cost={c} />
              </div>
            </li>
          ))}
        </ol>
        <p className="ca-total">
          <b>{minutes(total(costs))}</b> for the branch, against {total(naive)} with no savings
          {saved > 0 ? `: ${Math.round((saved / total(naive)) * 100)}% less waiting.` : '.'}
        </p>
        <details>
          <summary>The same as a table</summary>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Push</th>
                  <th>Runs</th>
                  <th>Set-up</th>
                  <th>Checks</th>
                  <th>Total</th>
                  <th>No savings</th>
                </tr>
              </thead>
              <tbody>
                {costs.map((c, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>{c.runs.join(', ') || 'none'}</td>
                    <td>{c.setup.toFixed(1)}</td>
                    <td>{c.checks.toFixed(1)}</td>
                    <td>{c.total}</td>
                    <td>{naive[i].total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section className="ca-box">
        <h2>Try it here</h2>
        <p>
          The same commands CI runs. Each prints what it will run and why before it starts, and remembers what passed in{' '}
          <code>generated/ci-cache/</code>.
        </p>
        <CodeBlock html={highlight(COMMANDS, 'shell')} />
      </section>

      <section aria-labelledby="ca-agent-h">
        <h2 id="ca-agent-h">The agent that fixes a failed run</h2>
        <p>
          When CI fails on a pull request&apos;s branch, <code>.github/workflows/ci-fix.yml</code> starts Claude Code
          with the end of the failed log. The agent reproduces the failure with <code>./tools/ci.sh</code>, fixes the
          cause, runs the checks until they pass and writes a summary. The workflow, not the agent, then checks the
          change, commits it with a <code>CI-Fix-Round</code> trailer, pushes, starts CI again and comments on the pull
          request. After two rounds it stops and hands over.
        </p>
        <h3>What it checks before spending anything</h3>
        <ol className="ca-gates">
          {GATES.map(([name, why]) => (
            <li key={name}>
              <b>{name}.</b> {why}
            </li>
          ))}
        </ol>
        <h3>What keeps it safe</h3>
        <ul>
          <li>
            The agent runs in a job whose GitHub token can only read. Its tools are Read, Edit, Write, search and the CI
            scripts, and it cannot write the CI, git&apos;s own files or the installed packages. Its change leaves the
            job as a patch: a separate job applies it to a fresh checkout and checks it with the main branch&apos;s copy
            of the checker, and only that job can push.
          </li>
          <li>
            <code>tools/ci_fix.py guard</code> refuses a change to the CI itself (the workflows, the CI scripts, the
            test and build config) and a deleted test, so the agent cannot make CI pass by weakening it.
          </li>
          <li>
            The CI script drops the API key from the environment the tests run in. The branch&apos;s own code still runs
            on the same machine as the key, as in any CI with secrets, which is why forks never qualify.
          </li>
          <li>A spending cap on each run, and the push is never forced: if a person pushed meanwhile, theirs wins.</li>
        </ul>
        <h3>Why two rounds</h3>
        <p>
          A failure an agent has not fixed in two tries is usually one it has misread. A third try costs as much as the
          first and rarely ends differently; a person with the two summaries in front of them is quicker.
        </p>
      </section>
    </main>
  );
}
