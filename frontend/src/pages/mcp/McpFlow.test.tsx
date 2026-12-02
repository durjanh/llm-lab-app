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
    // each phase is grouped, so the diagram can frame it; a thought stands on its own
    expect(msgs[0].group).toBe(msgs[1].group);
    expect(reads.every((m) => m.group === 'Tool call 1: search_engagements (reads)')).toBe(true);
    expect(declined.group).toBe('Tool call 2: log_risk (declined by the harness)');
    expect(msgs.find((m) => m.label === 'thinking')!.group).toBeUndefined();
  });

  it('is empty for no messages', () => {
    expect(render(<McpFlow messages={[]} />).container.querySelector('.mc-flow')).toBeNull();
  });
});

const MSGS: FlowMsg[] = [
  { from: 'harness', to: 'server', label: 'tools/list', tone: 'setup', group: 'Discovery' },
  {
    from: 'server',
    to: 'harness',
    label: '2 tools',
    detail: 'search_engagements (reads)',
    tone: 'setup',
    group: 'Discovery',
  },
  { from: 'model', to: 'harness', label: 'thinking', detail: 'Let me look.', tone: 'setup' },
  { from: 'model', to: 'harness', label: 'final answer', detail: 'Done.', tone: 'answer', group: 'Answer' },
];
// the arrow carrying a label; the caption repeats the newest label, so look in the diagram only
const arrow = (label: string) =>
  [...document.querySelectorAll('.mc-label')].find((b) => b.textContent!.endsWith(` ${label}`)) ?? null;
const row = (label: string) => arrow(label)!.closest('li')!;

describe('the sequence diagram', () => {
  it('lays out every message from the start and sends them one at a time, each with its own arrow', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<McpFlow messages={MSGS} speedMs={100} />);
      // the whole diagram is there at once, faint: one row per message, a lifeline per actor, a frame per phase
      expect(container.querySelectorAll('.mc-row.ghost').length).toBe(4);
      expect(container.querySelectorAll('.mc-life').length).toBe(3);
      expect(screen.getByLabelText('Discovery').querySelectorAll('.mc-row').length).toBe(2);
      expect(container.querySelector('.mc-frame.reached')).toBeNull();
      expect(arrow('tools/list')).toBeNull(); // nothing sent yet
      expect(screen.getByText('Press Play or Step to send the first message.')).toBeTruthy();

      act(() => void vi.advanceTimersByTime(100));
      expect(row('tools/list').className).toContain('latest');
      expect(row('tools/list').className).toContain('right'); // harness → server runs left to right
      expect(row('tools/list').querySelectorAll('.mc-bar-act').length).toBe(2);
      expect(container.querySelector('.mc-actor.harness')!.className).toContain('sending');
      expect(container.querySelector('.mc-actor.server')!.className).toContain('receiving');
      expect(screen.getByLabelText('Discovery').className).toContain('reached');
      act(() => void vi.advanceTimersByTime(100));
      expect(row('2 tools').className).toContain('left');
      expect(row('tools/list').className).not.toContain('latest');
      expect(container.querySelector('.mc-caption')!.textContent).toContain('MCP server → Harness: 2 tools');

      fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
      act(() => void vi.advanceTimersByTime(500));
      expect(arrow('final answer')).toBeNull(); // paused: nothing more is sent

      fireEvent.click(screen.getByRole('button', { name: 'Step' }));
      fireEvent.click(screen.getByRole('button', { name: 'Step' }));
      expect(arrow('final answer')).toBeTruthy();
      expect(screen.getByText('4 / 4 messages')).toBeTruthy();
      expect(row('final answer').querySelector('.mc-dot')).toBeTruthy(); // the last message still travels
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(arrow('final answer')).toBeNull();
      expect(screen.getByText('3 / 4 messages')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
      expect(arrow('tools/list')).toBeNull(); // back to the start, playing again
      act(() => void vi.advanceTimersByTime(100));
      expect(arrow('tools/list')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens a sent message to show what it carried', () => {
    render(<McpFlow messages={MSGS} speedMs={100} />);
    fireEvent.click(screen.getByRole('button', { name: 'Step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Step' }));
    const plain = screen.getByRole('button', { name: /tools\/list/ });
    expect(plain).toHaveProperty('disabled', true); // nothing to show
    const tools = screen.getByRole('button', { name: /2 tools/ });
    fireEvent.click(tools);
    expect(tools.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('search_engagements (reads)', { selector: 'pre' })).toBeTruthy();
    fireEvent.click(tools);
    expect(screen.queryByText('search_engagements (reads)', { selector: 'pre' })).toBeNull();
  });

  it('found in review: a new run starts from nothing, with no message of the last run lit or open', () => {
    const { container, rerender } = render(<McpFlow messages={MSGS} speedMs={100} />);
    for (let n = 0; n < 4; n++) fireEvent.click(screen.getByRole('button', { name: 'Step' }));
    fireEvent.click(screen.getByRole('button', { name: /2 tools/ }));
    rerender(<McpFlow messages={[...MSGS]} speedMs={100} />);
    expect(screen.getByText('0 / 4 messages')).toBeTruthy();
    expect(container.querySelectorAll('.mc-row.sent').length).toBe(0);
    expect(container.querySelector('pre.mc-detail')).toBeNull();
  });

  it('found in review: a message stepped back past is closed, and does not open again on the way forward', () => {
    render(<McpFlow messages={MSGS} speedMs={100} />);
    for (let n = 0; n < 2; n++) fireEvent.click(screen.getByRole('button', { name: 'Step' }));
    fireEvent.click(screen.getByRole('button', { name: /2 tools/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' })); // back past an older message: nothing is open to close
    fireEvent.click(screen.getByRole('button', { name: 'Step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Step' }));
    expect(screen.getByRole('button', { name: /2 tools/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('found in review: a phase not reached yet is hidden from screen readers', () => {
    render(<McpFlow messages={MSGS} speedMs={100} />);
    expect(screen.queryByRole('group', { name: 'Answer' })).toBeNull();
    for (let n = 0; n < 4; n++) fireEvent.click(screen.getByRole('button', { name: 'Step' }));
    expect(screen.getByRole('group', { name: 'Answer' })).toBeTruthy();
  });

  it('found in review: playback follows the newest message only while the diagram is on screen', () => {
    vi.useFakeTimers();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    try {
      rect.mockReturnValue({ top: -2000, bottom: -1500 } as DOMRect); // scrolled well past the diagram
      render(<McpFlow messages={MSGS} speedMs={100} />);
      act(() => void vi.advanceTimersByTime(100));
      expect(scroll).not.toHaveBeenCalled();
      rect.mockReturnValue({ top: 100, bottom: 900 } as DOMRect); // the diagram is on screen
      act(() => void vi.advanceTimersByTime(100));
      expect(scroll).toHaveBeenCalled();
    } finally {
      rect.mockRestore();
      vi.useRealTimers();
    }
  });
});
