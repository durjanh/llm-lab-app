// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeGraphService } from '@/services/codeGraphService';
import { softwareErasService } from '@/services/softwareErasService';
import { statusService } from '@/services/statusService';
import { fakeCanvas } from './fakeCanvas';
import { TEST } from './sentiment';
import SoftwareErasPage from './SoftwareErasPage';

// Small snapshots: the real ones are checked by the tool's own test.
vi.mock('./data/github.json?raw', () => {
  const group = (g: string, extra: string[]) =>
    Array.from({ length: 6 }, (_, i) => [
      `${g}/p${i}`,
      100 - i,
      'Go',
      [`${g}-a`, `${g}-b`, ...extra],
      `About ${g}${i}`,
    ]);
  return {
    default: JSON.stringify({
      taken: '2026-12-18',
      repos: [...group('web', []), ...group('chat', ['llm']), ['x/y', 1, '', [], '']],
    }),
  };
});
vi.mock('./data/models.json?raw', () => ({
  default: JSON.stringify({
    taken: '2026-12-18',
    tasks: ['', 'text-generation'],
    relations: ['finetune', 'adapter', 'quantized', 'merge'],
    alone: 7,
    models: [
      ['a/base', 5000, 9, 1, -1, []],
      ['a/tuned', 400, 9, 1, 0, [0]],
      ['b/tuned-gguf', 300, 9, 1, 2, [1]],
      ['c/unlisted', null, null, 0, -1, []],
      ['c/mix', 20, 1, 1, 3, [1, 3]],
      ['c/how', 10, 1, 1, -1, [0]],
    ],
  }),
}));

const right = (n: number) => ({
  model: 'claude-haiku-5-5',
  cost_usd: 0.0003,
  results: TEST.map((r, i) => ({
    positive: i < n ? r.positive : null,
    reply: '',
    error: i === TEST.length - 1 && n < i ? 'overloaded' : null,
  })),
});

