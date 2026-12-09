// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Go, Router } from '@/testing/router';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAGES } from '../registry';
import AiEngineeringPage, { advance, arrowPath, edge } from './AiEngineeringPage';
import { CONCEPTS, LAYERS } from './concepts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the concepts', () => {
  it('are twenty, numbered in order, across the six layers', () => {
    expect(CONCEPTS.map((c) => c.n)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(new Set(CONCEPTS.map((c) => c.layer))).toEqual(new Set(LAYERS));
  });

  it('draw every box inside the frame, with no two boxes overlapping', () => {
    for (const c of CONCEPTS) {
      for (const b of c.boxes) {
        const w = (b.w ?? 120) / 2;
        expect(b.x - w, `${c.name}: ${b.id}`).toBeGreaterThanOrEqual(0);
        expect(b.x + w, `${c.name}: ${b.id}`).toBeLessThanOrEqual(640);
        expect(b.y - 20, `${c.name}: ${b.id}`).toBeGreaterThanOrEqual(0);
        expect(b.y + 20, `${c.name}: ${b.id}`).toBeLessThanOrEqual(240);
      }
      for (const a of c.boxes)
        for (const b of c.boxes) {
          if (a === b) continue;
          const apart = Math.abs(a.x - b.x) >= ((a.w ?? 120) + (b.w ?? 120)) / 2 || Math.abs(a.y - b.y) >= 40;
          expect(apart, `${c.name}: ${a.id} overlaps ${b.id}`).toBe(true);
        }
    }
  });

  it('only light boxes and move along arrows that exist, and link only to lab pages that exist', () => {
    const paths = new Set(PAGES.map((p) => p.path));
    for (const c of CONCEPTS) {
      const ids = new Set(c.boxes.map((b) => b.id));
      const arrows = new Set(c.arrows.map(([a, b]) => `${a}>${b}`));
      for (const [a, b] of c.arrows) expect(ids.has(a) && ids.has(b), `${c.name}: ${a}>${b}`).toBe(true);
      for (const s of c.steps) {
        expect(
          s.on.every((id) => ids.has(id)),
          `${c.name}: ${s.caption}`,
        ).toBe(true);
        for (const [a, b] of s.flow ?? []) expect(arrows.has(`${a}>${b}`), `${c.name}: ${a}>${b}`).toBe(true);
      }
      expect(c.labs.length).toBeGreaterThan(0);
      for (const [, href] of c.labs) expect(paths.has(href), `${c.name}: ${href}`).toBe(true);
    }
  });
});

describe('the geometry', () => {
  const box = { id: 'a', label: '', x: 100, y: 100, w: 100 };
  it('starts an arrow at the edge of a box, not its centre', () => {
    expect(edge(box, 300, 100)).toEqual([150, 100]);
    expect(edge(box, 100, 200)).toEqual([100, 120]);
    expect(edge(box, 100, 100)).toEqual([100, 100]);
    expect(arrowPath(box, { ...box, id: 'b', x: 300 })).toBe('M150.0,100.0 L250.0,100.0');
  });

  it('moves to the next step, then the next concept, and wraps round at the end', () => {
    expect(advance(0, 0)).toEqual([0, 1]);
    expect(advance(0, CONCEPTS[0].steps.length - 1)).toEqual([1, 0]);
    expect(advance(19, CONCEPTS[19].steps.length - 1)).toEqual([0, 0]);
  });
});

describe('the page', () => {
  it('steps forward and back, opens a concept from the list, and plays on its own', () => {
    vi.useFakeTimers();
    render(<AiEngineeringPage />, { wrapper: Router });
    expect(screen.getByRole('heading', { name: '1. Tokenisation' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '← Back' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
    expect(screen.getByText(/Step 2 of 4/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(screen.getByText(/Step 1 of 4/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Circuit breaker/ }));
    expect(screen.getByRole('heading', { name: '16. Circuit breaker' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Model failover' }).getAttribute('href')).toBe('/model-failover');
    fireEvent.click(screen.getByRole('button', { name: '← Back' })); // from step 1, back to the last step of 15
    expect(screen.getByRole('heading', { name: '15. Checkpointing' })).toBeTruthy();
    expect(screen.getByText(/Step 3 of 3/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => vi.advanceTimersByTime(2600));
    expect(screen.getByRole('heading', { name: '16. Circuit breaker' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText(/Step 1 of 4/)).toBeTruthy();
  });

  it('moves dots along the arrows of the step, and leaves them out with reduced motion', () => {
    const { container, unmount } = render(<AiEngineeringPage />, { wrapper: Router });
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
    expect(container.querySelectorAll('.ae-dot').length).toBe(1);
    unmount();
    const media = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce') })) as unknown as typeof window.matchMedia;
    const still = render(<AiEngineeringPage />, { wrapper: Router });
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
    expect(still.container.querySelectorAll('.ae-dot').length).toBe(0);
    expect(still.container.querySelectorAll('.ae-arrow.on').length).toBe(1);
    window.matchMedia = media;
  });
});

describe('opening a concept from the site search', () => {
  it('opens the concept in ?concept=, follows a new one, and ignores a number that is not a concept', () => {
    render(
      <MemoryRouter initialEntries={['/ai-engineering?concept=16']}>
        <Go to="/ai-engineering?concept=3" />
        <AiEngineeringPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: '16. Circuit breaker' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(screen.getByRole('heading', { name: '3. KV cache' })).toBeTruthy();
    cleanup();
    render(
      <MemoryRouter initialEntries={['/ai-engineering?concept=99']}>
        <AiEngineeringPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: '1. Tokenisation' })).toBeTruthy();
  });
});

it('returns to the concept when the same one is picked again from the site search', () => {
  // found in review: the same ?concept= twice did nothing after moving on to another concept
  render(
    <MemoryRouter initialEntries={['/ai-engineering?concept=5']}>
      <Go to="/ai-engineering?concept=5" />
      <AiEngineeringPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Circuit breaker/ }));
  fireEvent.click(screen.getByRole('button', { name: 'go' }));
  expect(screen.getByRole('heading', { name: '5. Continuous batching' })).toBeTruthy();
});
