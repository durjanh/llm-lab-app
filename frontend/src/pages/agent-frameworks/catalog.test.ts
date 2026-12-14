import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COMPANIES,
  FRAMEWORKS,
  LEVELS,
  RESULTS,
  RUNGS,
  frameworkById,
  inWords,
  ladderOf,
  loadFile,
  parseNotes,
  RAN,
  RESULTS_DATE,
  partnerOf,
  stdlibOnly,
  runCommand,
  rungFor,
  scriptsOf,
  search,
} from './catalog';

describe('the agent frameworks catalogue', () => {
  it('lists every framework under exactly one company, and every one has its folder and notes', async () => {
    const listed = COMPANIES.flatMap((c) => c.frameworks);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(FRAMEWORKS.map((f) => f.id).sort());
    for (const f of FRAMEWORKS) {
      expect(scriptsOf(f.id).length, f.id).toBeGreaterThan(0);
      expect(await loadFile(f.id, 'NOTES.md'), f.id).toMatch(/^# /);
    }
  });

  it('gives the ladder frameworks every rung, simplest first', () => {
    const ladder = FRAMEWORKS.filter((f) => f.ladder).map((f) => f.id);
    expect(ladder).toEqual([
      'langgraph',
      'agent-framework',
      'claude',
      'openai-agents',
      'google-adk',
      'crewai',
      'bedrock-agents',
    ]);
    for (const id of ladder)
      expect(
        ladderOf(id)
          .slice(0, RUNGS.length)
          .map((r) => r.task),
      ).toEqual(RUNGS.map((r) => r.task));
    expect(RUNGS.every((r) => (LEVELS as readonly string[]).includes(r.level))).toBe(true);
  });

  it('names an extra script from its file and lists it after the ladder', () => {
    expect(rungFor('06_responses')).toMatchObject({ title: 'Responses', level: 'More' });
    expect(ladderOf('agent-framework').at(-1)?.task).toBe('06_responses');
    expect(rungFor('02_tools').title).toBe('Function tools');
  });

  it('names any number of frameworks in a sentence, even none', () => {
    expect(inWords([])).toBe('none of them');
    expect(inWords(['LangGraph'])).toBe('LangGraph');
    expect(inWords(['LangGraph', 'CrewAI'])).toBe('LangGraph and CrewAI');
    expect(inWords(['A', 'B', 'C'])).toBe('A, B and C');
  });

  it('lists the scripts either of two frameworks has, ladder first and each once', () => {
    const both = ladderOf('agent-framework', 'langgraph').map((r) => r.task);
    expect(both.filter((t) => t === '06_responses')).toHaveLength(1);
    expect(both.at(-1)).toBe('06_responses');
    expect(new Set(both).size).toBe(both.length);
    expect(both).toEqual(expect.arrayContaining(ladderOf('langgraph').map((r) => r.task)));
  });

  it('finds nothing for an unknown framework or file', async () => {
    expect(frameworkById('nope')).toBeUndefined();
    await expect(loadFile('langgraph', 'missing.py')).resolves.toBeNull();
  });

  it('builds the run command, with auto-approve for the agent and the lab’s Python where a folder has none', () => {
    expect(runCommand(frameworkById('langgraph')!, '02_tools')).toBe(
      'examples/sdks/langgraph/.venv/bin/python examples/sdks/langgraph/02_tools.py',
    );
    expect(runCommand(frameworkById('claude')!, '04_agent')).toMatch(/04_agent\.py --auto-approve$/);
    expect(runCommand(frameworkById('codex')!, '00_hello')).toBe('.venv/bin/python examples/sdks/codex/00_hello.py');
  });

  it('reads the results run_all.py wrote to RESULTS.json, with the date of the run', () => {
    expect(RESULTS.langgraph['00_hello']).toMatch(/^(PASS|FAIL|SKIP|ERROR|TIMEOUT) \d+s$|^—$/);
    expect(RESULTS_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(RAN.langgraph['00_hello'] <= RESULTS_DATE).toBe(true); // each result's own day, none after the latest
  });

  it('lists every example folder, so a new one cannot be left off the page', () => {
    const folders = Object.keys(import.meta.glob('../../../../examples/sdks/*/NOTES.md')).map((p) =>
      p.split('/').at(-2),
    );
    expect([...folders].sort()).toEqual(FRAMEWORKS.map((f) => f.id).sort());
  });

  it('runs a folder whose requirements list no packages on the lab’s own Python', () => {
    expect(stdlibOnly('codex')).toBe(true);
    expect(stdlibOnly('langgraph')).toBe(false);
    expect(stdlibOnly('nope')).toBe(false);
  });

  it('pairs a framework with LangGraph to compare, and LangGraph with Agent Framework', () => {
    expect(partnerOf('crewai')).toBe('langgraph');
    expect(partnerOf('langgraph')).toBe('agent-framework');
  });

  it('reads the notes’ opening facts and cheatsheet, keeping escaped pipes inside a cell', () => {
    const md = [
      '# X',
      '- Package: x 1.0',
      '- Status: active',
      '## Cheatsheet',
      '| Concept | How |',
      '|---|---|',
      '| Tools | `@tool` \\| `bind_tools` |',
      '| Loop | graph |',
      '## Gotchas',
      '| not | this |',
    ].join('\n');
    expect(parseNotes(md)).toEqual({
      facts: ['Package: x 1.0', 'Status: active'],
      cheatsheet: [
        ['Tools', '`@tool` \\| `bind_tools`'],
        ['Loop', 'graph'],
      ],
    });
    expect(parseNotes('# Y\n- only a fact')).toEqual({ facts: ['only a fact'], cheatsheet: [] });
  });

  it('searches titles and code, and shows the matching line only when the match was in the code', async () => {
    expect(await search('   ')).toEqual([]);
    const byTitle = await search('workflow langgraph');
    expect(byTitle.map((h) => `${h.framework.id}/${h.rung.task}`)).toContain('langgraph/08_workflow');
    expect(byTitle.find((h) => h.rung.task === '08_workflow')?.line).toBeUndefined();
    const byCode = await search('InMemorySaver');
    const hit = byCode.find((h) => h.framework.id === 'langgraph' && h.rung.task === '07_memory');
    expect(hit?.line).toMatch(/InMemorySaver/);
  });

  it('lays the page out as one wide column, so everything starts at the same left edge', () => {
    // The test environment applies no CSS, so check the rules: a wider main, and no section pulled out to the window.
    const css = readFileSync('src/pages/agent-frameworks/agent-frameworks.css', 'utf8'); // vitest runs in frontend/
    expect(css).toMatch(/\.lab main\.page-agent-frameworks \{\s*max-width: 1480px;/);
    expect(css).not.toMatch(/left: 50%/);
    expect(css).toMatch(/\.af-run code \{\s*flex: 1 1 100%;/); // the command on its own line, the buttons below
  });
});
