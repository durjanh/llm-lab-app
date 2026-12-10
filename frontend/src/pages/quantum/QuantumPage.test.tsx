// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import courses from '@/pages/courses/courses.json';
import QuantumPage from './QuantumPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const page = () =>
  render(
    <MemoryRouter>
      <QuantumPage />
    </MemoryRouter>,
  );

describe('the quantum page', () => {
  it('measures a qubit, and clears the result when the angle moves', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.3); // below 0.5: every measurement gives 1
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Measure it 100 times' }));
    expect(screen.getByText(/0 came out 0 and 100 came out 1/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Angle θ/), { target: { value: '0' } });
    expect(screen.queryByText(/came out 0/)).toBeNull();
    expect(screen.getAllByText('100%').length).toBeGreaterThan(0); // all on 0 now
  });

  it("compares search costs and applies Mosca's test", () => {
    page();
    fireEvent.change(screen.getByLabelText(/Items to search/), { target: { value: '12' } });
    expect(screen.getByText('500 billion tries')).toBeTruthy();
    expect(screen.getByText(/At risk: x \+ y = 15 is more than z = 12/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/z: years until quantum/), { target: { value: '16' } });
    expect(screen.getByText(/a margin of 1 year\./)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/z: years until quantum/), { target: { value: '20' } });
    expect(screen.getByText(/a margin of 5 years/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/x: years the data/), { target: { value: 'abc' } });
    expect(screen.getByText(/x \+ y = 5/)).toBeTruthy(); // a non-number counts as 0
    fireEvent.change(screen.getByLabelText(/y: years to move/), { target: { value: '99' } });
    expect(screen.getByText(/x \+ y = 50/)).toBeTruthy(); // capped at 50
    expect(screen.getByRole('link', { name: 'web assessment' }).getAttribute('href')).toBe('/pentest');
  });

  it('points to the free quantum computing courses in the course directory', () => {
    page();
    const link = screen.getByRole('link', { name: /course directory under quantum computing/ });
    expect(link.getAttribute('href')).toBe('/courses?q=quantum%20computing');
    const quantum = courses.courses.filter((c) => c.topics.includes('quantum computing'));
    expect(new Set(quantum.map((c) => c.provider))).toEqual(
      new Set(['IBM', 'Microsoft', 'MIT', 'Andy Matuschak and Michael Nielsen']),
    );
    expect(quantum.every((c) => c.lab?.some((l) => l.path === '/quantum'))).toBe(true);
  });
});
