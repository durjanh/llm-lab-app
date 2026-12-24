// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AgentsPage from './AgentsPage';
import { ParallelCalls } from './ParallelCalls';
import { plan, TOOLS, waves } from './toolTimings';

vi.mock('./engine', () => ({ mount: () => {} }));

const sum = (ms: number[]) => ms.reduce((a, b) => a + b, 0);
const all = sum(TOOLS.map((t) => t.ms)); // 3500
const slowest = Math.max(...TOOLS.map((t) => t.ms)); // 1400

describe('the timings', () => {
  it('counts a model turn per tool, or per group, and one to answer', () => {
    expect(plan('turns', TOOLS, false, 1000)).toMatchObject({ ms: all + 5000, turns: 5 });
    expect(plan('queue', TOOLS, false, 1000)).toMatchObject({ ms: all + 2000, turns: 2 });
    expect(plan('together', TOOLS, false, 1000)).toMatchObject({ ms: slowest + 2000, turns: 2 });
  });

  it('makes a tool that needs another’s result wait for the next turn', () => {
    expect(waves(TOOLS, true).map((g) => g.map((t) => t.name))).toEqual([
      ['get_weather', 'search_flights', 'get_exchange_rate'],
      ['search_hotels'],
    ]);
    const p = plan('together', TOOLS, true, 1000);
    expect(p).toMatchObject({ ms: 1400 + 1100 + 3000, turns: 3 });
    const at = (name: string) => p.bars.find((b) => b.label === name)!;
    expect(at('search_hotels').start).toBeGreaterThan(at('search_flights').end);
    expect(at('get_weather').start).toBe(at('search_flights').start); // the others still overlap
    expect(plan('turns', TOOLS, true, 1000).ms).toBe(all + 5000); // one a turn: the order changes, not the time
  });
});

describe('the demo', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it('draws the three ways to one scale and follows the controls', () => {
    render(<ParallelCalls />);
    expect(screen.getByRole('img', { name: 'One tool a turn: 8.5 s, 5 model turns' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Asked and run together: 3.4 s, 2 model turns' })).toBeTruthy();
    expect(screen.getByText('2.5× faster')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('One model turn'), { target: { value: '2000' } });
    expect(screen.getByRole('img', { name: 'One tool a turn: 13.5 s, 5 model turns' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('img', { name: 'Asked and run together: 8.5 s, 3 model turns' })).toBeTruthy();
  });

  it('really runs the tools both ways, once for a double click', async () => {
    render(<ParallelCalls />);
    const button = screen.getByRole('button', { name: 'Time the tools for real' });
    act(() => {
      button.click();
      button.click();
    });
    expect(screen.getByRole('status').textContent).toBe('Running them one after another…');
    await tick(all);
    expect(screen.getByRole('status').textContent).toBe('Running them together… One after another: 3.50 s.');
    await tick(slowest);
    expect(screen.getByRole('status').textContent).toBe(' One after another: 3.50 s. Together: 1.40 s, 2.5× faster.');
    fireEvent.click(screen.getByRole('checkbox')); // the times were for the other arrangement
    expect(screen.getByRole('status').textContent).toBe('');
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it('stops quietly when the page is left, at either stage', async () => {
    const errors = vi.spyOn(console, 'error');
    for (const before of [100, all + 100]) {
      const { unmount } = render(<ParallelCalls />);
      fireEvent.click(screen.getByRole('button', { name: 'Time the tools for real' }));
      await tick(before);
      unmount();
      await tick(all + slowest);
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('is on the agents page, where the speed-ups table links to it', () => {
    const { container } = render(<AgentsPage />);
    expect(container.querySelector('#parallel-calls')).not.toBeNull();
  });
});
