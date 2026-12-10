// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusService } from '@/services/statusService';
import { tabularService, type TabularInfo, type TabularTable } from '@/services/tabularService';
import TabularPage from './TabularPage';

const INFO: TabularInfo = {
  samples: [{ id: 'churn', label: 'Churn', about: 'Who leaves' }],
  ready: true,
  setup: '',
  model: 'claude-haiku-5-5',
  limits: { upload_mb: 5, rows: 50000, train_rows: 10000, columns: 500 },
};

const TABLE: TabularTable = {
  table_id: 't1',
  name: 'churn.csv',
  rows: 2,
  columns: [{ name: 'left', type: 'category', distinct: 2, missing: 0, examples: ['yes', 'no'] }],
  preview: [['left'], ['yes']],
};

beforeEach(() => {
  vi.spyOn(tabularService, 'info').mockResolvedValue(INFO);
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    models: ['claude-haiku-5-5', 'gpt-5.4-mini'],
    default_model: 'claude-haiku-5-5',
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the tabular page', () => {
  it('offers each model once a table is loaded, naming the Azure OpenAI ones', async () => {
    vi.spyOn(tabularService, 'sample').mockResolvedValue(TABLE);
    render(<TabularPage />);
    const sample = await screen.findByRole('button', { name: 'Churn' });
    await act(async () => fireEvent.click(sample));
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
  });

  it('totals the cost of the model calls once both models have run', async () => {
    vi.spyOn(tabularService, 'sample').mockResolvedValue(TABLE);
    vi.spyOn(tabularService, 'suggest').mockResolvedValue({
      target: 'left',
      task: 'classification',
      why: 'It is the outcome.',
      tries: [],
      cost_usd: 0.0042,
    });
    const side = { metrics: { accuracy: 0.9 }, fit_s: 1, predict_s: 1, sample: [] };
    vi.spyOn(tabularService, 'run').mockImplementation(async (_t, _g, _k, _m, onEvent) => {
      onEvent({
        type: 'result',
        result: {
          task: 'classification',
          target: 'left',
          rows: 2,
          train_rows: 1,
          test_rows: 1,
          columns: 1,
          dropped_columns: [],
          results: { tabpfn: side, gradient_boosting: side },
          versions: { tabpfn: '2', weights: 'v2' },
        },
      });
      onEvent({ type: 'done', explanation: 'Both did well.', tries: [], cost_usd: 0.0011 });
    });
    render(<TabularPage />);
    const sample = await screen.findByRole('button', { name: 'Churn' });
    await act(async () => fireEvent.click(sample));
    const ask = await screen.findByRole('button', { name: /Suggest a target/ });
    await act(async () => fireEvent.click(ask));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run both models' })));
    expect(await screen.findByText('Both did well.')).toBeTruthy();
    expect(screen.getByText(/Model calls on this page: \$0\.0053\./)).toBeTruthy();
  });

  it('shows the message when loading a table fails', async () => {
    vi.spyOn(tabularService, 'sample').mockRejectedValue(new Error('No such sample.'));
    render(<TabularPage />);
    const sample = await screen.findByRole('button', { name: 'Churn' });
    await act(async () => fireEvent.click(sample));
    expect(await screen.findByText('No such sample.')).toBeTruthy();
  });
});
