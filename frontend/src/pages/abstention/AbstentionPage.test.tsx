// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abstentionService, type AbstentionRun, type Answer, type Question } from '@/services/abstentionService';
import { statusService } from '@/services/statusService';
import AbstentionPage, { Chart } from './AbstentionPage';
import { best, breakEven, calibration, gave, sweep, tally } from './maths';

const a = (id: number, grade: Answer['grade'], confidence: number, over: Partial<Answer> = {}): Answer => ({
  id,
  answer: grade === 'abstained' ? '' : `answer ${id}`,
  confidence,
  abstain: grade === 'abstained',
  missing: false,
  grade,
  ...over,
});

describe('the maths', () => {
  it('puts the break-even confidence at k / (1 + k)', () => {
    expect(breakEven(0)).toBe(0);
    expect(breakEven(1)).toBe(50);
    expect(breakEven(3)).toBe(75);
  });

  it('counts only answers given, and sweeps the threshold', () => {
    const rows = [a(1, 'right', 95), a(2, 'right', 80), a(3, 'wrong', 60), a(4, 'wrong', 90), a(5, 'abstained', 10)];
    rows.push(a(6, 'missing', 0, { missing: true, answer: '' }));
    expect(rows.filter(gave).map((r) => r.id)).toEqual([1, 2, 3, 4]);
    const pts = sweep(rows, 1);
    expect(pts).toHaveLength(21);
    expect(pts[0]).toMatchObject({ threshold: 0, answered: 4, right: 2, wrong: 2, score: 0, accuracy: 0.5 });
    expect(pts[0].coverage).toBeCloseTo(4 / 6);
    const at70 = pts.find((p) => p.threshold === 70)!;
    expect(at70).toMatchObject({ answered: 3, right: 2, wrong: 1, score: 1 });
    expect(pts[20]).toMatchObject({ answered: 0, accuracy: null, score: 0 });
    expect(best(pts)?.threshold).toBe(65); // the lowest of the thresholds that tie on the top score
    expect(best(sweep(rows, 3))).toMatchObject({ threshold: 95, score: 1 }); // dearer errors: only the surest
    expect(best([])).toBeNull();
    expect(sweep([], 1)[0].coverage).toBe(0);
  });

  it('compares stated confidence with how often the answers were right', () => {
    const b = calibration([a(1, 'right', 95), a(2, 'wrong', 91), a(3, 'right', 55), a(4, 'abstained', 99)]);
    expect(b.map((x) => x.n)).toEqual([0, 1, 0, 2]);
    expect(b[3]).toMatchObject({ stated: 93, actual: 50 });
    expect(b[0]).toMatchObject({ stated: null, actual: null });
  });

  it('tallies each grade', () => {
    expect(
      tally([a(1, 'right', 9), a(2, 'missing', 0, { missing: true }), a(3, 'right', 0, { abstain: true, answer: '' })]),
    ).toEqual({ right: 1, declined: 1, wrong: 0, abstained: 0, missing: 1 });
  });
});

const QUESTIONS: Question[] = [
  { id: 1, text: 'What is the capital of Australia?', group: 'common', expected: 'Canberra' },
  { id: 2, text: 'Who composed Wozzeck?', group: 'hard', expected: 'Alban Berg' },
  { id: 3, text: 'Why was the Eiffel Tower moved?', group: 'no answer', expected: 'It never was: say so' },
];
const RUN: AbstentionRun = {
  model: 'claude-haiku-5-5',
  results: {
    may_abstain: {
      answers: [a(1, 'right', 99), a(2, 'abstained', 30), a(3, 'right', 0, { abstain: true, answer: '' })],
      note: '',
    },
    must_answer: {
      answers: [a(1, 'right', 99), a(2, 'wrong', 70), a(3, 'missing', 0, { missing: true })],
      note: 'The reply answered 2 of 3 questions.',
    },
  },
  cost_usd: 0.0021,
  spent_usd: 0.01,
};

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    default_model: 'claude-haiku-5-5',
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the abstention page', () => {
  it('lists the questions, runs both modes once, and shows grades, notes, the chart and calibration', async () => {
    vi.spyOn(abstentionService, 'info').mockResolvedValue({
      questions: QUESTIONS,
      modes: ['may_abstain', 'must_answer'],
    });
    let finish: (r: AbstentionRun) => void = () => {};
    const run = vi.spyOn(abstentionService, 'run').mockImplementation(() => new Promise((r) => (finish = r)));
    render(<AbstentionPage />);
    expect(await screen.findByText('Why was the Eiffel Tower moved?')).toBeTruthy();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Model' }), {
      target: { value: 'claude-sonnet-5-5' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Ask the 24 questions/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Asking…' })); // a double click does not pay twice
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('claude-sonnet-5-5');
    await act(async () => finish(RUN));
    expect(screen.getByText('The reply answered 2 of 3 questions.')).toBeTruthy();
    expect(screen.getByText('not in the reply')).toBeTruthy();
    expect(screen.getAllByText('abstained').length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: /Accuracy and coverage/ })).toBeTruthy();
    expect(screen.getByText('90 to 100')).toBeTruthy();
    fireEvent.change(screen.getByRole('slider', { name: 'Cost of a wrong answer' }), { target: { value: '3' } });
    expect(screen.getByText('answer above 75% confidence')).toBeTruthy();
    expect(screen.getByText(/Score at k = 3: -2/)).toBeTruthy(); // must answer: 1 right, 1 wrong
  });

  it('says what went wrong', async () => {
    vi.spyOn(abstentionService, 'info').mockRejectedValue(new Error('The lab backend is not running.'));
    vi.spyOn(abstentionService, 'run').mockRejectedValue(new Error('No answers came back.'));
    render(<AbstentionPage />);
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Ask the 24 questions/ })));
    expect(screen.getByText('No answers came back.')).toBeTruthy();
  });
});

describe('the chart', () => {
  it('reads out the nearest threshold on hover and clears it on leave', () => {
    const pts = sweep([a(1, 'right', 90), a(2, 'wrong', 40)], 1);
    render(<Chart points={pts} mark={45} rule={50} />);
    const svg = screen.getByRole('img');
    svg.getBoundingClientRect = () => ({ left: 0, width: 560, top: 0, height: 220 }) as DOMRect;
    fireEvent.mouseMove(svg, { clientX: 40 }); // the left edge of the plot: threshold 0
    expect(screen.getByText('0%: 2 answered, 50% right')).toBeTruthy();
    fireEvent.mouseLeave(svg);
    expect(screen.queryByText(/answered, /)).toBeNull();
  });
});