beforeEach(() => {
  fakeCanvas();
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    default_model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'ai/qwen3.5:9b'],
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const card = (title: RegExp) => screen.getByRole('heading', { name: title }).closest('section')!;

describe('one job, three programs', () => {
  it('scores the rules as their words change, and the weights as their examples do', () => {
    render(<SoftwareErasPage />);
    const rules = within(card(/^1.0/));
    fireEvent.change(rules.getByLabelText('Good words'), { target: { value: '' } });
    fireEvent.change(rules.getByLabelText('Bad words'), { target: { value: '' } });
    expect(rules.getByText(/of 24 right/).textContent).toBe('12 of 24 right'); // no words: all positive, half right
    fireEvent.change(rules.getByLabelText('Bad words'), { target: { value: 'awful noisy weak slow money' } });
    expect(rules.getByText(/of 24 right/).textContent).toBe('17 of 24 right'); // the new words catch five more
    const weights = within(card(/^2.0/));
    expect(weights.getByText(/Labelled examples: 60/)).toBeTruthy();
    const learned = weights.getByText(/weights learned/).textContent;
    fireEvent.change(weights.getByRole('slider'), { target: { value: '8' } });
    expect(weights.getByText(/Labelled examples: 8/)).toBeTruthy();
    expect(weights.getByText(/weights learned/).textContent).not.toBe(learned);
  });

  it('runs the prompt without and with examples, and keeps both scores to compare', async () => {
    const classify = vi
      .spyOn(softwareErasService, 'classify')
      .mockResolvedValueOnce(right(20))
      .mockResolvedValueOnce(right(24));
    render(<SoftwareErasPage />);
    const prompt = within(card(/^3.0/));
    expect(await prompt.findByText('24 paid calls, one per review')).toBeTruthy();
    fireEvent.click(prompt.getByRole('button', { name: 'Run the prompt' }));
    expect(await prompt.findByText(/0 examples, Claude Haiku 5.5: 20 right, \$0.0003/)).toBeTruthy();
    expect(screen.getByText('✗ overloaded')).toBeTruthy();
    expect(prompt.queryByText(/You have changed the program/)).toBeNull();
    fireEvent.change(prompt.getByLabelText('Examples in the prompt'), { target: { value: '1' } });
    expect(prompt.getByText(/You have changed the program/)).toBeTruthy(); // found in review: an old score by a new prompt
    fireEvent.change(prompt.getByLabelText('Instruction'), { target: { value: 'Label it.' } });
    fireEvent.click(prompt.getByRole('button', { name: 'Run the prompt' }));
    expect(await prompt.findByText(/1 example, Claude Haiku 5.5: 24 right/)).toBeTruthy();
    expect(classify.mock.calls[1][0]).toMatch(/^Label it\.\n\nExample 1/);
    expect(classify.mock.calls[1][0]).not.toContain('Example 2');
    expect(classify.mock.calls[1].slice(1)).toEqual([TEST.map((r) => r.text), 'claude-haiku-5-5']);
    fireEvent.change(prompt.getByLabelText('Model'), { target: { value: 'ai/qwen3.5:9b' } });
    expect(prompt.getByText('24 free calls, one per review')).toBeTruthy();
  });

  it('tries a review of your own on all three, and says why a run failed', async () => {
    const classify = vi
      .spyOn(softwareErasService, 'classify')
      .mockResolvedValueOnce({ ...right(0), results: [{ positive: false, reply: '', error: null }] });
    render(<SoftwareErasPage />);
    await screen.findByText('24 paid calls, one per review');
    const own = screen.getByLabelText('Your own review');
    fireEvent.change(own, { target: { value: 'Great, it broke' } });
    expect(screen.getByRole('status').textContent).toMatch(/^1.0 says positive, 2.0 says \w+\.$/);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the prompt' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('3.0 says negative'));
    expect(classify.mock.calls[0][1]).toEqual(['Great, it broke']);
    fireEvent.change(own, { target: { value: 'Great, it works' } });
    expect(screen.getByRole('status').textContent).not.toContain('3.0'); // the answer was about other words
    classify.mockRejectedValueOnce(new Error('the cap was reached'));
    fireEvent.click(screen.getByRole('button', { name: 'Ask the prompt' }));
    expect(await screen.findByText('the cap was reached')).toBeTruthy();
  });

  it('still works without the backend, and says what needs it', async () => {
    vi.spyOn(statusService, 'status').mockRejectedValue(new Error('offline'));
    render(<SoftwareErasPage />);
    expect(screen.getByText('Needs the backend and a model')).toBeTruthy();
    expect(await screen.findByText('2 countries, 12 projects')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Name the countries with a model' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('the map of code', () => {
  const map = () => within(card(/a map of code/));

  it('lists countries, finds projects, and shows what each is like', async () => {
    render(<SoftwareErasPage />);
    expect(await screen.findByText('2 countries, 12 projects')).toBeTruthy();
    expect(map().getByText(/Snapshot of 2026-12-18. 1 more/)).toBeTruthy();
    fireEvent.click(map().getByRole('button', { name: /^web-a/ }));
    const find = map().getByLabelText('Find a project');
    fireEvent.change(find, { target: { value: 'nothing like it' } });
    expect(map().getByText('Nothing on this map has that name.')).toBeTruthy();
    fireEvent.change(find, { target: { value: 'web p3' } });
    fireEvent.click(map().getByRole('button', { name: 'web/p3' }));
    expect(map().getByRole('heading', { name: 'web/p3' })).toBeTruthy();
    expect(map().getByText('Go: About web3')).toBeTruthy();
    expect(map().getByText(/97 stars, in web-a/)).toBeTruthy();
    expect(map().getByRole('link', { name: 'Open on GitHub' }).getAttribute('href')).toBe('https://github.com/web/p3');
    expect(map().getAllByText('100%: web-a, web-b').length).toBeGreaterThan(2);
    fireEvent.click(map().getByRole('button', { name: 'web/p0' }));
    expect(map().getByRole('heading', { name: 'web/p0' })).toBeTruthy();
    fireEvent.change(map().getByLabelText('Countries'), { target: { value: '4' } });
    expect(map().queryByRole('heading', { name: 'web/p0' })).toBeNull(); // a new map: nothing is chosen on it
  });

  it('lights up where Software 3.0 has reached', async () => {
    render(<SoftwareErasPage />);
    fireEvent.click(await screen.findByLabelText('Light up Software 3.0'));
    expect(map().getByText(/6 of 12 projects list a topic about language/)).toBeTruthy();
    expect(map().getByText('6 of 6')).toBeTruthy();
    fireEvent.click(map().getByRole('button', { name: /^chat-a/ }));
  });

  it('has a model name the countries, drops names for a map that has changed, and says why it could not', async () => {
    let answer: (v: { model: string; names: string[]; cost_usd: number }) => void = () => undefined;
    const names = vi
      .spyOn(softwareErasService, 'names')
      .mockResolvedValueOnce({ model: 'm', names: ['Webland', 'Chatovia'], cost_usd: 0.001 });
    render(<SoftwareErasPage />);
    await screen.findByText('2 countries, 12 projects');
    const button = () => map().getByRole('button', { name: /Name the countries/ }) as HTMLButtonElement;
    await waitFor(() => expect(button().disabled).toBe(false));
    fireEvent.click(button());
    expect(await map().findByRole('button', { name: 'Webland' })).toBeTruthy();
    expect(map().getByText('Named for $0.0010')).toBeTruthy();
    expect(names.mock.calls[0][0][0].places).toHaveLength(6);

    names.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    fireEvent.click(button());
    fireEvent.change(map().getByLabelText('Countries'), { target: { value: '1' } });
    answer({ model: 'm', names: ['Late', 'Later'], cost_usd: 0.001 });
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(map().queryByRole('button', { name: 'Late' })).toBeNull();

    names.mockRejectedValueOnce(new Error('left 1 of 2 countries without a name'));
    fireEvent.click(button());
    expect(await map().findByText(/left 1 of 2/)).toBeTruthy();
  });

  it('maps this lab’s own code by its imports and calls', async () => {
    const files = [0, 1, 2, 3, 4, 5].map((i) => ({
      id: `f${i}`,
      kind: 'file' as const,
      name: `f${i}`,
      file: i ? `lora/part${i}.py` : '1.py',
      lines: 10,
    }));
    vi.spyOn(codeGraphService, 'analyseLab').mockResolvedValue({ id: 'lab' } as never);
    const graph = vi.spyOn(codeGraphService, 'graph').mockResolvedValue({
      nodes: files,
      edges: [1, 2, 3, 4, 5].flatMap((i) => [
        { s: 'f0', t: `f${i}`, kind: 'imports' },
        ...(i === 1 ? [{ s: 'f0', t: 'f1', kind: 'calls' }] : []),
      ]),
    } as never);
    const names = vi.spyOn(softwareErasService, 'names').mockRejectedValue(new Error('busy'));
    render(<SoftwareErasPage />);
    await screen.findByText('2 countries, 12 projects');
    fireEvent.change(map().getByLabelText('Map of'), { target: { value: 'lab' } });
    expect(await map().findByText(/Nothing here is joined closely enough/)).toBeTruthy();
    fireEvent.change(map().getByLabelText('Countries'), { target: { value: '1' } });
    expect(await map().findByText('1 country, 6 projects')).toBeTruthy();
    expect(map().queryByLabelText('Light up Software 3.0')).toBeNull();
    expect(map().getByText(/Read from the files on this machine/)).toBeTruthy();
    fireEvent.change(map().getByLabelText('Find a project'), { target: { value: '1.py' } });
    fireEvent.click(map().getByRole('button', { name: '1.py' }));
    expect(map().getByText('2 links')).toBeTruthy();
    expect(map().getAllByText('1 link')).toHaveLength(4);
    fireEvent.click(map().getByRole('button', { name: /Name the countries/ }));
    await waitFor(() => expect(names).toHaveBeenCalled());
    graph.mockRejectedValueOnce(new Error('could not read the code'));
    fireEvent.change(map().getByLabelText('Map of'), { target: { value: 'github' } });
    await map().findByText('2 countries, 12 projects');
    fireEvent.change(map().getByLabelText('Map of'), { target: { value: 'lab' } });
    expect(await map().findByText('could not read the code')).toBeTruthy();
  });

  it('names the largest eighty when there are more countries than one request may hold', async () => {
    const groups = Array.from({ length: 82 }, (_, g) => [0, 1, 2, 3, 4].map((i) => `g${g}-${i}`));
    vi.spyOn(codeGraphService, 'analyseLab').mockResolvedValue({ id: 'lab' } as never);
    vi.spyOn(codeGraphService, 'graph').mockResolvedValue({
      nodes: groups.flat().map((id) => ({ id, kind: 'file', name: id, file: id, lines: 1 })),
      edges: groups.flatMap((g) => g.flatMap((s, i) => g.slice(i + 1).map((t) => ({ s, t, kind: 'imports' })))),
    } as never);
    const names = vi.spyOn(softwareErasService, 'names').mockImplementation(async (c) => ({
      model: 'm',
      names: c.map((_, i) => `Land ${i}`),
      cost_usd: 0.001,
    }));
    render(<SoftwareErasPage />);
    await screen.findByText('24 paid calls, one per review');
    fireEvent.change(map().getByLabelText('Map of'), { target: { value: 'lab' } });
    expect(await map().findByText('82 countries, 410 projects')).toBeTruthy();
    fireEvent.click(map().getByRole('button', { name: /Name the countries/ })); // found in review: a dead button
    expect(await map().findByRole('button', { name: 'Land 0' })).toBeTruthy();
    expect(names.mock.calls[0][0]).toHaveLength(80);
  });
});

describe('the atlas of models', () => {
  it('shows where a model came from and what was made from it', async () => {
    render(<SoftwareErasPage />);
    expect(await screen.findByText('Largest families')).toBeTruthy();
    const atlas = within(card(/an atlas of models/));
    expect(atlas.getByText(/7 with no known relative are not drawn/)).toBeTruthy();
    fireEvent.click(atlas.getByRole('button', { name: 'a/base' }));
    expect(atlas.getByText('text generation, 5,000 downloads a month')).toBeTruthy();
    expect(atlas.getByText('4 models made from it')).toBeTruthy();
    const find = atlas.getByLabelText('Find a model');
    fireEvent.change(find, { target: { value: 'zzz' } });
    expect(atlas.getByText('No model in this snapshot has that name.')).toBeTruthy();
    fireEvent.change(find, { target: { value: 'gguf' } });
    fireEvent.click(atlas.getByRole('button', { name: 'b/tuned-gguf' }));
    const steps = [...atlas.getByText('Where it came from').nextElementSibling!.children].map((li) => li.textContent);
    expect(steps).toEqual(['quantisation of a/tuned', 'fine-tune of a/base']);
    expect(atlas.getByText('Nothing here was made from it')).toBeTruthy();
    fireEvent.change(find, { target: { value: 'mix' } });
    fireEvent.click(atlas.getByRole('button', { name: 'c/mix' }));
    expect(atlas.getByText('Merged from 2 models; the first is shown.')).toBeTruthy();
    fireEvent.change(find, { target: { value: 'unlisted' } });
    fireEvent.click(atlas.getByRole('button', { name: 'c/unlisted' }));
    expect(atlas.getByText('not in the listings read')).toBeTruthy();
    fireEvent.change(find, { target: { value: 'c/how' } });
    fireEvent.click(atlas.getByRole('button', { name: 'c/how' }));
    expect(atlas.getByText('made of')).toBeTruthy();
  });
});
