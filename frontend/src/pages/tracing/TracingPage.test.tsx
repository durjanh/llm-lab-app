// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { telemetryService, type RawTables } from '@/services/telemetryService';
import { runKql } from './kql';
import { sampleTables } from './sample';
import TracingPage, { orphans, spansOf } from './TracingPage';

const NOW = Date.now();
const row = (o: Record<string, unknown>) => ({
  TimeGenerated: NOW - 60_000,
  AppRoleName: 'llm-lab-backend',
  Properties: {},
  ...o,
});
const RAW: RawTables = {
  AppRequests: [
    row({
      Id: 'r1',
      OperationId: 't1',
      ParentId: '',
      Name: 'POST /telemetry/answer',
      Success: true,
      DurationMs: 1300,
      ResultCode: '200',
    }),
    row({
      Id: 'r2',
      OperationId: 't1',
      ParentId: 'd1',
      Name: 'POST /telemetry/retrieve',
      Success: true,
      DurationMs: 1200,
      ResultCode: '200',
    }),
    row({
      Id: 'r3',
      OperationId: 't2',
      ParentId: '',
      Name: 'POST /telemetry/answer',
      Success: false,
      DurationMs: 90,
      ResultCode: '502',
    }),
    row({
      Id: 'r4',
      OperationId: 't3',
      ParentId: '',
      Name: 'POST /telemetry/retrieve',
      Success: true,
      DurationMs: 10,
      ResultCode: '200',
    }),
  ],
  AppDependencies: [
    row({
      Id: 'd1',
      OperationId: 't1',
      ParentId: 'r1',
      Name: 'POST /api/telemetry/retrieve',
      Target: 'retrieval',
      Success: true,
      DurationMs: 1210,
    }),
    row({
      Id: 'd2',
      OperationId: 't1',
      ParentId: 'r1',
      Name: 'chat stub-small',
      Target: 'model-endpoint',
      Success: true,
      DurationMs: 60,
      TimeGenerated: NOW - 58_700,
    }),
    row({
      Id: 'd3',
      OperationId: 't2',
      ParentId: 'r3',
      Name: 'chat stub-small',
      Target: 'model-endpoint',
      Success: false,
      DurationMs: 50,
    }),
  ],
  AppExceptions: [
    row({
      OperationId: 't2',
      OperationName: 'POST /telemetry/answer',
      ExceptionType: 'ModelUnavailable',
      ProblemId: 'ModelUnavailable at chat stub-small',
    }),
  ],
  AppMetrics: [row({ Name: 'answers_served', Sum: 1, Properties: { model: 'stub-small' } })],
};
const STATUS = {
  service: 'llm-lab-backend',
  azure: 'Not configured: set it.',
  spans: 7,
  points: 1,
  models: ['stub-small', 'stub-large'],
};

