// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistantService, type McpServer } from '@/services/assistantService';
import { McpDialog } from './McpDialog';

const SERVER: McpServer = {
  id: 's1',
  name: 'Team wiki',
  url: 'https://wiki.example.com/mcp',
  enabled: true,
  ask_before_call: false,
  token_set: false,
  status: 'ok',
  message: '',
  checked_at: null,
  tools: [],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the MCP servers dialog', () => {
  it('shows the server message when adding a server fails', async () => {
    vi.spyOn(assistantService, 'addMcpServer').mockRejectedValue(new Error('Could not reach the server'));
    render(<McpDialog servers={[]} onServers={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText('Team wiki'), { target: { value: 'Wiki' } });
    fireEvent.change(screen.getByPlaceholderText('https://example.com/mcp'), {
      target: { value: 'https://example.com/mcp' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add server' }));
    await waitFor(() => expect(screen.getByText('Could not reach the server')).toBeTruthy());
  });

  it('shows the server message when checking a server fails', async () => {
    vi.spyOn(assistantService, 'checkMcpServer').mockRejectedValue(new Error('Connection refused'));
    render(<McpDialog servers={[SERVER]} onServers={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await waitFor(() => expect(screen.getByText('Connection refused')).toBeTruthy());
  });
});
