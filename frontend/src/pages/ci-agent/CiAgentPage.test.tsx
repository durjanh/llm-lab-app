// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import CiAgentPage from './CiAgentPage';
import { ALL_OFF, ALL_ON, AREAS, OVERHEAD, SCENARIOS, simulate, total, type Push } from './ciAgent';

const pushes: Push[] = [
  { note: 'a page, and its test fails', changes: ['frontend'], fails: ['frontend'] },
  { note: 'the fix', changes: ['frontend'] },
  { note: 'nothing the checks read', changes: [] },
];

describe('the costed pushes', () => {
  it('runs every area from nothing on every push when nothing is saved', () => {
    const costs = simulate(pushes, ALL_OFF);
    const all = AREAS.reduce((m, a) => m + a.minutes + a.setup, OVERHEAD);
    expect(costs.map((c) => c.runs)).toEqual([
      ['backend', 'frontend', 'stack'],
      ['backend', 'frontend', 'stack'],
      ['backend', 'frontend', 'stack'],
    ]);
    expect(costs[0].total).toBeCloseTo(all, 1);
    expect(costs[0].failed).toEqual(['frontend']);
  });

  it('leaves out what the branch never touched, and skips what passed since it last changed', () => {
    const since = simulate(pushes, { ...ALL_OFF, since: true });
    expect(since[0]).toMatchObject({ runs: ['frontend'], left: ['backend', 'stack'], skipped: [] });
    expect(since[2].runs).toEqual(['frontend']); // without skip, a touched area runs again on every push

    const on = simulate(pushes, ALL_ON);
    expect(on.map((c) => c.runs)).toEqual([['frontend'], ['frontend'], []]); // a failed area runs again
    expect(on[2]).toMatchObject({ skipped: ['frontend'], setup: 0, checks: 0, total: OVERHEAD });

    const skipOnly = simulate([{ note: '', changes: ['stack'] }], { ...ALL_OFF, skip: true });
    expect(skipOnly[0]).toMatchObject({ runs: ['stack'], skipped: ['backend', 'frontend'], left: [] });
  });

  it('restores installs from cache, only for the areas that run', () => {
    const [c] = simulate([{ note: '', changes: ['frontend'] }], { ...ALL_OFF, since: true, cache: true });
    expect(c.setup).toBeCloseTo(AREAS.find((a) => a.id === 'frontend')!.cachedSetup);
    const [all] = simulate([{ note: '', changes: ['frontend'] }], { ...ALL_OFF, cache: true });
    expect(all.setup).toBeCloseTo(AREAS.reduce((m, a) => m + a.cachedSetup, 0));
  });

  it('saves time on every sample branch', () => {
    for (const s of SCENARIOS) {
      expect(total(simulate(s.pushes, ALL_ON))).toBeLessThan(total(simulate(s.pushes, ALL_OFF)) / 2);
    }
  });
});

describe('the page', () => {
  afterEach(cleanup);

  it('costs the chosen branch and updates as the savings are turned off', () => {
    render(<CiAgentPage />);
    const first = SCENARIOS[0];
    const on = total(simulate(first.pushes, ALL_ON));
    const off = total(simulate(first.pushes, ALL_OFF));
    expect(screen.getByText(`${on} minutes`)).toBeTruthy();
    expect(document.querySelector('.ca-total')!.textContent).toContain(`against ${off} with no savings:`);
    expect(document.body.textContent).toContain('Frontend typecheck, tests and build (fails)');

    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    expect(screen.getByText(`${off} minutes`)).toBeTruthy();
    expect(document.querySelector('.ca-total')!.textContent).toMatch(/no savings\.$/);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'docs' } });
    expect(document.body.textContent).toContain('Fixes a stack example');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'unknown' } }); // falls back to the first
    expect(document.body.textContent).toContain(first.pushes[0].note);
  });

  it('says nothing runs when a push changes nothing a check reads', () => {
    render(<CiAgentPage />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'docs' } });
    const pushes = [...document.querySelectorAll('.ca-pushes li')].map((li) => li.textContent);
    expect(pushes[0]).toContain('Nothing to run');
    expect(pushes[2]).toContain('Stack examples: skipped, passed before');
  });
});
