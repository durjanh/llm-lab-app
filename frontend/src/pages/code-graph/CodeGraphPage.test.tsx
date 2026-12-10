// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeGraphService, type CodeGraph, type GraphMeta } from '@/services/codeGraphService';
import { statusService } from '@/services/statusService';
import CodeGraphPage from './CodeGraphPage';

// The canvas and its force simulation need a real browser; the page is what is under test here.
vi.mock('./GraphCanvas', async () => {
  const { forwardRef } = await import('react');
  return {
    KIND_COLOUR: { folder: '#000', file: '#000', class: '#000', interface: '#000', function: '#000', method: '#000' },
    EDGE_COLOUR: { contains: '#000', imports: '#000', calls: '#000', extends: '#000' },
    GraphCanvas: forwardRef(() => <div data-testid="canvas" />),
  };
});

const META: GraphMeta = {
  id: 'g1',
  label: 'This lab',
  files: 1,
  counts: { file: 1 },
  edge_counts: {},
  took_s: 0.1,
  notes: [],
  at: 0,
};
const GRAPH: CodeGraph = { id: 'g1', nodes: [], edges: [], counts: {}, edge_counts: {}, notes: [], files: 1, took_s: 0.1 };

beforeEach(() => {
  vi.spyOn(codeGraphService, 'info').mockResolvedValue({ sources: [], model: 'm', limits: { files: 1, archive_mb: 1 } });
  vi.spyOn(codeGraphService, 'analyseLab').mockResolvedValue(META);
  vi.spyOn(codeGraphService, 'graph').mockResolvedValue(GRAPH);
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    default_model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'gpt-5.4-mini'],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the code graph page', () => {
  it('offers each model in the picker, naming the Azure OpenAI ones, and shows what has been spent', async () => {
    render(<CodeGraphPage />);
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'claude-haiku-5-5' })).toBeTruthy();
    expect(screen.getByText('Spent here: $0.0000')).toBeTruthy();
  });

  it('adds the cost of an answer to what has been spent', async () => {
    vi.spyOn(codeGraphService, 'ask').mockResolvedValue({
      answer: 'It is capped.',
      steps: [],
      used: [],
      cost_usd: 0.0123,
      model: 'claude-haiku-5-5',
    });
    render(<CodeGraphPage />);
    await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' });
    const sample = screen.getByRole('button', { name: 'How is spending tracked and capped?' });
    await waitFor(() => expect((sample as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(sample);
    expect(await screen.findByText('Spent here: $0.0123')).toBeTruthy();
  });

  it('shows the server message when reading the code fails', async () => {
    vi.spyOn(codeGraphService, 'analyseLab').mockRejectedValue(new Error('Analysis failed'));
    render(<CodeGraphPage />);
    expect(await screen.findByText('Analysis failed')).toBeTruthy();
  });
});