beforeEach(() => {
  vi.spyOn(telemetryService, 'status').mockResolvedValue(STATUS);
  vi.spyOn(telemetryService, 'tables').mockResolvedValue(RAW);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const card = async (title: RegExp) => within((await screen.findByRole('heading', { name: title })).closest('section')!);

describe('the tracing page', () => {
  it('lists the slowest requests, opens a waterfall, and finds the orphan', async () => {
    render(<TracingPage />);
    const traces = await card(/Follow one request/);
    expect(await traces.findByText(/1 request to retrieval started a trace of its own/)).toBeTruthy();
    const slowest = traces.getAllByRole('button')[0];
    expect(slowest.textContent).toContain('1300 ms');
    fireEvent.click(slowest);
    const spans = traces.getByRole('list', { name: 'Spans in this trace' });
    expect([...spans.children].map((li) => li.textContent?.split(' (')[0])).toEqual([
      'POST /telemetry/answer',
      'POST /api/telemetry/retrieve',
      'POST /telemetry/retrieve',
      'chat stub-small',
    ]);
    fireEvent.click(slowest);
    expect(traces.queryByRole('list', { name: 'Spans in this trace' })).toBeNull();
    expect(screen.getByText(/Service name/).textContent).toContain('7 spans kept in memory');
    expect(screen.queryByText(/recorded sample/)).toBeNull();
  });

  it('runs queries, from the presets and typed, says why one is wrong, and draws charts', async () => {
    render(<TracingPage />);
    const kql = await card(/Ask it in KQL/);
    expect(await kql.findAllByText('POST /telemetry/answer')).toHaveLength(2); // the first preset, run on load: two codes
    fireEvent.click(kql.getByRole('button', { name: 'Failures and slow calls by dependency' }));
    expect(kql.getByText('model-endpoint')).toBeTruthy();
    fireEvent.change(kql.getByLabelText('KQL query'), { target: { value: 'AppRequests | where Nope == 1' } });
    fireEvent.click(kql.getByRole('button', { name: 'Run' }));
    expect(kql.getByText('There is no column called "Nope" here.')).toBeTruthy();
    fireEvent.click(kql.getByRole('button', { name: 'A custom metric over time, by model' }));
    expect(kql.getByRole('img', { name: 'answers by TimeGenerated, one series per model' })).toBeTruthy();
    fireEvent.click(kql.getByRole('button', { name: 'Failed dependencies every five minutes' }));
    expect(kql.getByRole('img', { name: /failures by TimeGenerated/ }).querySelectorAll('rect').length).toBe(1);
    fireEvent.change(kql.getByLabelText('KQL query'), {
      target: { value: 'AppRequests | project Name | render columnchart' },
    });
    fireEvent.click(kql.getByRole('button', { name: 'Run' }));
    expect(kql.getByText('There is no number to chart.')).toBeTruthy();
    fireEvent.change(kql.getByLabelText('KQL query'), {
      target: { value: 'AppRequests | summarize n = count() by Name | render columnchart' },
    });
    fireEvent.click(kql.getByRole('button', { name: 'Run' }));
    expect(kql.getByRole('img', { name: 'n by Name' })).toBeTruthy();
  });

  it('evaluates the alert rule on the telemetry and explains the six failures', async () => {
    render(<TracingPage />);
    const alert = await card(/Turn it into an alert/);
    expect(await alert.findByText(/checks were over the threshold/)).toBeTruthy();
    expect(alert.getByText(/The next check, at .* UTC, would see (\d+) so far\./)).toBeTruthy();
    fireEvent.change(alert.getAllByRole('combobox')[0], { target: { value: String(60 * 60_000) } });
    fireEvent.change(alert.getByRole('spinbutton'), { target: { value: '0' } });
    expect(alert.getByText(/would see [1-9]\d* so far and fire/)).toBeTruthy();
    fireEvent.change(alert.getAllByRole('combobox')[1], { target: { value: String(60_000) } });
    expect(alert.getByText(/the first at/)).toBeTruthy();
    expect(alert.getByText('it stays quiet')).toBeTruthy();
    expect(alert.getByText('it fires')).toBeTruthy();
  });

  it('sends a drill, refreshes, clears, and says why a drill failed', async () => {
    const drill = vi
      .spyOn(telemetryService, 'drill')
      .mockResolvedValueOnce({ sent: 20, codes: { '200': 16, '502': 4 } });
    const clear = vi.spyOn(telemetryService, 'clear').mockResolvedValue({ ...STATUS, spans: 0 });
    render(<TracingPage />);
    const traffic = await card(/Make some traffic/);
    await traffic.findByText(/Service name/);
    fireEvent.change(traffic.getByRole('spinbutton', { name: 'Requests' }), { target: { value: '7' } });
    fireEvent.change(traffic.getByRole('combobox', { name: /Model/ }), { target: { value: 'stub-large' } });
    fireEvent.change(traffic.getByRole('slider'), { target: { value: '0.5' } });
    const numbers = traffic.getAllByRole('spinbutton');
    fireEvent.change(numbers[1], { target: { value: '2' } });
    fireEvent.change(numbers[2], { target: { value: '900' } });
    fireEvent.click(traffic.getByRole('checkbox'));
    fireEvent.click(traffic.getByRole('button', { name: 'Send the requests' }));
    expect(await traffic.findByText('16 answered 200, 4 answered 502.')).toBeTruthy();
    expect(drill).toHaveBeenCalledWith({
      requests: 7,
      model: 'stub-large',
      fail_rate: 0.5,
      slow_every: 2,
      slow_ms: 900,
      propagate: false,
    });
    fireEvent.click(traffic.getByRole('button', { name: 'Refresh' }));
    fireEvent.click(traffic.getByRole('button', { name: 'Clear the telemetry' }));
    await waitFor(() => expect(clear).toHaveBeenCalled());
    drill.mockRejectedValueOnce(new Error('the backend stopped'));
    fireEvent.click(traffic.getByRole('button', { name: 'Send the requests' }));
    expect(await screen.findByText('the backend stopped')).toBeTruthy();
    clear.mockRejectedValueOnce(new Error('could not clear'));
    fireEvent.click(traffic.getByRole('button', { name: 'Clear the telemetry' }));
    expect(await screen.findByText('could not clear')).toBeTruthy();
  });

  it('shows a recorded sample when there is no backend', async () => {
    vi.spyOn(telemetryService, 'status').mockRejectedValue(new Error('offline'));
    render(<TracingPage />);
    expect(await screen.findByText(/recorded sample of two hours/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Send the requests' }) as HTMLButtonElement).disabled).toBe(true);
    expect((await card(/Ask it in KQL/)).getByText(/AppRequests \(720\)/)).toBeTruthy();
  });

  it('says when the backend fails, instead of showing the sample as its telemetry', async () => {
    const { ApiError } = await import('@/services/apiClient');
    vi.spyOn(telemetryService, 'tables').mockRejectedValue(new ApiError('The tables could not be read.', 500));
    render(<TracingPage />);
    expect(await screen.findByText('The tables could not be read.')).toBeTruthy(); // found in review
    expect(screen.queryByText(/recorded sample/)).toBeNull();
  });

  it('copes with no requests yet', async () => {
    vi.spyOn(telemetryService, 'tables').mockResolvedValue({
      AppRequests: [],
      AppDependencies: [],
      AppExceptions: [],
      AppMetrics: [],
    });
    render(<TracingPage />);
    expect(await screen.findByText('No requests yet: send some above.')).toBeTruthy();
  });
});

describe('the sample and the helpers', () => {
  it('is the same every visit, and holds a burst of failures and a slow spell', () => {
    const now = Date.UTC(2026, 11, 21, 12);
    const tables = sampleTables(now);
    expect(sampleTables(now)).toEqual(tables);
    const [worst] = runKql(
      'AppDependencies | where Success == false | summarize n = count() by Target | order by n desc',
      tables,
      now,
    ).rows;
    expect(worst.Target).toBe('model-endpoint');
    const [slow] = runKql('AppRequests | where ParentId == "" | top 1 by DurationMs', tables, now).rows;
    expect(Number(slow.DurationMs)).toBeGreaterThan(1500);
    expect(orphans(tables)).toEqual([]);
    expect(spansOf(tables, String(slow.OperationId)).map((s) => s.depth)).toEqual([0, 1, 2, 3, 1]);
    expect(spansOf({}, 'x')).toEqual([]);
  });
});
