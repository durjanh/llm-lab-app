// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpStep } from '@/services/mcpLabService';
import McpFlow, { buildFlow, type FlowMsg } from './McpFlow';

afterEach(cleanup);

const TOOLS = [
  { name: 'search_engagements', reads: true },
  { name: 'log_risk', reads: false },
];

describe('buildFlow', () => {
  it('turns the steps into the messages that pass between model, harness and server', () => {
    const steps: McpStep[] = [
      { kind: 'call', tool: 'search_engagements', input: { status: 'active' }, result: '[]', writes: false },
      { kind: 'say', text: 'Let me check the details.' },
      { kind: 'call', tool: 'log_risk', input: { id: 'ENG-1' }, declined: true, result: 'writes off', writes: true },
      { kind: 'answer', text: 'One engagement is high risk.' },
    ];
    const msgs = buildFlow(steps, TOOLS);
    expect(msgs[0]).toMatchObject({ from: 'harness', to: 'server', label: 'tools/list' });
    expect(msgs[1].label).toBe('2 tools');
    // a read call makes four hops: model→harness, harness→server, server→harness, harness→model
    const reads = msgs.filter(
      (m) => m.label.includes('search_engagements') || (m.label === 'result' && m.tone === 'read'),
    );
    expect(reads.length).toBe(4);
    expect(msgs.some((m) => m.label === 'thinking' && m.detail === 'Let me check the details.')).toBe(true);
    const declined = msgs.find((m) => m.tone === 'declined')!;
    expect(declined).toMatchObject({ from: 'harness', to: 'model', label: 'declined' });
    // a declined write never reaches the server
    expect(msgs.some((m) => m.to === 'server' && m.label.includes('log_risk'))).toBe(false);
    expect(msgs[msgs.length - 1]).toMatchObject({ label: 'final answer', tone: 'answer' });
  });

  it('is empty for no messages', () => {
    expect(render(<McpFlow messages={[]} />).container.querySelector('.mc-flow')).toBeNull();
  });
});

const MSGS: FlowMsg[] = [
  { from: 'harness', to: 'server', label: 'tools/list', tone: 'setup' },
  { from: 'server', to: 'harness', label: '2 tools', tone: 'setup' },
  { from: 'model', to: 'harness', label: 'final answer', detail: 'Done.', tone: 'answer' },
];

describe('the animated flow', () => {
  it('reveals the messages one at a time, and can be stepped, paused and replayed', () => {
    vi.useFakeTimers();
    try {
      render(<McpFlow messages={MSGS} speedMs={100} />);
      expect(screen.queryByText('tools/list')).toBeNull(); // nothing shown yet
      act(() => void vi.advanceTimersByTime(100));
      expect(screen.getByText('tools/list')).toBeTruthy();
      act(() => void vi.advanceTimersByTime(100));
      expect(screen.getByText('2 tools')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
      act(() => void vi.advanceTimersByTime(500));
      expect(screen.queryByText('final answer')).toBeNull(); // paused: no further reveal

      fireEvent.click(screen.getByRole('button', { name: 'Step' }));
      expect(screen.getByText('final answer')).toBeTruthy();
      expect(screen.getByText('3 / 3 messages')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
      expect(screen.queryByText('tools/list')).toBeNull(); // back to the start, playing again
      act(() => void vi.advanceTimersByTime(100));
      expect(screen.getByText('tools/list')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
