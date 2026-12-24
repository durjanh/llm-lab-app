// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenieEvent, GeniePrompt, GenieSize, GenieSpace } from '@/services';
import { DashboardTab } from './DashboardTab';
import GeniePage from './GeniePage';
import { PromptTab } from './PromptTab';
import { roughly, SizeLine } from './SizeLine';

/* The parts of Genie that several people share: who is asking, the two dashboards, the system prompt's briefing, and
   how much data there is. */

const svc = vi.hoisted(() => ({
  current: 'shop',
  person: 'andrew',
  use: vi.fn(),
  space: vi.fn(),
  chats: vi.fn(),
  dashboard: vi.fn(),
  refreshDashboard: vi.fn(),
  removeWidget: vi.fn(),
  copyWidget: vi.fn(),
  prompt: vi.fn(),
  saveBriefing: vi.fn(),
  restoreBriefing: vi.fn(),
  writeBriefing: vi.fn(),
  size: vi.fn(),
}));
vi.mock('@/services', async (original) => ({ ...(await original<object>()), genieService: svc }));
vi.mock('@/services/statusService', () => ({
  statusService: { status: async () => ({ default_model: 'claude-haiku-5-5', models: ['claude-haiku-5-5'] }) },
}));

const SIZE: GenieSize = {
  rows: 6_666_493,
  data_bytes: 436_109_312,
  index_bytes: 195_903_488,
  database_bytes: 799_798_963,
  tables: [
    {
      table: 'order_details_extra',
      rows: 4_997_845,
      data_bytes: 301_465_600,
      index_bytes: 146_980_864,
      count_ms: 84.9,
    },
    { table: 'products', rows: 77, data_bytes: 8192, index_bytes: 16_384, count_ms: 1200 },
    { table: 'region', rows: 4, data_bytes: 8192, index_bytes: 16_384, count_ms: 0.4 },
  ],
  at: Date.now() / 1000,
  stale: false,
};
const SPACE = {
  title: 'Shop',
  description: 'Orders.',
  tables: ['orders'],
  views: ['orders'],
  instructions: [],
  samples: [],
  trusted: [],
  benchmarks: [],
  feedback: [],
  status: { ready: true, message: '' },
  chats: [],
  key: 'shop',
  spaces: [{ key: 'shop', title: 'Shop' }],
  person: 'andrew',
  editable: true,
  people: [
    { key: 'andrew', name: 'Andrew Fuller', title: 'Vice President', sees: 'every order' },
    { key: 'nancy', name: 'Nancy Davolio', title: 'Sales Representative', sees: 'her own orders' },
  ],
} satisfies GenieSpace;
const VERSION = { id: 'b2', text: 'Start from orders.', by: 'the model', model: 'claude-haiku-5-5', at: 1_760_000_000 };
const PROMPT: GeniePrompt = {
  text: 'You are Genie. The tables: orders.',
  versions: [VERSION, { ...VERSION, id: 'b1', text: '', by: 'Nancy Davolio', model: null }, { ...VERSION, id: 'b0' }],
  max_chars: 6000,
  stale: false,
};

