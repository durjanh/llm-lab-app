// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from '@/testing/router';
import { modelFailoverService, type Pool } from '@/services/modelFailoverService';
import ModelFailoverPage, { Breaker } from './ModelFailoverPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the model failover page', () => {
  it('shows the server message when the failover details cannot load', async () => {
    vi.spyOn(modelFailoverService, 'info').mockRejectedValue(new Error('Failover unavailable'));
    vi.spyOn(modelFailoverService, 'list').mockResolvedValue({ conversations: [] } as never);
    vi.spyOn(modelFailoverService, 'catalog').mockReturnValue(new Promise(() => {}));
    render(
      <Router>
        <ModelFailoverPage />
      </Router>,
    );
    expect(await screen.findByText(/Failover unavailable/)).toBeTruthy();
  });

  it('counts an open breaker down with its own clock, and becomes half-open when the wait is over', () => {
    vi.useFakeTimers();
    const fetchedAt = Date.now();
    const pool = { name: 'primary', state: 'open', retry_in_s: 3 } as Pool;
    const { container, rerender } = render(<Breaker pool={pool} fetchedAt={fetchedAt} />);
    expect(container.textContent).toBe('open 3 s');
    act(() => vi.advanceTimersByTime(1000));
    expect(container.textContent).toBe('open 2 s');
    act(() => vi.advanceTimersByTime(2000));
    expect(container.textContent).toBe('half-open');
    // A fresh fetch after the badge's clock last ticked does not count time twice, or count backwards
    rerender(<Breaker pool={{ ...pool, retry_in_s: 5 }} fetchedAt={Date.now() + 500} />);
    expect(container.textContent).toBe('open 5 s');
  });

  it('does not tick for a closed breaker', () => {
    vi.useFakeTimers();
    const set = vi.spyOn(globalThis, 'setInterval');
    render(<Breaker pool={{ name: 'primary', state: 'closed', retry_in_s: 0 } as Pool} fetchedAt={Date.now()} />);
    expect(screen.getByText('closed')).toBeTruthy();
    expect(set).not.toHaveBeenCalled();
  });

  it('shows each pool with its breaker once the details load', async () => {
    const pool = (name: string, state: Pool['state']) =>
      ({
        name,
        model: `${name}-model`,
        provider: 'claude',
        note: '',
        context_tokens: 200000,
        state,
        retry_in_s: 30,
        cooldown_s: 30,
        failures: 0,
        successes: 0,
        last_error: '',
        faults: [],
      }) as Pool;
    const router = {
      pools: [pool('primary', 'open'), pool('backup', 'closed')],
      cooldown_s: 30,
      short_retry_s: 2,
      faults: [],
    };
    vi.spyOn(modelFailoverService, 'info').mockResolvedValue({
      router,
      storage: { kind: 'local', where: 'generated/' },
      examples: [],
      compaction: { compact_at: 0.8, compact_max_tokens: 800, keep_recent: 4, compact_model: 'backup-model' },
      limits: { message: 4000, iterations: 6 },
      estimate: '',
      handbook: [],
    } as never);
    vi.spyOn(modelFailoverService, 'list').mockResolvedValue({ conversations: [] } as never);
    vi.spyOn(modelFailoverService, 'catalog').mockReturnValue(new Promise(() => {}));
    vi.spyOn(modelFailoverService, 'router').mockResolvedValue(router as never);
    vi.spyOn(modelFailoverService, 'lab').mockReturnValue(new Promise(() => {}));
    render(
      <Router>
        <ModelFailoverPage />
      </Router>,
    );
    expect((await screen.findAllByText(/^open \d+ s$/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText('closed').length).toBeGreaterThan(0);
  });
});
