// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenieEvent, GenieSpace, GenieTurn } from '@/services';
import { Chart } from '@/components/chart/Chart';
import { BenchmarksTab } from './BenchmarksTab';
import { Activity, seconds, summary } from './Activity';
import { apply, byDay, ChatTab } from './ChatTab';
import { DashboardTab } from './DashboardTab';
import GeniePage from './GeniePage';
import { ResultCard, toCsv, vizFor } from './ResultCard';
import { ago, when } from './retrieved';
import { SpaceTab } from './SpaceTab';

const svc = vi.hoisted(() => ({
  current: 'shop',
  person: 'andrew',
  size: vi.fn(),
  use: vi.fn(),
  space: vi.fn(),
  saveSpace: vi.fn(),
  resetSpace: vi.fn(),
  addInstruction: vi.fn(),
  addTrusted: vi.fn(),
  addBenchmark: vi.fn(),
  tables: vi.fn(),
  setup: vi.fn(),
  sql: vi.fn(),
  ask: vi.fn(),
  chat: vi.fn(),
  chats: vi.fn(),
  deleteChat: vi.fn(),
  feedback: vi.fn(),
  dashboard: vi.fn(),
  refreshDashboard: vi.fn(),
  refreshWidget: vi.fn(),
  addWidget: vi.fn(),
  removeWidget: vi.fn(),
  resetDashboard: vi.fn(),
  draft: vi.fn(),
  runBenchmarks: vi.fn(),
}));
const status = vi.hoisted(() => ({ status: vi.fn() }));
const download = vi.hoisted(() => vi.fn());
vi.mock('@/services', async (original) => ({ ...(await original<object>()), genieService: svc }));
vi.mock('@/services/statusService', () => ({ statusService: status }));
vi.mock('@/lib/download', () => ({ downloadBlob: download }));

const RESULT = {
  sql: 'SELECT brand, sales FROM x',
  columns: ['brand', 'sales'],
  rows: [
    { brand: 'Vantro', sales: 10.5 },
    { brand: 'Tamsel, Ltd "UK"', sales: 4 },
  ],
  row_count: 2,
  truncated: false,
};
const SPACE: GenieSpace = {
  title: 'Shop',
  description: 'Orders and products.',
  tables: ['orders', 'products'],
  views: ['orders', 'products', 'returns'],
  instructions: [
    { id: 'i-1', text: 'Sales are dispatched or delivered.', source: 'author' },
    { id: 'i-2', text: 'FY27 starts in April.', source: 'feedback' },
  ],
  samples: ['Sales by month?', 'Top brands?'],
  trusted: [{ id: 't-1', name: 'Monthly', question: 'Sales by month', sql: 'SELECT 1' }],
  benchmarks: [
    { id: 'b-1', question: 'Orders?', sql: 'SELECT count(*) FROM orders' },
    { id: 'b-2', question: 'Brand?', sql: 'SELECT brand FROM x' },
    { id: 'b-3', question: 'Broken?', sql: 'SELECT nope' },
  ],
  feedback: [],
  status: { ready: true, message: '' },
  chats: [{ id: 'c1', title: 'Earlier chat', updated: 1, turns: 1 }],
  key: 'shop',
  spaces: [
    { key: 'shop', title: 'Shop' },
    { key: 'northwind', title: 'Northwind Traders' },
  ],
  person: 'andrew',
  editable: true,
  people: [{ key: 'andrew', name: 'Andrew Fuller', title: 'Vice President', sees: 'every order' }],
};
const BOARD = {
  title: 'Performance',
  resettable: true,
  widgets: [
    {
      id: 'w-1',
      title: 'Orders',
      sql: 'SELECT 1',
      viz: { kind: 'number' as const, title: '', y: ['orders'] },
      columns: ['orders'],
      rows: [{ orders: 2327 }],
    },
    {
      id: 'w-2',
      title: 'By brand',
      sql: 'SELECT brand',
      viz: { kind: 'bar' as const, title: '', x: 'brand', y: ['sales'] },
      columns: RESULT.columns,
      rows: RESULT.rows,
    },
    {
      id: 'w-3',
      title: 'Broken',
      sql: 'SELECT nope',
      viz: { kind: 'table' as const, title: '' },
      error: 'column "nope" does not exist',
    },
  ],
};

/** A stream that sends these events, then resolves. */
const streaming =
  (events: GenieEvent[]) =>
  async (...args: unknown[]) => {
    const onEvent = args.find((a) => typeof a === 'function') as (e: GenieEvent) => void;
    for (const e of events) onEvent(e);
  };

beforeEach(() => {
  svc.current = 'shop';
  svc.person = 'andrew';
  sessionStorage.clear();
  Object.values(svc).forEach((f) => typeof f === 'function' && f.mockReset());
  svc.space.mockResolvedValue(SPACE);
  svc.tables.mockResolvedValue({
    tables: [
      {
        table: 'orders',
        note: 'One row per order.',
        rows: 2327,
        columns: [
          { name: 'status', type: 'text', note: 'placed, dispatched or delivered', values: ['placed', 'delivered'] },
        ],
      },
    ],
  });
  svc.dashboard.mockResolvedValue(BOARD);
  svc.size.mockRejectedValue(new Error('Not measured.'));
  svc.chats.mockResolvedValue({ chats: SPACE.chats });
  status.status.mockResolvedValue({
    default_model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
  });
});
afterEach(cleanup);