beforeEach(() => {
  svc.current = 'shop';
  svc.person = 'andrew';
  Object.values(svc).forEach((f) => typeof f === 'function' && f.mockReset());
  svc.space.mockResolvedValue(SPACE);
  svc.size.mockResolvedValue(SIZE);
  svc.prompt.mockResolvedValue(PROMPT);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('working as somebody', () => {
  it('fetches the space as the other person, then switches every tab to them', async () => {
    svc.use.mockImplementation((k: string, p: string) => Object.assign(svc, { current: k, person: p }));
    render(<GeniePage />);
    expect(await screen.findByText('Sees every order.')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'System prompt' }));
    expect(await screen.findByLabelText('Briefing')).toBeTruthy();
    expect(button('Regenerate from the tables')).toBeTruthy();
    svc.space.mockResolvedValueOnce({ ...SPACE, person: 'nancy', editable: false });
    fireEvent.change(screen.getByLabelText(/Working as/), { target: { value: 'nancy' } });
    expect(await screen.findByText('Sees her own orders.')).toBeTruthy();
    expect(svc.space).toHaveBeenLastCalledWith('shop', 'nancy');
    expect(svc.use).toHaveBeenCalledWith('shop', 'nancy');
    await waitFor(() => expect(svc.prompt).toHaveBeenCalledTimes(2)); // read again: her prompt says what she may see
    expect(((await screen.findByLabelText('Briefing')) as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.getByText(/only whoever looks after this space can change it/)).toBeTruthy();
    for (const name of ['Regenerate from the tables', 'Save changes', 'Use this one'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.getByText('Compare versions')).toBeTruthy(); // still there to read
    expect(svc.size).toHaveBeenCalledTimes(1); // the size is the same for everybody
  });
});

describe('the size of the data', () => {
  it('puts records and bytes in words', () => {
    expect([roughly(6_666_493), roughly(29_212)]).toEqual(['6.7 million', '29,212']);
  });

  it('shows the stored figures, and measures again when asked', async () => {
    render(<SizeLine />);
    expect(await screen.findByText('6.7 million records')).toBeTruthy();
    expect(svc.size).toHaveBeenCalledWith(false);
    const rows = screen.getAllByRole('row').map((r) => r.textContent);
    expect(rows[1]).toBe('order_details_extra4,997,845287.5 MB140.2 MB85 ms');
    expect(rows[2]).toContain('1.2 s');
    expect(rows[3]).toContain('under 1 ms');
    svc.size.mockRejectedValueOnce(new Error('Try again in a minute.'));
    fireEvent.click(button('Measure now'));
    expect(button('Measuring…').disabled).toBe(true);
    expect(await screen.findByText('Try again in a minute.')).toBeTruthy();
    expect(screen.getByText('6.7 million records')).toBeTruthy(); // the last figures stay
    svc.size.mockResolvedValueOnce({ ...SIZE, rows: 7_000_000, stale: true });
    fireEvent.click(button('Measure now'));
    expect(await screen.findByText('7.0 million records')).toBeTruthy();
    expect(svc.size).toHaveBeenLastCalledWith(true);
    expect(screen.getByText(/the data has changed since/)).toBeTruthy();
  });

  it('says why there are no figures', async () => {
    svc.size.mockRejectedValue(new Error('PostgreSQL is not running.'));
    render(<SizeLine />);
    expect(await screen.findByText('PostgreSQL is not running.')).toBeTruthy();
    svc.size.mockResolvedValue(SIZE);
    fireEvent.click(button('Try again'));
    expect(await screen.findByText('6.7 million records')).toBeTruthy();
    expect(svc.size).toHaveBeenLastCalledWith(false); // reads what is stored: it does not count again
  });
});

describe('a chart on a dashboard', () => {
  it('says which period its rows cover, unless they were cut short or it is a single number', async () => {
    const viz = { kind: 'line' as const, title: '', x: 'month', y: ['n'] };
    const rows = ['2026-02-01', '2026-05-01'].map((month) => ({ month, n: 1 }));
    const w = { id: 'w-1', title: 'Sales', sql: 'S', viz, columns: ['month', 'n'], rows };
    svc.dashboard.mockResolvedValue({
      title: 'Mine',
      widgets: [
        w,
        { ...w, id: 'w-2', title: 'Long', truncated: true },
        { ...w, id: 'w-3', title: 'Counter', viz: { ...viz, kind: 'number' as const } },
      ],
    });
    render(<DashboardTab />);
    expect(await screen.findByText('Long')).toBeTruthy();
    expect(screen.getAllByText('February to May 2026')).toHaveLength(1);
  });
});

describe('the two dashboards', () => {
  const number = { kind: 'number' as const, title: '', y: ['n'] };
  const mine = { id: 'w-1', title: 'Mine', sql: 'S', viz: number, rows: [{ n: 1 }], columns: ['n'], removable: true };
  const theirs = { ...mine, id: 'w-2', title: 'Theirs', shared: true, by: 'Nancy Davolio', removable: false };
  const kept = { ...theirs, id: 'w-3', title: 'Kept', kept: true, removable: true };

  it('keeps a shared widget on your own dashboard, and removes only what you may', async () => {
    svc.dashboard.mockImplementation(async (shared: boolean) =>
      shared
        ? { title: 'Performance', shared: true, resettable: false, widgets: [theirs, kept] }
        : { title: 'Andrew Fuller’s dashboard', widgets: [] },
    );
    render(<DashboardTab />);
    expect(await screen.findByText(/Nothing here yet/)).toBeTruthy();
    fireEvent.click(button('Shared with everybody'));
    expect(await screen.findByText('Performance')).toBeTruthy();
    expect(screen.getAllByText('shared by Nancy Davolio')).toHaveLength(2);
    expect(screen.queryByLabelText('Describe a widget')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset to the starting widgets' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Theirs' })).toBeNull();
    expect(button('Kept is on your dashboard').disabled).toBe(true);
    svc.copyWidget.mockRejectedValueOnce(new Error('This dashboard already has 40 widgets.'));
    fireEvent.click(button('Add Theirs to my dashboard'));
    expect(await screen.findByText('This dashboard already has 40 widgets.')).toBeTruthy();
    fireEvent.click(button('Add Theirs to my dashboard'));
    expect(await screen.findByText('Added “Theirs” to your dashboard.')).toBeTruthy();
    expect(svc.copyWidget).toHaveBeenLastCalledWith('w-2', false);
    expect(button('Theirs is on your dashboard').disabled).toBe(true);
    svc.removeWidget.mockResolvedValueOnce({ title: 'Performance', shared: true, widgets: [] });
    fireEvent.click(button('Remove Kept'));
    expect(await screen.findByText(/Share a widget from your own dashboard/)).toBeTruthy();
    expect(svc.removeWidget).toHaveBeenCalledWith('w-3', true);
  });

  it('shares a widget of your own, counters and charts alike', async () => {
    const chart = { ...mine, id: 'w-4', title: 'Chart', viz: { kind: 'bar' as const, title: '', x: 'n', y: ['n'] } };
    svc.dashboard.mockResolvedValue({ title: 'Mine', widgets: [mine, chart] });
    render(<DashboardTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share Chart with everybody' }));
    expect(await screen.findByText('Everybody can now see “Chart”, with their own rows.')).toBeTruthy();
    fireEvent.click(button('Share Mine with everybody'));
    expect(await screen.findByText('Everybody can now see “Mine”, with their own rows.')).toBeTruthy();
    expect(svc.copyWidget.mock.calls).toEqual([
      ['w-4', true],
      ['w-1', true],
    ]);
  });
});

describe('the system prompt', () => {
  const box = () => screen.getByLabelText('Briefing') as HTMLTextAreaElement;
  /** A briefing being written, that sends these events. */
  const writing = (events: GenieEvent[]) => async (_model: unknown, onEvent: (e: GenieEvent) => void) =>
    events.forEach(onEvent);

  it('shows the whole prompt and the kept versions side by side', async () => {
    svc.prompt.mockResolvedValue({ ...PROMPT, stale: true });
    render(<PromptTab editable />);
    expect((await screen.findByText('You are Genie. The tables: orders.')).tagName).toBe('PRE');
    expect(box().value).toBe('Start from orders.');
    expect(screen.getByText(/The tables have changed since this briefing was written/)).toBeTruthy();
    const current = screen.getByRole('region', { name: 'Current version' });
    expect(within(current).queryByRole('button')).toBeNull();
    const before = screen.getByRole('region', { name: 'Version 2' });
    expect(before.textContent).toContain('Edited by Nancy Davolio');
    expect(before.textContent).toContain('(empty)');
    expect(screen.getByRole('region', { name: 'Version 3' }).textContent).toContain('Two before');
    svc.restoreBriefing.mockResolvedValueOnce({ ...PROMPT, versions: [PROMPT.versions[1], VERSION] });
    fireEvent.click(within(before).getByRole('button', { name: 'Use this one' }));
    expect(await screen.findByText('Restored. The others are kept.')).toBeTruthy();
    expect(svc.restoreBriefing).toHaveBeenCalledWith('b1');
    expect(box().value).toBe('');
  });

  it('saves an edit against the version it started from, or undoes it', async () => {
    render(<PromptTab editable />);
    await screen.findByLabelText('Briefing');
    expect(button('Save changes').disabled).toBe(true);
    fireEvent.change(box(), { target: { value: 'My own words.' } });
    expect((screen.getAllByRole('button', { name: 'Use this one' })[0] as HTMLButtonElement).disabled).toBe(true);
    svc.saveBriefing.mockRejectedValueOnce(new Error('The briefing has changed since you opened it.'));
    fireEvent.click(button('Save changes'));
    expect(await screen.findByText('The briefing has changed since you opened it.')).toBeTruthy();
    expect(box().value).toBe('My own words.'); // not lost
    fireEvent.click(button('Undo changes'));
    expect(box().value).toBe('Start from orders.');
    fireEvent.change(box(), { target: { value: 'My own words.' } });
    svc.saveBriefing.mockResolvedValueOnce({
      ...PROMPT,
      versions: [{ ...VERSION, id: 'b3', text: 'My own words.' }, VERSION],
    });
    fireEvent.click(button('Save changes'));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(svc.saveBriefing).toHaveBeenLastCalledWith('My own words.', 'b2');
  });

  it('writes the first briefing from the tables', async () => {
    svc.prompt.mockResolvedValue({ ...PROMPT, versions: [] });
    render(<PromptTab editable model="claude-haiku-5-5" />);
    await screen.findByLabelText('Briefing');
    expect(screen.queryByText('Compare versions')).toBeNull();
    fireEvent.change(box(), { target: { value: 'First words.' } });
    svc.saveBriefing.mockResolvedValueOnce({ ...PROMPT, versions: [] });
    fireEvent.click(button('Save changes'));
    await waitFor(() => expect(svc.saveBriefing).toHaveBeenCalledWith('First words.', ''));
    let release: () => void = () => {};
    svc.writeBriefing.mockImplementationOnce(async (_m: unknown, onEvent: (e: GenieEvent) => void) => {
      onEvent({ type: 'working', kind: 'model', label: 'Writing the briefing', detail: 'm' });
      await new Promise<void>((r) => (release = r));
      onEvent({ type: 'prompt', prompt: PROMPT });
      onEvent({ type: 'done', cost_usd: 0 });
    });
    await waitFor(() => expect(button('Write it from the tables').disabled).toBe(false));
    fireEvent.click(button('Write it from the tables'));
    expect(await screen.findByText('Writing the briefing…')).toBeTruthy();
    expect(button('Write it from the tables').disabled).toBe(true);
    await act(async () => release());
    expect(await screen.findByText(/Written from the tables as they are now/)).toBeTruthy();
    expect(box().value).toBe('Start from orders.');
    expect(svc.writeBriefing.mock.calls[0][0]).toBe('claude-haiku-5-5');
  });

  it('asks before losing an edit, and says when nothing was written', async () => {
    const sure = vi.fn(() => false);
    vi.stubGlobal('confirm', sure);
    render(<PromptTab editable />);
    await screen.findByLabelText('Briefing');
    fireEvent.change(box(), { target: { value: 'Unsaved.' } });
    fireEvent.click(button('Regenerate from the tables'));
    expect(svc.writeBriefing).not.toHaveBeenCalled();
    sure.mockReturnValue(true);
    svc.writeBriefing.mockImplementationOnce(writing([{ type: 'notice', text: 'The briefing is unchanged.' }]));
    fireEvent.click(button('Regenerate from the tables'));
    expect(await screen.findByText('The briefing is unchanged.')).toBeTruthy();
    svc.writeBriefing.mockImplementationOnce(writing([{ type: 'error', message: 'Budget spent.' }]));
    fireEvent.click(button('Regenerate from the tables'));
    expect(await screen.findByText('Budget spent.')).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('says when the prompt cannot be read', async () => {
    svc.prompt.mockRejectedValue(new Error('The backend is not running.'));
    render(<PromptTab editable />);
    expect(await screen.findByText('The backend is not running.')).toBeTruthy();
  });
});
