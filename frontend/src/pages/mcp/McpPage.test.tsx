// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpLabService, statusService, type LiveStatus } from '@/services';
import McpPage from './McpPage';

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    available: true,
    has_credentials: true,
    default_model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5'],
  } as unknown as LiveStatus);
  vi.spyOn(mcpLabService, 'info').mockResolvedValue({
    url: 'http://localhost:8000/mcp',
    tokens: { 'demo-read': 'demo-read' },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the MCP page', () => {
  it('plays the behind-the-scenes flow when the harness runs', async () => {
    vi.spyOn(mcpLabService, 'ask').mockResolvedValue({
      steps: [
        { kind: 'call', tool: 'search_engagements', input: { status: 'active' }, result: '[]', writes: false },
        { kind: 'call', tool: 'log_risk', input: { id: 'ENG-1' }, declined: true, result: 'writes off', writes: true },
        { kind: 'answer', text: 'One is high risk.' },
      ],
      cost: 0.0012,
      tools: [
        { name: 'search_engagements', reads: true },
        { name: 'log_risk', reads: false },
      ],
    });
    render(<McpPage />);
    const ask = await screen.findByRole('button', { name: /Ask/ });
    await act(async () => fireEvent.click(ask));
    // The flow diagram appears with its lanes and the first protocol message.
    expect(screen.getByLabelText('MCP flow')).toBeTruthy();
    expect(screen.getAllByText('Harness').length).toBeGreaterThan(0);
    expect(await screen.findByText('tools/list')).toBeTruthy();
    expect(screen.getByText(/about \$0.0012/)).toBeTruthy();
  });

  it('warns when the backend is not running', async () => {
    vi.spyOn(mcpLabService, 'info').mockRejectedValue(new Error('down'));
    render(<McpPage />);
    expect(await screen.findByText(/The lab backend is not running/)).toBeTruthy();
  });

  it('explains when live Claude is not ready, and keeps the harness button disabled', async () => {
    vi.spyOn(statusService, 'status').mockResolvedValue({
      available: false,
      has_credentials: false,
      models: ['claude-haiku-5-5'],
      reason: 'No API key set.',
    } as unknown as LiveStatus);
    render(<McpPage />);
    expect(await screen.findByText('No API key set.')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Ask/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the error when the harness call fails', async () => {
    vi.spyOn(mcpLabService, 'ask').mockRejectedValue(new Error('no API key'));
    render(<McpPage />);
    const ask = await screen.findByRole('button', { name: /Ask/ });
    await act(async () => fireEvent.click(ask));
    expect(await screen.findByText('no API key')).toBeTruthy(); // waits: under load the error can land a moment later
  });
});