describe('the page', () => {
  it('shows the space, offers the models and switches tabs', async () => {
    render(<GeniePage />);
    expect(await screen.findByRole('heading', { name: 'Shop' })).toBeTruthy();
    const pill = await screen.findByRole('button', { name: 'Model and effort' });
    await waitFor(() => expect(pill.textContent).toContain('Claude Haiku 5.5'));
    fireEvent.click(pill);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Claude Sonnet 5.5/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Dashboard' }));
    expect(await screen.findByText('Performance')).toBeTruthy();
    const select = screen.getByRole('combobox', { name: 'Model' }) as HTMLSelectElement;
    expect(select.value).toBe('claude-sonnet-5-5'); // the same choice on every tab
    fireEvent.change(select, { target: { value: 'claude-haiku-5-5' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Space' }));
    expect(await screen.findByText('Save the space')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Benchmarks' }));
    expect(await screen.findByText('Run the benchmarks')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));
    expect(await screen.findByText('Earlier chat')).toBeTruthy();
  });

  const NORTHWIND = {
    ...SPACE,
    key: 'northwind',
    title: 'Northwind Traders',
    description: 'Imports.',
    chats: [],
  };

  it('switches between spaces, each with its own tabs', async () => {
    svc.use.mockImplementation((k: string) => void (svc.current = k));
    render(<GeniePage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Space' }));
    expect(((await screen.findByLabelText('Title')) as HTMLInputElement).value).toBe('Shop');
    svc.space.mockResolvedValueOnce(NORTHWIND);
    fireEvent.click(screen.getByRole('button', { name: 'Northwind Traders' }));
    expect(await screen.findByRole('heading', { name: 'Northwind Traders' })).toBeTruthy();
    expect(svc.space).toHaveBeenLastCalledWith('northwind', 'andrew');
    expect(svc.use).toHaveBeenCalledWith('northwind', 'andrew');
    // the editor holds Northwind's settings, so Save cannot write the shop's into it
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Northwind Traders');
    // a slow reply about the space that was left changes nothing
    svc.saveSpace.mockResolvedValueOnce({ ...SPACE, title: 'Shop, saved late' });
    fireEvent.click(screen.getByRole('button', { name: 'Save the space' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Shop, saved late' })).toBeNull();
    cleanup();
    svc.current = 'shop';
    svc.space.mockResolvedValueOnce({ ...SPACE, spaces: [SPACE.spaces[0]] });
    render(<GeniePage />);
    await screen.findByRole('heading', { name: 'Shop' });
    expect(screen.queryByRole('group', { name: 'Genie spaces' })).toBeNull(); // one space: no switcher
  });

  it('stays on the space it has when the other fails, and lets the last of two clicks win', async () => {
    svc.use.mockImplementation((k: string) => void (svc.current = k));
    render(<GeniePage />);
    const other = await screen.findByRole('button', { name: 'Northwind Traders' });
    svc.space.mockRejectedValueOnce(new Error('Offline.'));
    fireEvent.click(other);
    expect(await screen.findByText('Offline.')).toBeTruthy();
    expect(svc.use).not.toHaveBeenCalled();
    let slow: (s: GenieSpace) => void = () => {};
    let slower: (e: Error) => void = () => {};
    svc.space.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    svc.space.mockImplementationOnce(() => new Promise((_, no) => (slower = no)));
    svc.space.mockResolvedValueOnce({ ...SPACE, title: 'Shop again' });
    fireEvent.click(other);
    fireEvent.click(other);
    fireEvent.click(screen.getByRole('button', { name: 'Shop' }));
    expect(await screen.findByRole('heading', { name: 'Shop again' })).toBeTruthy();
    await act(async () => {
      slow(NORTHWIND);
      slower(new Error('Too late.'));
    });
    expect(screen.getByRole('heading', { name: 'Shop again' })).toBeTruthy();
    expect(screen.queryByText('Too late.')).toBeNull();
  });

  it('says nothing about documents for a space that has none', async () => {
    svc.space.mockResolvedValue({ ...SPACE, status: { ready: false, message: 'Not set up yet.' } });
    svc.setup.mockResolvedValueOnce({ views: ['a', 'b'] });
    render(<GeniePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up' }));
    expect((await screen.findByText(/Made 2 views/)).textContent).not.toContain('undefined');
  });

  it('sets Genie up when it is not ready, and says what went wrong', async () => {
    svc.space.mockResolvedValue({ ...SPACE, status: { ready: false, message: 'Not set up yet.' } });
    svc.setup.mockResolvedValueOnce({ views: ['a', 'b'], documents: 2 });
    render(<GeniePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up' }));
    expect(await screen.findByText(/Made 2 views and the read-only reader. Loaded 2 policy documents./)).toBeTruthy();
    svc.setup.mockResolvedValueOnce({ views: ['a'], documents_error: 'No embedding model.' });
    fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
    expect(await screen.findByText(/were not loaded: No embedding model./)).toBeTruthy();
    svc.setup.mockRejectedValueOnce(new Error('Run ./tools/shop-data.sh first.'));
    fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
    expect(await screen.findByText('Run ./tools/shop-data.sh first.')).toBeTruthy();
  });

  it('keeps the set-up message once ready, and shows a failed load', async () => {
    svc.space.mockResolvedValueOnce({ ...SPACE, status: { ready: false, message: 'Not set up yet.' } });
    svc.setup.mockResolvedValueOnce({ views: ['a'], documents: 2 });
    render(<GeniePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up' }));
    expect(await screen.findByText(/Loaded 2 policy documents/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Set up' })).toBeNull();
    cleanup();
    svc.space.mockRejectedValueOnce(new Error('The backend is not running.'));
    status.status.mockRejectedValueOnce(new Error('down'));
    render(<GeniePage />);
    expect(await screen.findByText('The backend is not running.')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('starts the Space tab from what is saved now, and refreshes only the list of chats after a question', async () => {
    svc.ask.mockImplementation(
      streaming([
        { type: 'chat', chat_id: 'c9' },
        { type: 'done', cost_usd: 0 },
      ]),
    );
    svc.chats.mockResolvedValueOnce({ chats: [{ id: 'c9', title: 'Fresh chat', updated: 2, turns: 1 }] });
    render(<GeniePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Top brands?' }));
    expect(await screen.findByText('Fresh chat')).toBeTruthy();
    expect(svc.space).toHaveBeenCalledTimes(1);
    svc.chats.mockRejectedValueOnce(new Error('Offline.')); // the list stays as it was
    fireEvent.click(screen.getByRole('button', { name: 'Delete Fresh chat' }));
    await waitFor(() => expect(svc.chats).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Fresh chat')).toBeTruthy();
    // feedback added an instruction on the server: the editor must hold it, or Save would lose it
    svc.space.mockResolvedValueOnce({
      ...SPACE,
      instructions: [{ id: 'i-9', text: 'Added in the chat.', source: 'feedback' }],
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Space' }));
    expect(((await screen.findByLabelText('Instruction 1')) as HTMLTextAreaElement).value).toBe('Added in the chat.');
  });

  it('keeps the chat, a half-typed question and an answer being written while another tab is open', async () => {
    let on: (e: GenieEvent) => void = () => {};
    let finish: () => void = () => {};
    let signal: AbortSignal | undefined;
    svc.ask.mockImplementation((_: unknown, onEvent: typeof on, stop: AbortSignal) => {
      [on, signal] = [onEvent, stop];
      return new Promise<void>((r) => (finish = r));
    });
    render(<GeniePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Top brands?' }));
    act(() => on({ type: 'chat', chat_id: 'c9' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'And by month' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Dashboard' }));
    expect(await screen.findByText('By brand')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /New chat/ })).toBeNull(); // out of sight
    expect(signal?.aborted).toBe(false);
    await act(async () => {
      on({ type: 'text', text: 'Vantro sold the most.' });
      on({ type: 'done', cost_usd: 0 });
      finish();
    });
    const box = document.querySelector('.gn-scroll') as HTMLElement;
    Object.defineProperty(box, 'scrollHeight', { value: 900, configurable: true });
    fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));
    await waitFor(() => expect(box.scrollTop).toBe(900)); // the answer that came meanwhile is in view
    expect(screen.getByText('Vantro sold the most.')).toBeTruthy();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('And by month');
    expect(screen.queryByText('What would you like to know?')).toBeNull();
  });

  it('opens the chat again after leaving the page, for the same space and person', async () => {
    const turns = [{ question: 'Old?', answer: 'Old answer.', result: null, chart: null, trusted: null, steps: [] }];
    svc.chat.mockResolvedValue({ id: 'c1', title: 'Earlier chat', turns });
    svc.use.mockImplementation((k: string) => void (svc.current = k));
    const first = render(<GeniePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier chat' }));
    expect(await screen.findByText('Old answer.')).toBeTruthy();
    first.unmount(); // another lab's page
    const second = render(<GeniePage />);
    expect(await screen.findByText('Old answer.')).toBeTruthy();
    expect(svc.chat).toHaveBeenCalledTimes(2);
    svc.space.mockResolvedValueOnce(NORTHWIND);
    fireEvent.click(screen.getByRole('button', { name: 'Northwind Traders' }));
    await screen.findByRole('heading', { name: 'Northwind Traders' });
    expect(svc.chat).toHaveBeenCalledTimes(2); // that chat is the shop's
    svc.current = 'shop';
    second.unmount();
    const third = render(<GeniePage />);
    expect(await screen.findByText('Old answer.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /New chat/ }));
    third.unmount();
    render(<GeniePage />);
    expect(await screen.findByText('What would you like to know?')).toBeTruthy();
    expect(svc.chat).toHaveBeenCalledTimes(3); // a new chat was chosen, so nothing is opened
  });

  it('ignores a list of chats that arrives after switching space', async () => {
    svc.use.mockImplementation((k: string) => void (svc.current = k));
    let late: (r: { chats: GenieSpace['chats'] }) => void = () => {};
    svc.chats.mockImplementationOnce(() => new Promise((r) => (late = r)));
    svc.ask.mockImplementation(
      streaming([
        { type: 'chat', chat_id: 'c9' },
        { type: 'done', cost_usd: 0 },
      ]),
    );
    render(<GeniePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Top brands?' }));
    await waitFor(() => expect(svc.chats).toHaveBeenCalled());
    svc.space.mockResolvedValueOnce(NORTHWIND);
    fireEvent.click(screen.getByRole('button', { name: 'Northwind Traders' }));
    await screen.findByRole('heading', { name: 'Northwind Traders' });
    await act(async () => late({ chats: [{ id: 'c9', title: 'A shop chat', updated: 2, turns: 1 }] }));
    expect(screen.queryByText('A shop chat')).toBeNull();
  });
});

describe('the chat', () => {
  const MODEL_STEP: GenieEvent = {
    type: 'step',
    kind: 'model',
    label: 'Chose what to do next',
    detail: 'called run_sql',
    model: 'claude-haiku-5-5',
    tokens_in: 2000,
    cached: 500,
    tokens_out: 150,
    cost_usd: 0.001,
    ms: 1200,
    thinking: 'I need the brands.',
  };
  const answer: GenieEvent[] = [
    { type: 'chat', chat_id: 'c9' },
    MODEL_STEP,
    {
      type: 'step',
      kind: 'tool',
      tool: 'run_sql',
      label: 'SQL failed',
      detail: 'no column',
      sql: 'SELECT nope',
      error: true,
      ms: 4,
    },
    {
      type: 'step',
      kind: 'tool',
      tool: 'run_sql',
      label: 'Ran SQL',
      detail: '2 rows',
      sql: RESULT.sql,
      ms: 30,
      output: '{"row_count": 2}',
    },
    { type: 'result', ...RESULT, trusted: 'Monthly', ms: 3 },
    { type: 'chart', chart: { kind: 'bar', title: 'Sales by brand', x: 'brand', y: ['sales'] } },
    { type: 'documents', passages: [{ source: 'Returns policy', content: 'Refunds in 14 days.' }] },
    { type: 'text', text: '**Vantro** sold most. [Details](https://example.com) ![x](https://example.com/x.png)' },
    { type: 'notice', text: 'Read the joins.' },
    { type: 'done', turn: 0, ms: 5000, cost_usd: 0.001 },
  ];
  const props = {
    editable: true,
    samples: SPACE.samples,
    chats: SPACE.chats,
    onChats: () => {},
    models: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', group: 'Claude', efforts: [] }],
    model: 'claude-haiku-5-5',
    onModel: () => {},
  };
  const box = () => screen.getByLabelText('Message') as HTMLTextAreaElement;
  const send = async (text: string) => {
    fireEvent.change(box(), { target: { value: text } });
    await act(async () => void fireEvent.keyDown(box(), { key: 'Enter' }));
  };

  it('asks with the model, streams the answer, and continues the same chat', async () => {
    svc.ask.mockImplementation(streaming(answer));
    const onChats = vi.fn();
    render(<ChatTab {...props} onChats={onChats} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sales by month?' }));
    expect((await screen.findByText('Vantro', { selector: 'strong' })).textContent).toBe('Vantro'); // Markdown
    expect(screen.getByRole('link', { name: 'Details' }).getAttribute('target')).toBe('_blank');
    expect(document.querySelector('.gn-text img')).toBeNull(); // a reply cannot fetch an outside picture
    expect(svc.ask.mock.calls[0][0]).toEqual({ question: 'Sales by month?', model: 'claude-haiku-5-5' });
    expect(screen.getByText('1 model turn · 2 tool calls · 5.0 s · 2,150 tokens · $0.0010')).toBeTruthy();
    expect(screen.getByText('Trusted: Monthly')).toBeTruthy();
    expect(screen.getByText('Read the joins.')).toBeTruthy();
    expect(screen.getByText('From the policies: Returns policy')).toBeTruthy();
    expect(onChats).toHaveBeenCalled();
    await send('And by month?');
    expect(svc.ask.mock.calls[1][0]).toEqual({ question: 'And by month?', model: 'claude-haiku-5-5', chat_id: 'c9' });
    expect(box().value).toBe(''); // sent, so the box is clear for the next one
  });

  it('says when a saved answer was retrieved and what it saved, and asks again for a fresh one', async () => {
    const at = Math.floor(Date.now() / 1000) - 12 * 60;
    const saved: GenieTurn = {
      question: 'Sales by month?',
      answer: 'Up in May.',
      result: RESULT,
      chart: { kind: 'bar', title: '' },
      trusted: null,
      steps: [{ kind: 'tool', label: 'Served from the database', detail: 'the same question' }],
      at,
      cached: { ms: 20900, cost_usd: 0.0037 },
      ms: 3,
      cost_usd: 0,
    };
    svc.ask.mockImplementationOnce(
      streaming([
        { type: 'chat', chat_id: 'c9' },
        { type: 'turn', turn: saved },
        { type: 'done', turn: 0, ms: 3, at, cost_usd: 0 },
      ]),
    );
    render(<ChatTab {...props} />);
    await send('Sales by month?');
    const note = screen.getByText(/served from the database\./).parentElement!;
    expect(note.textContent).toContain(`Data retrieved ${when(at)}, 12 minutes ago. It saved 20.9 s and $0.0037.`);
    let finish = () => {};
    svc.ask.mockImplementationOnce(async (_body: unknown, onEvent: (e: GenieEvent) => void) => {
      onEvent({ type: 'text', text: 'Up in June.' });
      await new Promise<void>((r) => (finish = r));
      onEvent({ type: 'done', turn: 1, ms: 900, at: at + 720, cost_usd: 0.002 });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask again' }));
    expect(await screen.findByText('Up in June.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull(); // one question at a time
    await act(async () => finish());
    expect(svc.ask.mock.calls[1][0]).toEqual({
      question: 'Sales by month?',
      model: 'claude-haiku-5-5',
      chat_id: 'c9',
      fresh: true,
    });
    expect(screen.getByText(`Data retrieved ${when(at + 720)}`)).toBeTruthy(); // the fresh one says when, too
    expect(screen.getAllByText(/served from the database\./)).toHaveLength(1);
  });

  it('leaves out the cost a free model did not have, and says nothing for a chat saved without a time', async () => {
    const turn: GenieTurn = {
      question: 'Q',
      answer: 'A',
      result: null,
      chart: null,
      trusted: null,
      steps: [],
      at: 1000,
      cached: { ms: 900, cost_usd: 0 },
    };
    const old = { ...turn, at: undefined, cached: undefined };
    svc.chat.mockResolvedValue({ id: 'c1', title: 'Q', turns: [turn, old] });
    render(<ChatTab {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier chat' }));
    expect((await screen.findByText(/served from the database\./)).parentElement!.textContent).toMatch(
      /saved 900 ms\.$/,
    );
    expect(screen.getAllByText(/Data retrieved/)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull(); // not the last answer: "that" has moved on
  });

  it('puts a time in words', () => {
    const now = new Date(2026, 4, 3, 14, 30);
    const at = (...d: [number, number, number, number, number]) => new Date(...d).getTime() / 1000;
    expect(when(at(2026, 4, 3, 14, 2), now)).toBe('today at 14:02');
    expect(when(at(2026, 4, 2, 23, 59), now)).toBe('yesterday at 23:59');
    expect(when(at(2026, 3, 30, 9, 15), now)).toBe('30 April at 09:15');
    expect(ago(at(2026, 4, 3, 14, 30), now)).toBe('just now');
    expect(ago(at(2026, 4, 3, 14, 29), now)).toBe('1 minute ago');
    expect(ago(at(2026, 4, 3, 14, 2), now)).toBe('28 minutes ago');
    expect(ago(at(2026, 4, 3, 12, 2), now)).toBe('');
  });

  it('shows an error line and a failed request, giving the question back', async () => {
    svc.ask.mockImplementationOnce(
      streaming([
        { type: 'chat', chat_id: 'c1' },
        { type: 'error', message: 'Budget spent.' },
      ]),
    );
    render(<ChatTab {...props} model="" />);
    await send('Q?');
    expect(await screen.findByText('Budget spent.')).toBeTruthy();
    expect(svc.ask.mock.calls[0][0].model).toBeUndefined();
    const refuse = async () => {
      await new Promise((r) => setTimeout(r)); // a refusal takes a moment to come back, after the box has cleared
      throw new Error('Genie is still answering.');
    };
    svc.ask.mockImplementationOnce(refuse);
    await send('Again?');
    expect(await screen.findByText('Genie is still answering.')).toBeTruthy();
    await waitFor(() => expect(box().value).toBe('Again?'));
    svc.ask.mockImplementationOnce(refuse);
    await send('Third?');
    fireEvent.change(box(), { target: { value: 'typed since' } });
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(box().value).toBe('typed since');
    await send('   ');
    await send('x'.repeat(2001));
    expect(svc.ask).toHaveBeenCalledTimes(3); // nothing to ask, then too long
    expect(screen.getByText('A question can be up to 2,000 characters.')).toBeTruthy();
  });

  it('warns about the local model before the first question, and changes model from the box', async () => {
    const onModel = vi.fn();
    const local = { id: 'ai/qwen', name: 'Local · qwen', group: 'On this machine', efforts: [] };
    render(<ChatTab {...props} models={[...props.models, local]} model="ai/qwen" onModel={onModel} />);
    expect(screen.getByText(/can get joins wrong/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Model and effort' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Claude Haiku/ }));
    expect(onModel).toHaveBeenCalledWith('claude-haiku-5-5');
    expect(screen.queryByRole('button', { name: 'Attach files and settings' })).toBeNull(); // Genie takes no files
  });

  /** An ask that reports what it is told to and then waits, until its signal stops it or it is released. */
  const hanging = () => {
    const held = { release: () => {}, signal: undefined as AbortSignal | undefined, on: (_: GenieEvent) => {} };
    svc.ask.mockImplementation((_b: unknown, on: (e: GenieEvent) => void, s: AbortSignal) => {
      held.signal = s;
      held.on = on;
      on({ type: 'chat', chat_id: 'c9' });
      return new Promise<void>((r, no) => {
        held.release = r;
        s.addEventListener('abort', () => no(new Error('aborted')));
      });
    });
    return held;
  };

  it('shows what Genie is doing as it does it, one question at a time', async () => {
    const held = hanging();
    const { unmount } = render(<ChatTab {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sales by month?' }));
    expect(screen.getByText('Starting')).toBeTruthy();
    act(() => held.on({ type: 'working', kind: 'model', label: 'Waiting for the model', detail: 'claude-haiku-5-5' }));
    expect(screen.getByRole('status').textContent).toBe('Waiting for the model');
    act(() => {
      held.on(MODEL_STEP);
      held.on({ type: 'working', kind: 'tool', label: 'Running SQL', detail: 'run_sql' });
    });
    expect(screen.getByText('called run_sql')).toBeTruthy(); // the step before is in the log while the next one runs
    expect(screen.getByText('Running SQL…')).toBeTruthy();
    await send('Another?'); // the box shows Stop now, and Enter sends nothing
    fireEvent.click(screen.getByRole('button', { name: 'Earlier chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Earlier chat' })); // another chat: allowed
    expect(svc.ask).toHaveBeenCalledTimes(1);
    expect(svc.chat).not.toHaveBeenCalled();
    unmount();
    expect(held.signal?.aborted).toBe(true);
  });

  it('stops when asked, keeping what was done', async () => {
    const held = hanging();
    render(<ChatTab {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sales by month?' }));
    act(() => held.on(MODEL_STEP));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Stop' })));
    expect(screen.getByText(/^Stopped\. Genie finishes the step it is on/)).toBeTruthy();
    expect(screen.getByText(/^1 model turn/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('does not let a slow old chat replace a question asked meanwhile', async () => {
    let open: (c: object) => void = () => {};
    svc.chat.mockImplementationOnce(() => new Promise((r) => (open = r)));
    hanging();
    render(<ChatTab {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Top brands?' }));
    await act(async () =>
      open({
        id: 'c1',
        title: 'Earlier chat',
        turns: [{ question: 'Old?', answer: 'Old answer.', result: null, chart: null, trusted: null, steps: [] }],
      }),
    );
    expect(screen.queryByText('Old answer.')).toBeNull();
  });

  it('starts afresh when the chat to open again is gone, and lets New chat win over a slow one', async () => {
    const old = { question: 'Old?', answer: 'Old answer.', result: null, chart: null, trusted: null, steps: [] };
    sessionStorage.setItem('genie-chat-shop-andrew', 'c1');
    svc.chat.mockRejectedValueOnce(new Error('No such chat.'));
    render(<ChatTab {...props} />);
    await act(async () => {});
    expect(screen.queryByText('No such chat.')).toBeNull(); // nobody asked for it just now
    expect(screen.getByText('What would you like to know?')).toBeTruthy();
    cleanup();
    let open: (c: object) => void = () => {};
    svc.chat.mockImplementationOnce(() => new Promise((r) => (open = r)));
    render(<ChatTab {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /New chat/ }));
    await act(async () => open({ id: 'c1', title: 'Earlier chat', turns: [old] }));
    expect(screen.queryByText('Old answer.')).toBeNull();
    let fail: (e: Error) => void = () => {};
    svc.chat.mockImplementationOnce(() => new Promise((_, no) => (fail = no)));
    fireEvent.click(screen.getByRole('button', { name: 'Earlier chat' }));
    fireEvent.click(screen.getByRole('button', { name: /New chat/ }));
    await act(async () => fail(new Error('Too late.')));
    expect(screen.queryByText('Too late.')).toBeNull();
  });

  it('keeps the newest line in view until someone scrolls up to read', async () => {
    const held = hanging();
    render(<ChatTab {...props} />);
    const panel = document.querySelector('.gn-scroll') as HTMLElement;
    Object.defineProperties(panel, { scrollHeight: { value: 1000 }, clientHeight: { value: 300 } });
    fireEvent.click(screen.getByRole('button', { name: 'Top brands?' }));
    expect(panel.scrollTop).toBe(1000);
    panel.scrollTop = 100;
    fireEvent.scroll(panel);
    act(() => held.on(MODEL_STEP));
    expect(panel.scrollTop).toBe(100);
    panel.scrollTop = 690;
    fireEvent.scroll(panel);
    act(() => held.on(MODEL_STEP));
    expect(panel.scrollTop).toBe(1000);
  });

  it('opens and deletes saved chats', async () => {
    const turn: GenieTurn = {
      question: 'Old?',
      answer: 'Old answer.',
      result: RESULT,
      chart: null,
      trusted: null,
      steps: [],
      feedback: 'up',
    };
    svc.chat.mockResolvedValue({ id: 'c1', title: 'Earlier chat', turns: [turn] });
    svc.deleteChat.mockResolvedValue({ chats: [] });
    const onChats = vi.fn();
    render(
      <ChatTab {...props} onChats={onChats} chats={[...SPACE.chats, { id: 'c2', title: '', updated: 1, turns: 1 }]} />,
    );
    expect(screen.getByRole('button', { name: 'Untitled' })).toBeTruthy();
    const opener = () => screen.getByRole('button', { name: 'Earlier chat' });
    fireEvent.click(opener());
    expect(await screen.findByText('Old answer.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Good answer' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Earlier chat' }));
    await waitFor(() => expect(screen.queryByText('Old answer.')).toBeNull());
    expect(onChats).toHaveBeenCalled();
    svc.chat.mockRejectedValueOnce(new Error('No such chat.'));
    fireEvent.click(opener());
    expect(await screen.findByText('No such chat.')).toBeTruthy();
    svc.deleteChat.mockRejectedValueOnce(new Error('Genie is still answering in that chat.'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Earlier chat' }));
    expect(await screen.findByText('Genie is still answering in that chat.')).toBeTruthy();
    fireEvent.click(opener());
    await screen.findByText('Old answer.');
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText('Old answer.')).toBeNull();
  });

  it('turns feedback into trusted queries, benchmarks, widgets and instructions', async () => {
    const long = 'Top brands? '.repeat(60);
    const turn: GenieTurn = {
      question: long,
      answer: 'Vantro.',
      result: RESULT,
      chart: { kind: 'bar', title: 'Top brands', x: 'brand', y: ['sales'] },
      trusted: null,
      steps: [],
    };
    svc.chat.mockResolvedValue({ id: 'c1', title: 't', turns: [turn, { ...turn, question: 'Plain?', chart: null }] });
    for (const f of [svc.feedback, svc.addTrusted, svc.addBenchmark, svc.addWidget, svc.addInstruction])
      f.mockResolvedValue({});
    render(<ChatTab {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier chat' }));
    await screen.findByText('Plain?');
    const [first, second] = [...document.querySelectorAll<HTMLElement>('.gn-turn')].map((el) => within(el));
    expect(first.queryByRole('button', { name: 'Save as trusted query' })).toBeNull(); // only once marked good
    fireEvent.click(first.getByRole('button', { name: 'Good answer' }));
    expect(await first.findByText('Thanks: marked as a good answer.')).toBeTruthy();
    expect(svc.feedback).toHaveBeenCalledWith({ chat_id: 'c1', turn: 0, rating: 'up' });
    fireEvent.click(first.getByRole('button', { name: 'Save as trusted query' }));
    expect(await first.findByText('Saved as a trusted query.')).toBeTruthy();
    expect(svc.addTrusted.mock.calls[0][0].question).toHaveLength(500); // what the space accepts
    fireEvent.click(first.getByRole('button', { name: 'Add as benchmark' }));
    expect(await first.findByText('Added as a benchmark.')).toBeTruthy();
    fireEvent.click(first.getByRole('button', { name: 'Add to dashboard' }));
    expect(await first.findByText(/^Added to the dashboard\./)).toBeTruthy();
    expect(svc.addWidget.mock.calls[0]).toEqual([
      {
        title: 'Top brands',
        sql: RESULT.sql,
        viz: { kind: 'bar', title: 'Top brands', x: 'brand', y: ['sales'], series: null },
      },
      { chat_id: 'c1', turn: 0 }, // so its rows are kept as they were shown
    ]);
    expect((first.getByRole('button', { name: 'On the dashboard' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(first.getByRole('button', { name: 'Pie' })); // another chart of it can be added too
    expect(first.getByRole('button', { name: 'Add to dashboard' })).toBeTruthy();
    fireEvent.click(second.getByRole('button', { name: 'Add to dashboard' }));
    await waitFor(() => expect(svc.addWidget).toHaveBeenCalledTimes(2));
    expect(svc.addWidget.mock.calls[1]).toEqual([
      { title: 'Plain?', sql: RESULT.sql, viz: { kind: 'table', title: '', x: 'brand', y: ['sales'], series: null } },
      { chat_id: 'c1', turn: 1 },
    ]);
    await second.findByRole('button', { name: 'On the dashboard' });
    svc.addWidget.mockRejectedValueOnce(new Error('The dashboard already has 40 widgets.'));
    fireEvent.click(second.getByRole('button', { name: 'Line' }));
    fireEvent.click(second.getByRole('button', { name: 'Add to dashboard' }));
    expect(await second.findByText('The dashboard already has 40 widgets.')).toBeTruthy();
    expect(second.getByRole('button', { name: 'Add to dashboard' })).toBeTruthy(); // not claimed when it was not
    fireEvent.click(first.getByRole('button', { name: 'Wrong answer' }));
    const add = await first.findByRole('button', { name: 'Add as instruction' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(add.closest('form')!); // empty: nothing sent
    fireEvent.change(first.getByRole('textbox'), { target: { value: 'Use line totals.' } });
    fireEvent.click(add);
    expect(await first.findByText('Added as an instruction to the space.')).toBeTruthy();
    expect(svc.addInstruction).toHaveBeenCalledWith('Use line totals.');
  });

  it('takes a rating from anybody, but offers changes to the space only to whoever may make them', async () => {
    const turn = { question: 'Q?', answer: 'A.', result: RESULT, chart: null, trusted: null, steps: [] };
    svc.chat.mockResolvedValue({ id: 'c1', title: 't', turns: [turn] });
    svc.feedback.mockResolvedValue({});
    render(<ChatTab {...props} editable={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Good answer' }));
    expect(await screen.findByText('Thanks: marked as a good answer.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save as trusted query' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add as benchmark' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Wrong answer' }));
    expect(await screen.findByText('Marked as wrong.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add as instruction' })).toBeNull();
  });

  it('shows the pictures and files Genie made, the newer of two with one name', async () => {
    const file = (id: string, name: string) => ({ id, name, size_bytes: 2048, url: `/api/genie/chats/c9/files/${id}` });
    svc.ask.mockImplementation(
      streaming([
        { type: 'chat', chat_id: 'c9' },
        {
          type: 'step',
          kind: 'tool',
          label: 'Ran Python',
          detail: 'made map.png',
          code: 'print(1)',
          input: '{"code": "print(1)"}',
        },
        { type: 'files', files: [file('f1', 'map.png'), file('f2', 'sales.xlsx'), file('f3', 'README')] },
        { type: 'files', files: [file('f4', 'sales.xlsx')] },
        { type: 'text', text: 'Made them.' },
        { type: 'done', turn: 0, ms: 5000, cost_usd: 0.001 },
      ]),
    );
    render(<ChatTab {...props} />);
    await send('A workbook and a heat map, please.');
    expect((await screen.findByRole('img', { name: 'map.png' })).getAttribute('src')).toBe(
      '/api/genie/chats/c9/files/f1',
    );
    const links = screen.getAllByRole('link', { name: /Download/ });
    expect(links.map((a) => a.getAttribute('download'))).toEqual(['map.png', 'README', 'sales.xlsx']);
    expect(links[2].getAttribute('href')).toBe('/api/genie/chats/c9/files/f4');
    expect(links[1].textContent).toContain('FILE');
    fireEvent.click(screen.getByRole('button', { name: /Activity/ }));
    expect(screen.getByText('print(1)')).toBeTruthy(); // the code itself, not its JSON as well
    expect(screen.queryByText('Input')).toBeNull();
  });

  it('groups saved chats by day', () => {
    const now = new Date(2026, 11, 23, 15, 0);
    const at = (d: Date) => ({ id: String(d), title: '', updated: d.getTime() / 1000, turns: 1 });
    const chats = [at(new Date(2026, 11, 23, 0, 5)), at(new Date(2026, 11, 22, 23, 50)), at(new Date(2026, 11, 1))];
    expect(byDay(chats, now).map(([day, list]) => [day, list.length])).toEqual([
      ['Today', 1],
      ['Yesterday', 1],
      ['Earlier', 1],
    ]);
    expect(byDay([chats[0]], now).map(([day]) => day)).toEqual(['Today']);
  });

  it('leaves a turn unchanged for events that are not about it', () => {
    const t: GenieTurn = { question: 'Q', answer: '', result: null, chart: null, trusted: null, steps: [] };
    expect(apply(t, { type: 'running', id: 'x', question: 'Q' })).toBe(t);
    expect(apply({ ...t, documents: undefined }, { type: 'documents', passages: [] }).documents).toEqual([]);
  });
});

describe('the activity log', () => {
  const step = { label: 'Read the tables', detail: 'orders', input: '{}', output: '{"tables": []}', ms: 700 };

  it('opens while Genie works and folds afterwards, unless the person chose', () => {
    const { rerender } = render(
      <Activity steps={[step]} running working={{ kind: 'tool', label: 'Running SQL', detail: 'run_sql' }} />,
    );
    expect(screen.getByText('Running SQL…')).toBeTruthy();
    rerender(<Activity steps={[step]} ms={900} cost={0} />);
    expect(screen.queryByText('Read the tables')).toBeNull();
    const head = screen.getByRole('button', { name: /Activity/ });
    expect(head.textContent).toBe('Activity1 tool call · 900 ms · free');
    fireEvent.click(head);
    expect(screen.getByText('Input')).toBeTruthy();
    expect(screen.getByText('Result the model read')).toBeTruthy();
    fireEvent.click(head);
    expect(screen.queryByText('Read the tables')).toBeNull();
    cleanup();
    const { container } = render(<Activity steps={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('counts the seconds of the run and of the step under way', () => {
    vi.useFakeTimers();
    const first = { kind: 'model' as const, label: 'Waiting for the model', detail: 'm' };
    const { rerender } = render(<Activity steps={[]} running working={first} />);
    act(() => void vi.advanceTimersByTime(3000));
    rerender(<Activity steps={[]} running working={{ ...first, label: 'Running SQL' }} />);
    act(() => void vi.advanceTimersByTime(2000));
    expect(document.querySelector('.ga-sum')!.textContent).toBe('5 s');
    expect(document.querySelector('.ga-ms')!.textContent).toBe('2 s');
    vi.useRealTimers();
  });

  it('shows a model turn’s tokens, cost and reasoning, and a plain line when there is nothing more', () => {
    render(
      <Activity
        running
        steps={[
          {
            kind: 'model',
            label: 'Chose',
            detail: 'called run_sql',
            model: 'm',
            tokens_in: 2000,
            cached: 500,
            tokens_out: 10,
            cost_usd: 0.002,
            thinking: 'Hmm.',
          },
          {
            kind: 'model',
            label: 'Wrote the answer',
            detail: '',
            model: 'local',
            tokens_in: 5,
            tokens_out: 1,
            cost_usd: 0,
          },
        ]}
      />,
    );
    expect(screen.getByText('m · 2,000 tokens in, 500 from cache · 10 out · $0.0020')).toBeTruthy();
    expect(screen.getByText('Reasoning')).toBeTruthy();
    expect(screen.getByText('local · 5 tokens in · 1 out')).toBeTruthy();
    expect(summary([])).toBe('');
    expect(seconds(1234)).toBe('1.2 s');
  });
});

describe('a result', () => {
  it('keeps Add to dashboard apart from the chart types, so choosing one cannot move it', () => {
    render(<ResultCard result={RESULT} chart={null} onAdd={async () => true} />);
    const add = () => screen.getByRole('button', { name: 'Add to dashboard' });
    const kinds = screen.getByRole('group', { name: 'Show as' });
    fireEvent.click(screen.getByRole('button', { name: 'Horizontal' }));
    expect(add().closest('.gn-result-do')).toBeTruthy();
    expect(add().closest('.gn-result-do')!.contains(kinds)).toBe(false);
    expect(add().compareDocumentPosition(kinds) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // above them
  });

  it('remembers every kind of chart that was added, not only the last', async () => {
    const onAdd = vi.fn(async () => true);
    render(<ResultCard result={RESULT} chart={null} onAdd={onAdd} />);
    for (const kind of ['Bar', 'Pie']) {
      fireEvent.click(screen.getByRole('button', { name: kind }));
      fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }));
      await screen.findByRole('button', { name: 'On the dashboard' });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bar' }));
    expect((screen.getByRole('button', { name: 'On the dashboard' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Line' }));
    expect(screen.getByRole('button', { name: 'Add to dashboard' })).toBeTruthy();
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it('says which period it covers from its rows, whatever the model said', () => {
    const rows = ['2026-01-01', '2026-11-01'].map((month) => ({ month, sales: 5 }));
    const byMonth = { ...RESULT, columns: ['month', 'sales'], rows };
    const chart = { kind: 'line' as const, title: 'Sales April to November', x: 'month', y: ['sales'] };
    const { rerender } = render(<ResultCard result={byMonth} chart={chart} />);
    expect(screen.getByText('January to November 2026')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByText('January to November 2026')).toBeTruthy(); // however it is shown
    fireEvent.click(screen.getByRole('button', { name: 'Number' })); // one figure, as on a dashboard: not a period's
    expect(document.querySelector('.gn-period')).toBeNull();
    rerender(<ResultCard result={RESULT} chart={null} />);
    expect(document.querySelector('.gn-period')).toBeNull();
  });

  it('says that one query feeds every chart, as short SQL beside many charts looks wrong', () => {
    const { rerender } = render(<ResultCard result={RESULT} chart={null} trusted="Monthly" />);
    const note = () => screen.getByText(/came from this one query/).textContent;
    expect(note()).toContain('The space’s authors checked this query. All 2 rows and 2 columns above');
    rerender(<ResultCard result={{ ...RESULT, truncated: true }} chart={null} />);
    expect(note()).toMatch(/^The first 2 rows/);
    rerender(
      <ResultCard result={{ ...RESULT, columns: ['month'], rows: [RESULT.rows[0]], row_count: 1 }} chart={null} />,
    );
    expect(note()).toContain('All 1 row and 1 column above');
  });

  it('charts by default, any kind on demand, with the SQL and a CSV', () => {
    render(
      <ResultCard
        result={{ ...RESULT, truncated: true }}
        chart={{ kind: 'bar', title: 'x', x: 'brand', y: ['sales'] }}
      />,
    );
    expect(screen.getByText(/2 rows, first ones only/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bar' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Pie' }));
    expect(screen.getByText(/Vantro: 10.5/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('table')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(download.mock.calls[0][1]).toBe('genie-result.csv');
    expect(screen.getByText(RESULT.sql)).toBeTruthy();
    cleanup();
    render(<ResultCard result={{ ...RESULT, rows: [RESULT.rows[0]], row_count: 1 }} chart={null} />);
    expect(screen.getByText('1 row')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Table' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('fills in x and y from the result, and quotes CSV values that need it', () => {
    expect(vizFor('pie', RESULT, null)).toEqual({ kind: 'pie', title: '', x: 'brand', y: ['sales'], series: null });
    expect(vizFor('line', RESULT, { kind: 'bar', title: 'T', x: 'gone', y: ['sales'], series: 'brand' })).toEqual({
      kind: 'line',
      title: 'T',
      x: 'brand',
      y: ['sales'],
      series: 'brand',
    });
    const two = { ...RESULT, columns: ['name', 'price', 'sold'], rows: [{ name: 'Tea', price: 2, sold: 9 }] };
    expect(vizFor('scatter', two, null)).toEqual({ kind: 'scatter', title: '', x: 'price', y: ['sold'], series: null });
    expect(vizFor('bar', { ...RESULT, columns: ['sales'], rows: [{ sales: 1 }] }, null).x).toBeNull();
    expect(toCsv({ ...RESULT, rows: [...RESULT.rows, { brand: null, sales: 2 }] })).toBe(
      'brand,sales\nVantro,10.5\n"Tamsel, Ltd ""UK""",4\n,2',
    );
  });

  it('draws a pie of the largest slices and the rest as Other', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ c: `C${i}`, v: 10 - i }));
    render(<Chart rows={rows} columns={['c', 'v']} viz={{ kind: 'pie', title: '', x: 'c', y: ['v'] }} />);
    expect(screen.getByRole('img', { name: 'V by C' })).toBeTruthy();
    expect(screen.getByText(/Other: 6 /)).toBeTruthy();
    cleanup();
    render(<Chart rows={[{ c: null, v: 0 }]} columns={['c', 'v']} viz={{ kind: 'pie', title: 'Empty', x: 'c' }} />);
    expect(screen.getByRole('img', { name: 'Empty' })).toBeTruthy();
  });
});

describe('the dashboard', () => {
  it('shows counters, charts and a failing widget, and removes and resets them', async () => {
    svc.removeWidget.mockResolvedValue(BOARD);
    svc.resetDashboard.mockResolvedValue(BOARD);
    render(<DashboardTab />);
    expect(await screen.findByText('2,327')).toBeTruthy();
    expect(screen.getByText('column "nope" does not exist')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove By brand' }));
    await waitFor(() => expect(svc.removeWidget).toHaveBeenCalledWith('w-2', false));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Orders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset to the starting widgets' }));
    await waitFor(() => expect(svc.resetDashboard).toHaveBeenCalled());
    svc.resetDashboard.mockRejectedValueOnce(new Error('Server error.'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset to the starting widgets' }));
    expect(await screen.findByText('Server error.')).toBeTruthy();
  });

  it('says when each widget was updated and refreshes one at a time', async () => {
    const at = Math.floor(Date.now() / 1000) - 3 * 3600;
    const [orders, brands, broken] = BOARD.widgets;
    svc.dashboard.mockResolvedValue({ ...BOARD, widgets: [{ ...orders, retrieved: at, stale: true }, brands, broken] });
    render(<DashboardTab />);
    expect(await screen.findByText(`Updated ${when(at)}`)).toBeTruthy();
    expect(screen.getByText('data has changed since')).toBeTruthy();
    expect(screen.getAllByText('Not updated yet')).toHaveLength(2);
    let finish: (w: unknown) => void = () => {};
    svc.refreshWidget.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const button = screen.getByRole('button', { name: 'Refresh Orders' }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(button.disabled).toBe(true); // a double click refreshes once
    expect(screen.getByText('Updating…')).toBeTruthy();
    await act(async () => finish({ ...orders, rows: [{ orders: 2400 }], retrieved: at + 10_800, stale: false }));
    expect(svc.refreshWidget.mock.calls).toEqual([['w-1']]);
    expect(screen.getByText('2,400')).toBeTruthy();
    expect(screen.getByText(`Updated ${when(at + 10_800)}`)).toBeTruthy();
    expect(screen.queryByText('data has changed since')).toBeNull();
    // One that fails keeps its figures beside the reason; a lost connection says so.
    svc.refreshWidget.mockResolvedValueOnce({ ...orders, retrieved: at, error: 'The query took too long.' });
    fireEvent.click(button);
    expect(await screen.findByText('The query took too long.')).toBeTruthy();
    expect(screen.getByText('2,327')).toBeTruthy();
    svc.refreshWidget.mockRejectedValueOnce(new Error('Offline.'));
    fireEvent.click(button);
    expect(await screen.findByText('Offline.')).toBeTruthy();
    expect(button.disabled).toBe(false);
  });

  it('refreshes them all without undoing what was changed meanwhile', async () => {
    render(<DashboardTab />);
    let slow: (b: typeof BOARD) => void = () => {};
    svc.refreshDashboard.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    svc.removeWidget.mockResolvedValue({ ...BOARD, widgets: BOARD.widgets.slice(0, 1) });
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh all' }));
    expect((screen.getByRole('button', { name: 'Refreshing…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove By brand' }));
    await waitFor(() => expect(screen.queryByText('By brand')).toBeNull());
    const at = Math.floor(Date.now() / 1000);
    const read = BOARD.widgets.map((w) => ({ ...w, retrieved: at }));
    await act(async () => slow({ ...BOARD, widgets: read }));
    expect(screen.queryByText('By brand')).toBeNull();
    expect(screen.getByText(`Updated ${when(at)}`)).toBeTruthy(); // but what it read is not lost (found in review)
    expect(screen.getByRole('button', { name: 'Refresh all' })).toBeTruthy();
  });

  it('keeps the draft when it cannot be added', async () => {
    svc.draft.mockImplementation(streaming([{ type: 'draft', widget: BOARD.widgets[1] }]));
    svc.addWidget.mockRejectedValue(new Error('The dashboard already has 40 widgets.'));
    render(<DashboardTab />);
    fireEvent.change(await screen.findByLabelText('Describe a widget'), { target: { value: 'by brand' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('The dashboard already has 40 widgets.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy();
  });

  it('drafts a widget from a sentence, then accepts, rejects or regenerates it', async () => {
    const widget = {
      title: 'Sales by brand',
      sql: 'SELECT brand',
      viz: { kind: 'pie' as const, title: 'Sales by brand', x: 'brand', y: ['sales'] },
      columns: RESULT.columns,
      rows: RESULT.rows,
    };
    svc.draft.mockImplementation(
      streaming([
        { type: 'step', tool: 'run_sql', label: 'Ran SQL', detail: '2 rows' },
        { type: 'draft', widget },
        { type: 'done', cost_usd: 0 },
      ]),
    );
    svc.addWidget.mockResolvedValue({ ...widget, id: 'w-new' });
    render(<DashboardTab model="claude-haiku-5-5" />);
    await screen.findByText('Performance');
    const input = screen.getByLabelText('Describe a widget');
    fireEvent.change(input, { target: { value: 'pie of sales by brand' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeTruthy();
    expect(svc.draft.mock.calls[0].slice(0, 2)).toEqual(['pie of sales by brand', 'claude-haiku-5-5']);
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    await waitFor(() => expect(svc.draft).toHaveBeenCalledTimes(2));
    expect(svc.draft.mock.calls[1][0]).toBe('pie of sales by brand');
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(svc.addWidget).toHaveBeenCalledWith(widget));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull());
  });

  it('reads the dashboard again when a widget is added while another is being removed', async () => {
    const widget = { ...BOARD.widgets[1], id: 'w-9', title: 'New one' };
    svc.draft.mockImplementation(streaming([{ type: 'draft', widget }]));
    svc.addWidget.mockResolvedValue(widget);
    let removed: (b: typeof BOARD) => void = () => {};
    svc.removeWidget.mockImplementation(() => new Promise((r) => (removed = r)));
    render(<DashboardTab />);
    fireEvent.change(await screen.findByLabelText('Describe a widget'), { target: { value: 'new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    const accept = await screen.findByRole('button', { name: 'Accept' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Broken' }));
    const now = [...BOARD.widgets.slice(0, 2), widget].map((w) => ({ ...w, retrieved: 2000 }));
    svc.dashboard.mockResolvedValue({ ...BOARD, widgets: now });
    await act(async () => void fireEvent.click(accept));
    const older = BOARD.widgets.slice(0, 2).map((w) => ({ ...w, rows: [] }));
    await act(async () => removed({ ...BOARD, widgets: older } as unknown as typeof BOARD)); // it does not know the new one, and read earlier
    expect(screen.getByText('2,327')).toBeTruthy();
    expect(screen.queryByText('Broken')).toBeNull();
    expect(screen.getByText('New one')).toBeTruthy();
  });

  it('says why no widget came back, and drafts once at a time', async () => {
    svc.draft.mockImplementationOnce(streaming([{ type: 'notice', text: 'No widget came back.' }]));
    render(<DashboardTab />);
    await screen.findByText('Performance');
    const input = screen.getByLabelText('Describe a widget');
    fireEvent.change(input, { target: { value: 'something' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('No widget came back.')).toBeTruthy();
    svc.draft.mockImplementationOnce(streaming([{ type: 'error', message: 'Budget spent.' }]));
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('Budget spent.')).toBeTruthy();
    svc.draft.mockRejectedValueOnce(new Error('Offline.'));
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('Offline.')).toBeTruthy();
    let release: () => void = () => {};
    svc.draft.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    fireEvent.submit(input.closest('form')!);
    fireEvent.submit(input.closest('form')!);
    expect(svc.draft).toHaveBeenCalledTimes(4);
    await act(async () => release());
    fireEvent.change(input, { target: { value: ' ' } });
    fireEvent.submit(input.closest('form')!);
    expect(svc.draft).toHaveBeenCalledTimes(4);
  });

  it('says when the dashboard cannot load', async () => {
    svc.dashboard.mockRejectedValueOnce(new Error('Genie is not set up.'));
    render(<DashboardTab />);
    expect(await screen.findByText('Genie is not set up.')).toBeTruthy();
  });
});

describe('the space', () => {
  it('edits the tables, instructions, samples and trusted queries, then saves them', async () => {
    const onSaved = vi.fn();
    svc.saveSpace.mockImplementation(async (edit) => ({ ...SPACE, ...edit }));
    svc.resetSpace.mockResolvedValue(SPACE);
    render(<SpaceTab space={SPACE} onSaved={onSaved} />);
    expect(await screen.findByText(/values: placed, delivered/)).toBeTruthy();
    expect(screen.getByText('from feedback')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Mine' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'D' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'orders' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'returns' }));
    fireEvent.change(screen.getByLabelText('Instruction 1'), { target: { value: 'Sales exclude placed orders.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove instruction 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add an instruction' }));
    fireEvent.change(screen.getByLabelText('Sample questions, one a line'), { target: { value: 'One?\n\n Two? ' } });
    fireEvent.change(screen.getByLabelText('Trusted query 1 name'), { target: { value: 'By month' } });
    fireEvent.change(screen.getByLabelText('Trusted query 1 question'), { target: { value: 'Monthly sales' } });
    fireEvent.change(screen.getByLabelText('Trusted query 1 SQL'), { target: { value: 'SELECT 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a trusted query' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove trusted query 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a trusted query' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save the space' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(svc.saveSpace.mock.calls[0][0]).toEqual({
      title: 'Mine',
      description: 'D',
      tables: ['products', 'returns'],
      instructions: [{ id: 'i-1', text: 'Sales exclude placed orders.', source: 'author' }], // the empty new one is dropped
      samples: ['One?', 'Two?'],
      trusted: [{ id: 't-1', name: 'By month', question: 'Monthly sales', sql: 'SELECT 2' }],
    });
    expect(onSaved).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to the starting space' }));
    expect(await screen.findByText('Back to the starting space.')).toBeTruthy();
    svc.saveSpace.mockRejectedValueOnce(new Error('Only a SELECT query can run.'));
    fireEvent.click(screen.getByRole('button', { name: 'Save the space' }));
    expect(await screen.findByText('Only a SELECT query can run.')).toBeTruthy();
  });

  it('can be read, and not changed, by those who do not look after it', async () => {
    const theirs = { ...SPACE, editable: false };
    const off = (el: HTMLElement) => !!el.closest('fieldset')?.disabled; // the browser then disables what is in it
    const { unmount } = render(<SpaceTab space={theirs} onSaved={vi.fn()} />);
    expect(await screen.findByText(/values: placed, delivered/)).toBeTruthy();
    expect(screen.getByText(/only whoever looks after this space can change it/)).toBeTruthy();
    expect(off(screen.getByLabelText('Instruction 1'))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save the space' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset to the starting space' })).toBeNull();
    unmount();
    render(<BenchmarksTab space={theirs} onSaved={vi.fn()} />);
    expect(screen.getByText(/only whoever looks after this space can change it/)).toBeTruthy();
    expect(off(screen.getByLabelText('Benchmark 1 question'))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save the benchmarks' })).toBeNull();
    expect(off(screen.getByRole('button', { name: 'Run the benchmarks' }))).toBe(false); // changes nothing
  });

  it('shows the feedback people gave, and works without the tables list', async () => {
    svc.tables.mockRejectedValueOnce(new Error('not set up'));
    const feedback = [
      { rating: 'up' as const, question: 'Good one', note: '', sql: null, at: 1 },
      { rating: 'down' as const, question: 'Bad one', note: 'Wrong year', sql: 'SELECT 1', at: 2 },
    ];
    render(<SpaceTab space={{ ...SPACE, feedback }} onSaved={vi.fn()} />);
    expect(await screen.findByText(/Wrong year/)).toBeTruthy();
    expect(screen.getByText(/Good one/)).toBeTruthy();
    expect(screen.queryByText(/values:/)).toBeNull();
    cleanup();
    render(<SpaceTab space={SPACE} onSaved={vi.fn()} />);
    expect(screen.getByText(/No feedback yet/)).toBeTruthy();
    await screen.findByText(/2,327 rows/);
  });
});

describe('the benchmarks', () => {
  it('runs every benchmark and shows each verdict and the score', async () => {
    svc.runBenchmarks.mockImplementation(
      streaming([
        { type: 'running', id: 'b-1', question: 'Orders?' },
        { type: 'benchmark', id: 'b-1', verdict: 'good', expected: { ...RESULT }, got: { ...RESULT }, answer: 'Two.' },
        {
          type: 'benchmark',
          id: 'b-2',
          verdict: 'bad',
          expected: { ...RESULT },
          got: { ...RESULT, rows: [RESULT.rows[0]] },
          answer: 'One.',
        },
        { type: 'benchmark', id: 'b-3', verdict: 'error', detail: "The benchmark's own SQL failed." },
        { type: 'done', good: 1, total: 3, cost_usd: 0.0123 },
      ]),
    );
    render(<BenchmarksTab space={SPACE} onSaved={vi.fn()} model="m" />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the benchmarks' }));
    expect(await screen.findByText('1 of 3 good, for $0.0123.')).toBeTruthy();
    expect(svc.runBenchmarks.mock.calls[0][0]).toBe('m');
    expect(screen.getByText('Good')).toBeTruthy();
    expect(screen.getByText('Bad')).toBeTruthy();
    expect(screen.getByText('Error')).toBeTruthy();
    expect(screen.getByText(/Genie returned 1 row \(brand, sales\); the benchmark expects 2/)).toBeTruthy();
    expect(screen.getByText(/Genie returned 2 rows/)).toBeTruthy();
    expect(screen.getByText('none: it ran no query')).toBeTruthy();
  });

  it('shows a run in progress, refuses a second, and reports failures', async () => {
    let release: () => void = () => {};
    svc.runBenchmarks.mockImplementationOnce((_m: unknown, on: (e: GenieEvent) => void) => {
      on({ type: 'running', id: 'b-1', question: 'Orders?' });
      return new Promise<void>((r) => (release = r));
    });
    const { unmount } = render(<BenchmarksTab space={SPACE} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run the benchmarks' }));
    expect(await screen.findByText('Running…')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Run the benchmarks' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => release());
    svc.runBenchmarks.mockImplementationOnce(
      streaming([{ type: 'error', message: 'A benchmark run is already going.' }]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run the benchmarks' }));
    expect(await screen.findByText('A benchmark run is already going.')).toBeTruthy();
    svc.runBenchmarks.mockRejectedValueOnce(new Error('Budget spent.'));
    fireEvent.click(screen.getByRole('button', { name: 'Run the benchmarks' }));
    expect(await screen.findByText('Budget spent.')).toBeTruthy();
    unmount();
  });

  it('runs once for a double click', async () => {
    let release: () => void = () => {};
    svc.runBenchmarks.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    render(<BenchmarksTab space={SPACE} onSaved={vi.fn()} />);
    const run = screen.getByRole('button', { name: 'Run the benchmarks' });
    act(() => {
      run.click();
      run.click();
    });
    expect(svc.runBenchmarks).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });

  it('edits, adds, removes and saves benchmarks', async () => {
    const onSaved = vi.fn();
    svc.saveSpace.mockImplementation(async (edit) => ({ ...SPACE, ...edit }));
    render(<BenchmarksTab space={SPACE} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Benchmark 1 question'), { target: { value: 'How many orders?' } });
    fireEvent.change(screen.getByLabelText('Benchmark 1 SQL'), { target: { value: 'SELECT 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove benchmark 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a benchmark' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save the benchmarks' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(svc.saveSpace.mock.calls[0][0]).toEqual({
      benchmarks: [
        { id: 'b-1', question: 'How many orders?', sql: 'SELECT 2' },
        { id: 'b-2', question: 'Brand?', sql: 'SELECT brand FROM x' },
      ],
    });
    expect(onSaved).toHaveBeenCalled();
    svc.saveSpace.mockRejectedValueOnce(new Error('Only a SELECT query can run.'));
    fireEvent.click(screen.getByRole('button', { name: 'Save the benchmarks' }));
    expect(await screen.findByText('Only a SELECT query can run.')).toBeTruthy();
  });
});
