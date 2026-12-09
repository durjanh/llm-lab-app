/* The model behind the CI-for-agents page: a branch's pushes, and the minutes CI spends on each, with each of the three
   savings on or off. The minutes are this lab's own, rounded; nothing here calls a model or GitHub. */

export type AreaId = 'backend' | 'frontend' | 'stack';

export interface Area {
  id: AreaId;
  label: string;
  minutes: number; // the area's checks
  setup: number; // installing what it needs, from nothing
  cachedSetup: number; // restoring the same from cache when the lock file is unchanged
}

export const AREAS: Area[] = [
  { id: 'backend', label: 'Backend tests', minutes: 4, setup: 1.5, cachedSetup: 0.2 },
  { id: 'frontend', label: 'Frontend typecheck, tests and build', minutes: 1.5, setup: 1, cachedSetup: 0.2 },
  { id: 'stack', label: 'Stack examples', minutes: 0.2, setup: 0, cachedSetup: 0 },
];

/** Checkout and the plan: paid on every run, whatever else is saved. */
export const OVERHEAD = 0.3;

export interface Push {
  note: string;
  changes: AreaId[]; // the areas whose files this push changes
  fails?: AreaId[]; // the areas whose checks fail on this push
}

export interface Scenario {
  id: string;
  label: string;
  pushes: Push[];
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'frontend-fix',
    label: 'An agent fixes a page',
    pushes: [
      { note: 'First attempt: a page and its test', changes: ['frontend'], fails: ['frontend'] },
      { note: 'Fixes the test it broke', changes: ['frontend'] },
      { note: 'Review comment: rename a prop', changes: ['frontend'] },
    ],
  },
  {
    id: 'full-stack',
    label: 'A feature across backend and page',
    pushes: [
      { note: 'Route, service and page', changes: ['backend', 'frontend'], fails: ['backend'] },
      { note: 'Fixes the backend test', changes: ['backend'] },
      { note: 'Polishes the page', changes: ['frontend'] },
      { note: 'Adds a missing test for the page', changes: ['frontend'] },
    ],
  },
  {
    id: 'docs',
    label: 'Mostly docs',
    pushes: [
      { note: 'Edits the README', changes: [] },
      { note: 'Fixes a stack example', changes: ['stack'] },
      { note: 'Edits the README again', changes: [] },
    ],
  },
];

export interface Savings {
  since: boolean; // run only the areas the branch changes
  skip: boolean; // skip an area unchanged since it last passed
  cache: boolean; // restore installs from cache, and set up only what will run
}

export const ALL_ON: Savings = { since: true, skip: true, cache: true };
export const ALL_OFF: Savings = { since: false, skip: false, cache: false };

export interface PushCost {
  runs: AreaId[];
  skipped: AreaId[]; // looked at, unchanged since it last passed
  left: AreaId[]; // not changed by the branch at all
  setup: number;
  checks: number;
  total: number;
  failed: AreaId[];
}

/**
 * Minutes for each push. An area must run when its files changed since it last passed (on main, before the branch,
 * everything passed). `since` leaves out areas the branch never touched; `skip` skips the rest that are unchanged;
 * `cache` restores installs and installs nothing for an area that does not run.
 */
export function simulate(pushes: Push[], s: Savings): PushCost[] {
  const touched = new Set<AreaId>();
  const dirty = new Set<AreaId>(); // changed since the area last passed
  return pushes.map((push) => {
    push.changes.forEach((a) => {
      touched.add(a);
      dirty.add(a);
    });
    const considered = AREAS.filter((a) => !s.since || touched.has(a.id));
    const runs = considered.filter((a) => !s.skip || dirty.has(a.id));
    const failed = runs.filter((a) => push.fails?.includes(a.id)).map((a) => a.id);
    runs.forEach((a) => {
      if (!failed.includes(a.id)) dirty.delete(a.id);
    });
    const installs = s.cache ? runs : AREAS;
    const setup = installs.reduce((m, a) => m + (s.cache ? a.cachedSetup : a.setup), 0);
    const checks = runs.reduce((m, a) => m + a.minutes, 0);
    return {
      runs: runs.map((a) => a.id),
      skipped: considered.filter((a) => !runs.includes(a)).map((a) => a.id),
      left: AREAS.filter((a) => !considered.includes(a)).map((a) => a.id),
      setup,
      checks,
      total: round(OVERHEAD + setup + checks),
      failed,
    };
  });
}

export const total = (costs: PushCost[]) => round(costs.reduce((m, c) => m + c.total, 0));

const round = (n: number) => Math.round(n * 10) / 10;

/** The checks the fixing agent's workflow makes before it spends anything, in order, as the page lists them. */
export const GATES: [string, string][] = [
  ['Turned on', 'The repository variable CI_FIX_AGENT is on, and the API key is a secret, not in the code.'],
  ['A failure', 'The CI run failed; a cancelled or passing run is left alone.'],
  ['Not a fork', "The branch is in this repository: a fork's code would run beside the secret."],
  ['Not main', 'The agent never commits to main.'],
  ['A pull request', 'There is an open pull request for the branch, to comment on.'],
  ['Still the tip', 'Nobody has pushed since the failure; if they have, their CI decides.'],
  ['Under the cap', 'The branch has had fewer than two fix rounds, counted from its commits.'],
];
