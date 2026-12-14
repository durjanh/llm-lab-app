// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import Ai200Page from './Ai200Page';

/* What AI-200's map says. Its links, wrapper and switcher are checked with every exam map in examMap.test.tsx. */

afterEach(cleanup);

const skillRows = (root: HTMLElement) => root.querySelectorAll('.ca-table tbody tr:not(.ca-group)');

describe('Ai200Page', () => {
  it('lists all 27 skills in the study guide, with its own weight ranges rather than the midpoints behind the bars', () => {
    const { container } = render(<Ai200Page />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'AI-200: Developing AI Cloud Solutions on Azure',
    );
    expect(skillRows(container)).toHaveLength(27);
    const shown = [...container.querySelectorAll('.ca-weight .num')].map((n) => n.textContent);
    expect(shown).toEqual(['20–25%', '25–30%', '20–25%', '20–25%']);
    expect(container.textContent).not.toMatch(/22\.5|27\.5/);
  });

  it('numbers each skill by its place in its functional group', () => {
    const { container } = render(<Ai200Page />);
    const first = container.querySelectorAll('#domain-2 tbody tr:not(.ca-group) .ca-id');
    expect([...first].slice(0, 3).map((n) => n.textContent)).toEqual(['1', '2', '3']);
  });

  it('marks skills run in Azure as such, and filters to them', () => {
    const { container } = render(<Ai200Page />);
    const chip = screen.getByRole('button', { name: /^in Azure \(\d+\)$/ });
    fireEvent.click(chip);
    const shown = skillRows(container);
    expect(shown.length).toBe(Number(chip.textContent!.match(/\d+/)![0]));
    for (const row of shown) expect(row.querySelector('.ca-tag')!.textContent).toBe('in Azure');
  });

  it('says the guide names Python and not C#', () => {
    render(<Ai200Page />);
    expect(screen.getByText(/names Python as the language and does not mention C# or \.NET/)).toBeTruthy();
  });
});
