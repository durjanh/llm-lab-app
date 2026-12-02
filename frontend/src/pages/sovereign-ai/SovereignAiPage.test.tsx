// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sovereignAiService, type ModelPlace, type SovereignInfo } from '@/services/sovereignAiService';
import SovereignAiPage, { verdict } from './SovereignAiPage';

const place = (model: string, over: Partial<ModelPlace>): ModelPlace => ({
  model,
  kind: 'claude',
  provider: 'Anthropic',
  headquarters: 'United States',
  runs_in: 'United States',
  region: 'us',
  in_eu: false,
  local: false,
  us_law: true,
  note: 'Sent to the United States.',
  ...over,
});
const LOCAL = place('ai/local', {
  kind: 'local',
  runs_in: 'This machine',
  local: true,
  us_law: false,
  note: 'Never leaves.',
});
const CLAUDE = place('claude-haiku-5-5', {});
const GPT = place('gpt-eu', {
  kind: 'gpt',
  runs_in: 'Azure swedencentral, in Sweden',
  in_eu: true,
  note: 'In the EU, not sovereign.',
});
const INFO: SovereignInfo = { models: [LOCAL, CLAUDE, GPT], residency: {}, samples: ['Sample task.'], max_models: 2 };

const page = () =>
  render(
    <MemoryRouter>
      <SovereignAiPage />
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('verdict', () => {
  it('separates where data is processed from who the provider answers to', () => {
    expect(verdict(LOCAL)).toEqual({ label: 'Sovereign: never leaves this machine', tone: 'good' });
    expect(verdict(GPT).label).toBe('In the EU, under US law');
    expect(verdict({ ...GPT, us_law: false }).label).toBe('In the EU'); // an EU provider in the EU
    expect(verdict(CLAUDE)).toEqual({ label: 'Leaves the EU', tone: 'bad' });
    // found in review: an unset region was shown as leaving the EU, a fact the lab does not have
    expect(verdict({ ...GPT, in_eu: false, region: 'unknown' }).label).toBe('Location not known');
    expect(verdict({ ...CLAUDE, kind: 'unknown' }).label).toBe('Location not known');
  });
});

describe('the sovereign AI page', () => {
  it('lists where each model runs, runs a task, and shows a refusal beside the answers', async () => {
    vi.spyOn(sovereignAiService, 'info').mockResolvedValue(INFO);
    const run = vi.spyOn(sovereignAiService, 'run').mockResolvedValue({
      results: [
        {
          model: 'ai/local',
          where: LOCAL,
          text: 'Local answer.',
          ms: 1500,
          input_tokens: 10,
          output_tokens: 20,
          cost_usd: 0,
        },
        { model: 'claude-haiku-5-5', where: CLAUDE, error: 'runs outside this consumer’s rule', ms: 3 },
      ],
      spent_usd: 0,
    });
    page();
    expect(await screen.findByText('Sent to the United States.')).toBeTruthy(); // the table's note
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true, false]); // the first two, up to the limit
    expect(boxes[2].disabled).toBe(true); // the limit is reached
    fireEvent.click(boxes[1]); // untick Claude
    expect(boxes[2].disabled).toBe(false);
    fireEvent.click(boxes[2]);
    fireEvent.click(screen.getByRole('button', { name: 'Sample task.' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run on 2 models' })));
    expect(run).toHaveBeenCalledWith('Sample task.', ['ai/local', 'gpt-eu']);
    expect(screen.getByText('Local answer.')).toBeTruthy();
    expect(screen.getByText('runs outside this consumer’s rule')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'control layer' }).getAttribute('href')).toBe('/control-layer');
  });

  it('marks a cut-off answer, and still shows what a refused reply cost', async () => {
    // Found in review: a refusal looked like an empty answer, and a cut-off one like a whole answer.
    vi.spyOn(sovereignAiService, 'info').mockResolvedValue(INFO);
    vi.spyOn(sovereignAiService, 'run').mockResolvedValue({
      results: [
        {
          model: 'ai/local',
          where: LOCAL,
          text: 'The start of',
          cut_off: true,
          ms: 900,
          input_tokens: 5,
          output_tokens: 800,
          cost_usd: 0,
        },
        {
          model: 'claude-haiku-5-5',
          where: CLAUDE,
          text: '',
          error: 'The model refused this task, so there is no answer.',
          ms: 400,
          input_tokens: 5,
          output_tokens: 2,
          cost_usd: 0.0001,
        },
      ],
      spent_usd: 0.0001,
    });
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Sample task.' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run on 2 models' })));
    expect(screen.getByText(/Cut off at the token limit/)).toBeTruthy();
    expect(screen.getByText('The model refused this task, so there is no answer.')).toBeTruthy();
    expect(screen.getByText(/5 in, 2 out · \$0\.0001/)).toBeTruthy();
  });

  it('shows why a run or the info failed', async () => {
    vi.spyOn(sovereignAiService, 'info').mockResolvedValue({ ...INFO, samples: [], max_models: 4 });
    vi.spyOn(sovereignAiService, 'run').mockRejectedValue(new Error('budget used up'));
    page();
    const task = await screen.findByLabelText('Task');
    expect((screen.getByRole('button', { name: /Run on 3 models/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(task, {
      target: { value: 'A long task that goes well past sixty characters so the chip shortens it' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run on 3 models' })));
    expect(screen.getByText('budget used up')).toBeTruthy();
    cleanup();
    vi.spyOn(sovereignAiService, 'info').mockRejectedValue(new Error('backend down'));
    page();
    expect(await screen.findByText('backend down')).toBeTruthy();
  });

  it('shortens a long sample on its chip', async () => {
    const long = 'x'.repeat(80);
    vi.spyOn(sovereignAiService, 'info').mockResolvedValue({ ...INFO, samples: [long] });
    page();
    expect(await screen.findByRole('button', { name: `${'x'.repeat(58)}…` })).toBeTruthy();
  });
});
