// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import RiskPredictionPage, { aucText, perCancer } from './RiskPredictionPage';

afterEach(cleanup);

function page() {
  return render(
    <MemoryRouter>
      <RiskPredictionPage />
    </MemoryRouter>,
  );
}

const section = (heading: string) => screen.getByRole('heading', { name: heading }).closest('section') as HTMLElement;
const cells = (table: HTMLElement, row: number) =>
  within(within(table).getAllByRole('row')[row])
    .getAllByRole('cell')
    .map((c) => c.textContent);

describe('the cancer risk page', () => {
  it('says plainly that the cohort is invented and nothing here is medical advice', () => {
    page();
    expect(screen.getByText(/Every woman here is invented/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'scan explainer' }).getAttribute('href')).toBe('/scan-explainer');
  });

  it('shows the one-year score rising with missed cancers while the questionnaire model stays put', () => {
    page();
    const s = section('Prediction, or detection a year late?');
    const table = within(s).getByRole('table');
    const before = cells(table, 2); // the image model's row
    const questionnaire = cells(table, 1);
    fireEvent.change(within(s).getByRole('slider'), { target: { value: '0.6' } });
    expect(within(s).getByText('60%')).toBeTruthy();
    const after = cells(table, 2);
    expect(Number(after[1])).toBeGreaterThan(Number(before[1]) + 0.05);
    expect(cells(table, 1)).toEqual(questionnaire);
  });

  it('offers extra screening to the top group and compares the models with chance', () => {
    page();
    const s = section('Who is offered extra screening?');
    const table = within(s).getByRole('table');
    expect(cells(table, 1)[0]).toBe('At random (expected, not counted)');
    expect(cells(table, 1)[2]).toBe('10%');
    fireEvent.change(within(s).getByRole('slider'), { target: { value: '0.2' } });
    expect(cells(table, 1)[1]).toBe((4000).toLocaleString());
    expect(cells(table, 1)[2]).toBe('20%');
    const imageShare = Number((cells(table, 3)[2] ?? '').split('%')[0]);
    expect(imageShare).toBeGreaterThan(20);
  });

  it('shows the second hospital under-predicted, and fixed in level by recalibrating', () => {
    page();
    const s = section('The same model at another hospital');
    const second = () =>
      within(s)
        .getByRole('img', { name: /Second hospital/ })
        .getAttribute('aria-label') ?? '';
    const [predicted, observed] = (second().match(/predicted ([\d.]+)% against ([\d.]+)%/) ?? []).slice(1).map(Number);
    expect(observed).toBeGreaterThan(predicted);
    fireEvent.click(within(s).getByRole('checkbox'));
    const [p2, o2] = (second().match(/predicted ([\d.]+)% against ([\d.]+)%/) ?? []).slice(1).map(Number);
    expect(Math.abs(p2 - o2)).toBeLessThan(0.15);
    fireEvent.change(within(s).getByRole('combobox'), { target: { value: 'questionnaire' } });
    expect(
      within(s)
        .getByRole('img', { name: /Where it was fitted/ })
        .querySelectorAll('circle'),
    ).toHaveLength(10);
  });

  it('reports each density group with the cancers its figure rests on', () => {
    page();
    const table = within(section('Does it work as well for everyone?')).getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    expect(cells(table, 1)[0]).toBe('A');
  });
});

describe('the numbers in the tables', () => {
  it('says n/a and none found rather than NaN or Infinity for a group with no cancers', () => {
    expect(aucText(Number.NaN)).toBe('n/a');
    expect(aucText(0.7234)).toBe('0.72');
    expect(perCancer(2000, 0)).toBe('none found');
    expect(perCancer(2000, 40)).toBe('50');
  });
});
