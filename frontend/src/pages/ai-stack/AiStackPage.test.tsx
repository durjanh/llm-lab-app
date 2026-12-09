// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import AiStackPage from './AiStackPage';
import { AREAS, ENGINEERING } from './stack';

afterEach(cleanup);

describe('AI stack page', () => {
  it('shows both charts, the engineering one with all 31 libraries in its own folder', () => {
    render(<AiStackPage />);
    const eng = ENGINEERING.flatMap((a) => a.tools);
    expect(eng).toHaveLength(31);
    expect(eng.every((t) => t.where[0][0].startsWith('examples/stack/engineering/'))).toBe(true);
    expect(screen.getByRole('heading', { name: 'Engineering libraries' })).toBeTruthy();
    expect(screen.getByText('CadQuery')).toBeTruthy();
    expect(screen.getByText('ReqIF')).toBeTruthy();
    const total = AREAS.flatMap((a) => a.tools).length + eng.length;
    expect(screen.getByRole('button', { name: `All (${total})` })).toBeTruthy();
  });

  it('filters both charts by status', () => {
    render(<AiStackPage />);
    fireEvent.click(screen.getByRole('button', { name: /needs a key or setup/ }));
    expect(screen.getByText('PyMAPDL')).toBeTruthy();
    expect(screen.queryByText('CadQuery')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Simulation and optimisation' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '3D CAD' })).toBeNull();
  });
});

describe('AI stack page, engineering section', () => {
  it('hides the engineering section when the filter leaves none of its tools', () => {
    render(<AiStackPage />);
    fireEvent.click(screen.getByRole('button', { name: /explained/ }));
    expect(screen.getByText('vLLM')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Engineering libraries' })).toBeNull();
  });
});
