// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import QuartetFigure from './QuartetFigure';

afterEach(cleanup);

describe('the quartet figure', () => {
  it('shows four ways to store eight values, and new values on request', () => {
    const { container } = render(<QuartetFigure random={() => 0.1} />);
    expect(screen.getByText('Paired 4:8 (Blackwell)')).toBeTruthy();
    expect(screen.getByText(/allows 6 masks and elementwise 2:4 allows 36/)).toBeTruthy();
    expect(container.querySelectorAll('td.lr-q.both, td.lr-q.a2').length).toBeGreaterThan(0);
    const before = container.querySelector('tbody tr td')!.textContent;
    fireEvent.click(screen.getByRole('button', { name: 'New values' }));
    expect(container.querySelector('tbody tr td')!.textContent).not.toBe(before);
    fireEvent.change(screen.getByLabelText(/Fine grid p/), { target: { value: '0.5' } });
    expect((screen.getByLabelText(/Fine grid p/) as HTMLSelectElement).value).toBe('0.5');
  });
});
