// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentFrameworksService } from '@/services/agentFrameworksService';
import { statusService } from '@/services/statusService';
import { Go } from '@/testing/router';
import AgentFrameworksPage from './AgentFrameworksPage';

/** The text of the code shown in a section, across its highlighting spans; '' while it loads. */
const codeIn = (section: HTMLElement) => section.querySelector('pre.af-code')?.textContent ?? '';

function show(path = '/agent-frameworks', to = '/agent-frameworks?framework=crewai&example=09_rag') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AgentFrameworksPage />
      <Go to={to} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.spyOn(statusService, 'status').mockResolvedValue({
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    default_model: 'claude-haiku-5-5',
  } as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The example the left-hand list marks as shown. */
const current = (section: HTMLElement) =>
  within(section)
    .getAllByRole('button')
    .find((b) => b.getAttribute('aria-current') === 'true')?.textContent ?? '';

// The search loads every script in one bundle; under coverage's instrumentation that can take several seconds.
const SEARCH_LOAD_MS = 15000;

describe('AgentFrameworksPage', () => {
  it('starts on LangGraph: the examples down the left by level, the first one’s code and result beside them', async () => {
    show();
    const section = screen.getByRole('region', { name: 'LangGraph' });
    const list = within(section).getByRole('navigation', { name: 'Examples' });
    expect(within(list).getByRole('heading', { name: 'Basics' })).toBeTruthy();
    expect(within(list).getByRole('heading', { name: 'Production' })).toBeTruthy();
    expect(within(list).getByRole('button', { name: /11 Autonomous harness/ })).toBeTruthy();
    expect(current(section)).toMatch(/00 Hello: one call/);
    expect(within(section).getByText(/^PASS \d+s$/)).toBeTruthy();
    expect(within(section).getByText(/^on \d{4}-\d{2}-\d{2}$/)).toBeTruthy(); // the day that result was run
    expect((await within(section).findByLabelText('LangGraph code', {}, { timeout: 5000 })).textContent).toMatch(
      /StateGraph/,
    );
    expect(await within(section).findByText(/About LangGraph: versions, model and a cheatsheet/)).toBeTruthy();
  });

  it('picks a framework from the list grouped by company, and an example from the left', async () => {
    show();
    const picker = screen.getByLabelText('Framework', { selector: '.af-browse select' }) as HTMLSelectElement;
    expect(within(picker).getByRole('group', { name: 'OpenAI' })).toBeTruthy();
    fireEvent.change(picker, { target: { value: 'codex' } });
    const codex = screen.getByRole('region', { name: 'OpenAI Codex' });
    expect(within(codex).getByText(/Needs the Codex CLI/)).toBeTruthy();
    expect(within(codex).getByText('.venv/bin/python examples/sdks/codex/00_hello.py')).toBeTruthy();
    await waitFor(() => expect(codeIn(codex)).toMatch(/codex exec --json/), { timeout: 5000 });
    expect(codex.querySelector('pre .s')).toBeTruthy(); // highlighted: strings, comments and keywords coloured
    fireEvent.click(within(codex).getByRole('button', { name: /04 Agent with human approval/ }));
    expect(current(codex)).toMatch(/04 Agent/);
    expect(within(codex).getByText(/codex\/04_agent\.py --auto-approve$/)).toBeTruthy();
  });

  it('says which frameworks have the full ladder when one has only some of it', () => {
    show();
    fireEvent.change(screen.getByLabelText('Framework', { selector: '.af-browse select' }), {
      target: { value: 'camel' },
    });
    expect(screen.getByText(/The full ladder .* is in LangGraph/)).toBeTruthy();
  });

  it('copies the run command', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
    expect(writeText).toHaveBeenCalledWith(
      'examples/sdks/langgraph/.venv/bin/python examples/sdks/langgraph/00_hello.py',
    );
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  it(
    'searches the code and opens the example a result points at',
    async () => {
      show();
      fireEvent.change(screen.getByLabelText(/Search every example/), { target: { value: 'SQLiteSession' } });
      const results = await screen.findByRole('region', { name: 'Search results' }, { timeout: SEARCH_LOAD_MS });
      const hit = await within(results).findByRole('button', { name: /OpenAI Agents SDK · 07 Memory across turns/ });
      expect(within(hit).getByText(/SQLiteSession/)).toBeTruthy();
      fireEvent.click(hit);
      expect(current(screen.getByRole('region', { name: 'OpenAI Agents SDK' }))).toMatch(/07 Memory across turns/);
      fireEvent.change(screen.getByLabelText(/Search every example/), { target: { value: 'zzqqxx nothing' } });
      expect(await screen.findByText('No example matches every word.', {}, { timeout: SEARCH_LOAD_MS })).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/Search every example/), { target: { value: 'a' } });
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull());
    },
    2 * SEARCH_LOAD_MS,
  );

  it('opens the framework and example a link names', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(current(screen.getByRole('region', { name: 'CrewAI' }))).toMatch(/09 Retrieval \(RAG\)/);
  });

  it('designs a build: streams the answer, says what it sent, and reports tokens, time and cost', async () => {
    const design = vi.spyOn(agentFrameworksService, 'design').mockImplementation(async (_body, on) => {
      on.context?.({
        type: 'context',
        framework: 'LangGraph',
        files: ['NOTES.md', '02_tools.py'],
        skipped: ['10_tracing.py'],
      });
      on.text?.('## Design\n\n');
      on.text?.('```python\nprint(1)\n```');
      return {
        type: 'done',
        truncated: true,
        usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 1000 },
        total_ms: 2500,
        cost_usd: 0.0012,
      };
    });
    show();
    const box = screen.getByRole('region', { name: 'Design my build' });
    const go = within(box).getByRole('button', { name: 'Design it' });
    expect((go as HTMLButtonElement).disabled).toBe(true);
    await within(box).findByRole('option', { name: 'claude-sonnet-5-5' });
    fireEvent.change(within(box).getByLabelText('Model'), { target: { value: 'claude-sonnet-5-5' } });
    fireEvent.change(within(box).getByLabelText('What do you want to build?'), {
      target: { value: 'A bot that triages emails' },
    });
    fireEvent.click(go);
    expect(await within(box).findByRole('heading', { name: 'Design' })).toBeTruthy();
    expect(design).toHaveBeenCalledWith(
      { framework: 'langgraph', request: 'A bot that triages emails', model: 'claude-sonnet-5-5' },
      expect.any(Object),
      expect.any(AbortSignal),
    );
    expect(within(box).getByText(/Sent 2 files .*left out for length: 10_tracing\.py/)).toBeTruthy();
    expect(within(box).getByText(/hit the length limit/)).toBeTruthy();
    expect(within(box).getByText(/1,200 tokens in \(1,000 from the cache\), 300 out, 2\.5 s, \$0\.0012/)).toBeTruthy();
    expect(within(box).getByText('print(1)')).toBeTruthy();
  });

  it('shows the server’s message when the design fails, and follows the framework picker', async () => {
    vi.spyOn(statusService, 'status').mockRejectedValue(new Error('down'));
    const design = vi.spyOn(agentFrameworksService, 'design').mockRejectedValue(new Error('Budget spent'));
    show();
    const box = screen.getByRole('region', { name: 'Design my build' });
    fireEvent.change(within(box).getByLabelText(/Framework/), { target: { value: 'crewai' } });
    expect(screen.getByRole('region', { name: 'CrewAI' })).toBeTruthy();
    fireEvent.change(within(box).getByLabelText('What do you want to build?'), { target: { value: 'A crew' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Design it' }));
    expect(await within(box).findByText('Budget spent')).toBeTruthy();
    expect(design.mock.calls[0][0]).toEqual({ framework: 'crewai', request: 'A crew', model: undefined });
    expect(within(box).queryByLabelText('Model')).toBeNull(); // no backend: no models to offer
  });

  it('stops a design on request without showing an error', async () => {
    vi.spyOn(agentFrameworksService, 'design').mockImplementation(
      (_body, _on, signal) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    show();
    const box = screen.getByRole('region', { name: 'Design my build' });
    fireEvent.change(within(box).getByLabelText('What do you want to build?'), { target: { value: 'Something' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Design it' }));
    fireEvent.click(await within(box).findByRole('button', { name: 'Stop' }));
    expect(await within(box).findByRole('button', { name: 'Design it' })).toBeTruthy();
    expect(within(box).queryByText('aborted')).toBeNull();
  });

  it('compares two frameworks side by side: examples on the left, both versions of the chosen one', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Compare two side by side' }));
    const compare = screen.getByRole('region', { name: 'Compare two frameworks' });
    expect((within(compare).getByLabelText('Left') as HTMLSelectElement).value).toBe('agent-framework');
    expect((within(compare).getByLabelText('Right') as HTMLSelectElement).value).toBe('langgraph');
    const list = within(compare).getByRole('navigation', { name: 'Examples' });
    expect(
      within(list)
        .getByRole('button', { name: /00 Hello: one call/ })
        .getAttribute('aria-current'),
    ).toBe('true');
    fireEvent.click(within(list).getByRole('button', { name: /08 Workflow/ }));
    expect(await within(compare).findByLabelText('Microsoft Agent Framework code', {}, { timeout: 5000 })).toBeTruthy();
    expect((await within(compare).findByLabelText('LangGraph code')).textContent).toMatch(/StateGraph/);
    expect(within(compare).getByLabelText('Microsoft Agent Framework code').textContent).toMatch(/WorkflowBuilder/);
    // An extra script only one side has is listed, and the other side says it has none.
    fireEvent.click(within(list).getByRole('button', { name: /06 Responses · not in LangGraph/ }));
    expect(within(compare).getByText(/LangGraph has no example of this yet/)).toBeTruthy();
    fireEvent.click(within(compare).getByRole('button', { name: 'Swap' }));
    expect((within(compare).getByLabelText('Left') as HTMLSelectElement).value).toBe('langgraph');
    fireEvent.change(within(compare).getByLabelText('Right'), { target: { value: 'crewai' } });
    fireEvent.change(within(compare).getByLabelText('Left'), { target: { value: 'claude' } });
    // A task neither has any more falls back to the first one both list.
    expect(
      within(list)
        .getByRole('button', { name: /00 Hello: one call/ })
        .getAttribute('aria-current'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Browse one framework' }));
    expect(screen.getByRole('region', { name: 'LangGraph' })).toBeTruthy();
  });

  it('opens a comparison from an example, against LangGraph or, for LangGraph, Agent Framework', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /07 Memory across turns/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Compare with another framework' }));
    const compare = screen.getByRole('region', { name: 'Compare two frameworks' });
    expect((within(compare).getByLabelText('Left') as HTMLSelectElement).value).toBe('langgraph');
    expect((within(compare).getByLabelText('Right') as HTMLSelectElement).value).toBe('agent-framework');
    const list = within(compare).getByRole('navigation', { name: 'Examples' });
    expect(
      within(list)
        .getByRole('button', { name: /07 Memory across turns/ })
        .getAttribute('aria-current'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Browse one framework' }));
    fireEvent.change(screen.getByLabelText('Framework', { selector: '.af-browse select' }), {
      target: { value: 'crewai' },
    });
    fireEvent.click(screen.getByRole('button', { name: /10 Tracing/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Compare with another framework' }));
    expect((screen.getByLabelText('Right') as HTMLSelectElement).value).toBe('langgraph');
  });

  it('opens a comparison a link names, and the designer follows its left side', () => {
    show('/agent-frameworks', '/agent-frameworks?compare=crewai,google-adk&example=09_rag');
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    const compare = screen.getByRole('region', { name: 'Compare two frameworks' });
    expect(within(compare).getByRole('region', { name: 'CrewAI: Retrieval (RAG)' })).toBeTruthy();
    expect(within(compare).getByRole('region', { name: 'Google Agent Development Kit: Retrieval (RAG)' })).toBeTruthy();
    const box = screen.getByRole('region', { name: 'Design my build' });
    expect((within(box).getByLabelText(/Framework/) as HTMLSelectElement).value).toBe('crewai');
  });

  it('ignores a comparison link that names an unknown framework', () => {
    show('/agent-frameworks', '/agent-frameworks?compare=crewai,nope');
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(screen.queryByRole('region', { name: 'Compare two frameworks' })).toBeNull();
  });

  it('shows the right framework’s code when the same example is opened after switching framework', async () => {
    show();
    const browse = () => screen.getByRole('region', { name: /LangGraph|Claude/ });
    await waitFor(() => expect(codeIn(browse())).toMatch(/StateGraph[\s\S]*LangGraph|LangGraph[\s\S]*StateGraph/), {
      timeout: 5000,
    });
    fireEvent.change(screen.getByLabelText('Framework', { selector: '.af-browse select' }), {
      target: { value: 'claude' },
    });
    await waitFor(() => expect(codeIn(browse())).toMatch(/messages\.create/), { timeout: 5000 });
    expect(codeIn(browse())).not.toMatch(/StateGraph/);
  });

  it('says when copying fails, and puts the label back for new text', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
      configurable: true,
    });
    show('/agent-frameworks', '/agent-frameworks?compare=langgraph,crewai&example=00_hello');
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    const side = screen.getByRole('region', { name: 'LangGraph: Hello: one call' });
    fireEvent.click(within(side).getByRole('button', { name: 'Copy command' }));
    expect(await within(side).findByRole('button', { name: 'Select and copy' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /02 Function tools/ }));
    const next = screen.getByRole('region', { name: 'LangGraph: Function tools' });
    expect(within(next).getByRole('button', { name: 'Copy command' })).toBeTruthy();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    fireEvent.click(within(next).getByRole('button', { name: 'Copy command' }));
    expect(within(next).getByRole('button', { name: 'Select and copy' })).toBeTruthy();
  });

  it('puts "Copied" back to the label after two seconds', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Hello: one call/ }));
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(2100));
      expect(screen.getByRole('button', { name: 'Copy command' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the comparison when the designer’s framework changes, and never puts one framework on both sides', () => {
    show('/agent-frameworks', '/agent-frameworks?compare=langgraph,crewai&example=00_hello');
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    const compare = screen.getByRole('region', { name: 'Compare two frameworks' });
    const box = screen.getByRole('region', { name: 'Design my build' });
    fireEvent.change(within(box).getByLabelText(/Framework/), { target: { value: 'claude' } });
    expect((within(compare).getByLabelText('Left') as HTMLSelectElement).value).toBe('claude');
    fireEvent.change(within(box).getByLabelText(/Framework/), { target: { value: 'crewai' } });
    expect((within(compare).getByLabelText('Left') as HTMLSelectElement).value).toBe('crewai');
    expect((within(compare).getByLabelText('Right') as HTMLSelectElement).value).toBe('claude');
    fireEvent.change(within(compare).getByLabelText('Right'), { target: { value: 'crewai' } });
    expect((within(compare).getByLabelText('Left') as HTMLSelectElement).value).toBe('claude');
    expect((within(compare).getByLabelText('Right') as HTMLSelectElement).value).toBe('crewai');
    fireEvent.change(within(compare).getByLabelText('Left'), { target: { value: 'crewai' } });
    expect((within(compare).getByLabelText('Right') as HTMLSelectElement).value).toBe('claude');
  });

  it('shows the first example when a link names only a framework', () => {
    show('/agent-frameworks?framework=langgraph&example=02_tools', '/agent-frameworks?framework=claude');
    expect(current(screen.getByRole('region', { name: 'LangGraph' }))).toMatch(/02 Function tools/);
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(current(screen.getByRole('region', { name: 'Claude API (anthropic SDK)' }))).toMatch(/00 Hello/);
  });

  it('starts the designer from an idea, named for the chosen framework', () => {
    show();
    const box = screen.getByRole('region', { name: 'Design my build' });
    const ideas = within(box).getByRole('group', { name: 'Start from an idea' });
    fireEvent.click(within(ideas).getByRole('button', { name: /^A chatbot that remembers/ }));
    expect((within(box).getByLabelText('What do you want to build?') as HTMLTextAreaElement).value).toBe(
      'I want to build a chatbot that remembers each customer across conversations, using LangGraph.',
    );
  });

  it('closes the search results once one is picked', async () => {
    show();
    fireEvent.change(screen.getByLabelText(/Search every example/), { target: { value: 'SQLiteSession' } });
    const results = await screen.findByRole('region', { name: 'Search results' }, { timeout: SEARCH_LOAD_MS });
    fireEvent.click(within(results).getAllByRole('button')[0]);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull());
    expect((screen.getByLabelText(/Search every example/) as HTMLInputElement).value).toBe('');
  });

  it('keeps naming the folder a design was built from after the picker changes', async () => {
    vi.spyOn(agentFrameworksService, 'design').mockImplementation(async (_body, on) => {
      on.context?.({ type: 'context', framework: 'LangGraph', files: ['NOTES.md'], skipped: [] });
      on.text?.('Done.');
      return { type: 'done', truncated: false, usage: {}, total_ms: 1, cost_usd: null };
    });
    show();
    const box = screen.getByRole('region', { name: 'Design my build' });
    fireEvent.change(within(box).getByLabelText('What do you want to build?'), { target: { value: 'A bot' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Design it' }));
    expect(await within(box).findByText(/examples\/sdks\/langgraph\//)).toBeTruthy();
    fireEvent.change(within(box).getByLabelText(/Framework/), { target: { value: 'claude' } });
    expect(within(box).getByText(/examples\/sdks\/langgraph\//)).toBeTruthy();
  });
});
