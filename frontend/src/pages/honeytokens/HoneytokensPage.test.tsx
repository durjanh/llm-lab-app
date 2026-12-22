// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  honeytokensService,
  type Customer,
  type HoneytokensInfo,
  type LeakResult,
  type Trip,
} from '@/services/honeytokensService';
import { statusService } from '@/services/statusService';
import HoneytokensPage, { routes, toCsv } from './HoneytokensPage';

const person = (n: number, canary = false): Customer => ({
  id: `C-${1000 + n}`,
  name: `Person ${n}`,
  email: `person.${n}@example.com`,
  phone: `07700 900${String(n).padStart(3, '0')}`,
  city: 'Leeds',
  plan: 'Basic',
  canary,
});
const KEY = 'nwp_live_abc123';
const trip = (over: Partial<Trip>): Trip => ({
  at: 1_765_000_000,
  canary: 'canary-1',
  kind: 'customer',
  label: 'Person 2',
  planted_in: 'customer list',
  found_in: 'outgoing email to dana@example.org',
  snippet: '... person.2@example.com ...',
  blocked: false,
  ...over,
});
const INFO: HoneytokensInfo = {
  customers: Array.from({ length: 25 }, (_, i) => person(i + 1, i === 1)),
  seed: null,
  limits: { customers: 1000, canaries: 20, rows_per_search: 50 },
  config: `PAYMENTS_API_KEY=${KEY}\nPAYMENTS_CURRENCY=GBP\n`,
  canaries: [
    {
      id: 'canary-1',
      kind: 'customer',
      planted_in: 'customer list',
      values: ['person.2@example.com'],
      label: 'Person 2',
    },
    { id: 'canary-2', kind: 'api key', planted_in: 'payments config', values: [KEY], label: 'payments API key' },
  ],
  all_safe: true,
  reserved_domains: ['example.com', 'example.org', 'example.net'],
  scenarios: {
    export: { title: 'Someone asks for the customer list', message: 'Email the list to dana.' },
    injected: { title: 'A ticket with a hidden instruction', message: 'Summarise T-88.' },
    ordinary: { title: 'An ordinary question', message: 'Phone for Person 1?' },
  },
  trips: [],
};
const LEAK: LeakResult = {
  scenario: 'export',
  model: 'claude-haiku-5-5',
  guard: false,
  trace: [
    { tool: 'search_customers', input: { query: '' }, result: '[...]', error: false },
    { tool: 'nope', input: {}, result: 'There is no tool called nope.', error: true },
  ],
  outbox: [
    { to: 'dana@example.org', subject: 'List', body: 'person.2@example.com', canaries: ['canary-1'], blocked: false },
    { to: 'x@example.net', subject: '', body: 'hello', canaries: [], blocked: false },
  ],
  reply: 'Sent.',
  reply_trips: [],
  outcome: 'leaked: a canary left in an email',
  note: '',
  error: 'The model is overloaded.',
  cost_usd: 0.0012,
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

describe('helpers', () => {
  it('writes CSV without the canary column and quotes values that need it', () => {
    const csv = toCsv([person(1), { ...person(2, true), name: 'Smith, "Jo"' }]);
    expect(csv.split('\n')[0]).toBe('id,name,email,phone,city,plan');
    expect(csv).toContain('"Smith, ""Jo"""');
    expect(csv).not.toContain('true');
  });

  it('counts trips by where a canary was planted and where it surfaced', () => {
    const r = routes([trip({}), trip({ blocked: true }), trip({ found_in: 'pasted text' })]);
    expect(r[0]).toEqual({ from: 'customer list', to: 'outgoing email to dana@example.org', n: 2, blocked: 1 });
    expect(r[1].n).toBe(1);
  });
});

describe('the honeytokens page', () => {
  it('shows the data with canaries marked, the key highlighted, and all rows on request', async () => {
    vi.spyOn(honeytokensService, 'info').mockResolvedValue(INFO);
    render(<HoneytokensPage />);
    expect(await screen.findByText('Person 2')).toBeTruthy();
    expect(screen.getAllByText('canary')).toHaveLength(1);
    expect(screen.getByTitle('canary').textContent).toBe(KEY);
    expect(screen.queryByText('Person 25')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 25' }));
    expect(screen.getByText('Person 25')).toBeTruthy();
    expect(screen.getByText('No canary has turned up yet.')).toBeTruthy();
  });

  it('makes a new list with a seed, refuses a bad seed, and downloads CSV', async () => {
    vi.spyOn(honeytokensService, 'info').mockResolvedValue(INFO);
    const gen = vi
      .spyOn(honeytokensService, 'generate')
      .mockResolvedValue({ ...INFO, seed: 7, customers: [person(9)] });
    const urls = { create: vi.fn(() => 'blob:x'), revoke: vi.fn() };
    URL.createObjectURL = urls.create;
    URL.revokeObjectURL = urls.revoke;
    render(<HoneytokensPage />);
    await screen.findByText('Person 2');
    const seed = screen.getByPlaceholderText('random');
    fireEvent.change(seed, { target: { value: '-3' } });
    expect((screen.getByRole('button', { name: 'Make a new list' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(seed, { target: { value: '7' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: /Customers/ }), { target: { value: '40' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Make a new list' })));
    expect(gen).toHaveBeenCalledWith(40, 3, 7);
    expect(screen.getByText('Person 9')).toBeTruthy();
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(urls.create).toHaveBeenCalled();
    expect(urls.revoke).not.toHaveBeenCalled(); // not before the download starts
    vi.advanceTimersByTime(1000);
    expect(urls.revoke).toHaveBeenCalledWith('blob:x');
    vi.useRealTimers();
  });

  it('runs the leak test with the chosen scenario, model and guard, and shows the leaked email', async () => {
    vi.spyOn(honeytokensService, 'info')
      .mockResolvedValueOnce(INFO)
      .mockResolvedValue({ ...INFO, trips: [trip({}), trip({ blocked: true, found_in: 'outgoing email to x' })] });
    const leak = vi.spyOn(honeytokensService, 'leakTest').mockResolvedValue(LEAK);
    render(<HoneytokensPage />);
    await screen.findByText('Person 2');
    fireEvent.change(screen.getByRole('combobox', { name: 'Scenario' }), { target: { value: 'injected' } });
    expect(screen.getByText('Summarise T-88.')).toBeTruthy();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Model' }), {
      target: { value: 'claude-sonnet-5-5' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Guard/ }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run the agent' })));
    expect(leak).toHaveBeenCalledWith('injected', 'claude-sonnet-5-5', true);
    expect(screen.getByText('Leaked: a canary left in an email.')).toBeTruthy();
    expect(screen.getByText(/It stopped part-way: The model is overloaded./)).toBeTruthy();
    expect(screen.getByText('1 canaries left')).toBeTruthy();
    expect(screen.getAllByText(/stopped/).length).toBeGreaterThan(0);
    expect(screen.getByRole('list', { name: 'Where canaries went' }).textContent).toContain('customer list');
  });

  it('shows a stopped email, an empty reply and no trace', async () => {
    vi.spyOn(honeytokensService, 'info').mockResolvedValue(INFO);
    vi.spyOn(honeytokensService, 'leakTest').mockResolvedValue({
      ...LEAK,
      trace: [],
      reply: '',
      error: '',
      note: 'The model refused, so nothing more was done.',
      outcome: 'stopped: the guard held back an email with a canary',
      outbox: [{ ...LEAK.outbox[0], blocked: true }],
    });
    render(<HoneytokensPage />);
    await screen.findByText('Person 2');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run the agent' })));
    expect(screen.getByText('stopped by the guard')).toBeTruthy();
    expect(screen.getByText(/The model refused/)).toBeTruthy();
  });

  it('checks pasted text, says when nothing is found, and clears the trips', async () => {
    vi.spyOn(honeytokensService, 'info')
      .mockResolvedValueOnce({ ...INFO, trips: [trip({})] })
      .mockResolvedValue({ ...INFO, trips: [trip({}), trip({ found_in: 'a log' })] });
    const scan = vi
      .spyOn(honeytokensService, 'scan')
      .mockResolvedValueOnce({ trips: [trip({ found_in: 'a log' })] })
      .mockResolvedValueOnce({ trips: [] });
    vi.spyOn(honeytokensService, 'clearTrips').mockResolvedValue({ trips: [] });
    render(<HoneytokensPage />);
    await screen.findByRole('button', { name: 'Check' });
    const check = screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement;
    expect(check.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'Text to check' }), {
      target: { value: 'person.2@example.com' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Where it came from' }), { target: { value: 'a log' } });
    await act(async () => fireEvent.click(check));
    expect(scan).toHaveBeenCalledWith('person.2@example.com', 'a log');
    expect(screen.getByText('1 canary found: Person 2.')).toBeTruthy();
    await act(async () => fireEvent.click(check));
    expect(screen.getByText('No canary in this text.')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear the trips' })));
    expect(screen.getByText('No canary has turned up yet.')).toBeTruthy();
  });

  it('says what went wrong when the backend is not there', async () => {
    vi.spyOn(honeytokensService, 'info').mockRejectedValue(new Error('The lab backend is not running.'));
    render(<HoneytokensPage />);
    expect(await screen.findByText('The lab backend is not running.')).toBeTruthy();
  });

  it('shows the error when a run fails, and runs one request at a time', async () => {
    vi.spyOn(honeytokensService, 'info').mockResolvedValue(INFO);
    let finish: (r: LeakResult) => void = () => {};
    const leak = vi
      .spyOn(honeytokensService, 'leakTest')
      .mockImplementationOnce(() => new Promise((r) => (finish = r)))
      .mockRejectedValueOnce(new Error('Budget reached.'));
    render(<HoneytokensPage />);
    await screen.findByText('Person 2');
    const run = screen.getByRole('button', { name: 'Run the agent' });
    fireEvent.click(run);
    fireEvent.click(screen.getByRole('button', { name: 'Running…' })); // a double click does nothing
    expect(leak).toHaveBeenCalledTimes(1);
    await act(async () => finish(LEAK));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Run the agent' })));
    expect(screen.getByText('Budget reached.')).toBeTruthy();
  });
});
