/* The agent framework examples, read from the repo itself: the page shows the scripts in examples/sdks/ that run and
   pass their checks (examples/sdks/TASKS.md), their NOTES.md, and the last results run_all.py wrote to RESULTS.json,
   so nothing here is a second copy that could drift from the code. */
import results from '../../../../examples/sdks/RESULTS.json';
import { hasAll, queryWords } from '@/lib/search';

/** Every script and notes file in examples/sdks/<folder>/, each loaded on its own when first shown. Search reads
    them all at once from ./code instead, one request rather than one per file. */
const LAZY = import.meta.glob<string>(['../../../../examples/sdks/*/*.py', '../../../../examples/sdks/*/NOTES.md'], {
  query: '?raw',
  import: 'default',
});
const PATHS = Object.keys(LAZY);
const SCRIPTS = new Map<string, string[]>(); // scriptsOf's answers: the file list never changes once built
const PREFIX = '../../../../examples/sdks/';

/** Each folder's requirements.txt: one that lists no packages runs on the lab's own .venv, as run_all.py does. */
const REQUIREMENTS = import.meta.glob<string>('../../../../examples/sdks/*/requirements.txt', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export interface Company {
  id: string;
  name: string;
  frameworks: string[];
}

export interface Framework {
  /** Its folder in examples/sdks/. */
  id: string;
  name: string;
  about: string;
  /** Has a script for every rung of the ladder, worked out from its folder rather than set by hand. */
  ladder: boolean;
  /** Says when the examples need an account the lab does not have, so they print SKIP. */
  needs?: string;
}

export interface Rung {
  task: string;
  title: string;
  shows: string;
  level: string;
}

export const LEVELS = ['Basics', 'Tools', 'Context and memory', 'Agents', 'Orchestration', 'Production'] as const;

/** The ladder, simplest first. File numbers follow the order the tasks were added, not difficulty. */
export const RUNGS: Rung[] = [
  {
    task: '00_hello',
    title: 'Hello: one call',
    shows: 'One prompt, one reply, and the tokens it used.',
    level: 'Basics',
  },
  {
    task: '01_structured',
    title: 'Structured output',
    shows: 'One call that returns a typed object instead of text.',
    level: 'Basics',
  },
  {
    task: '06_streaming',
    title: 'Streaming',
    shows: 'The answer printed as it is written, and tool calls as they happen.',
    level: 'Basics',
  },
  {
    task: '02_tools',
    title: 'Function tools',
    shows: 'Python functions as tools; the framework runs the tool loop.',
    level: 'Tools',
  },
  { task: '03_mcp', title: 'Tools over MCP', shows: 'The same tools from an MCP server over stdio.', level: 'Tools' },
  {
    task: '07_memory',
    title: 'Memory across turns',
    shows: 'Two turns in one conversation, then a new one that must not know the first.',
    level: 'Context and memory',
  },
  {
    task: '09_rag',
    title: 'Retrieval (RAG)',
    shows: 'Answers from a handbook, searched by embeddings, citing passage ids.',
    level: 'Context and memory',
  },
  {
    task: '04_agent',
    title: 'Agent with human approval',
    shows: 'Several steps toward a goal, a step limit, and a person approving each write.',
    level: 'Agents',
  },
  {
    task: '11_harness',
    title: 'Autonomous harness',
    shows:
      'No person watching: permission rules on every call, a sub-agent, limits, and a stop hook that checks the answer.',
    level: 'Agents',
  },
  {
    task: '08_workflow',
    title: 'Workflow',
    shows: 'Fixed steps in code: two in parallel, then an evaluator that loops until it approves.',
    level: 'Orchestration',
  },
  {
    task: '05_multi_agent',
    title: 'Multi-agent',
    shows: "The framework's own pattern: a researcher with tools hands its facts to a writer.",
    level: 'Orchestration',
  },
  {
    task: '10_tracing',
    title: 'Tracing',
    shows: 'Every model and tool call recorded as a span, with timings and tokens.',
    level: 'Production',
  },
];

const LISTED: Omit<Framework, 'ladder'>[] = [
  {
    id: 'langgraph',
    name: 'LangGraph',
    about:
      'Agents and workflows as explicit graphs of nodes and edges, with checkpoints, interrupts and time travel. The runtime under LangChain’s agents.',
  },
  {
    id: 'langchain',
    name: 'LangChain',
    about: 'The high-level agent API (create_agent) with middleware for approval, limits and tracing.',
  },
  {
    id: 'agent-framework',
    name: 'Microsoft Agent Framework',
    about:
      'Microsoft’s successor to Semantic Kernel and AutoGen: agents, sessions, middleware, and typed graph workflows.',
  },
  {
    id: 'semantic-kernel',
    name: 'Semantic Kernel',
    about: 'Microsoft’s earlier SDK, now in maintenance; Agent Framework replaces it.',
  },
  { id: 'autogen', name: 'AutoGen', about: 'Microsoft Research’s multi-agent framework; Agent Framework replaces it.' },
  {
    id: 'claude',
    name: 'Claude API (anthropic SDK)',
    about:
      'Anthropic’s own SDK: messages, the tool runner, structured output, search results with citations. Orchestration is plain Python.',
  },
  {
    id: 'openai-agents',
    name: 'OpenAI Agents SDK',
    about: 'Agents, handoffs, guardrails, sessions and tracing processors, on any Chat Completions model.',
  },
  { id: 'openai', name: 'OpenAI SDK', about: 'The plain client: you write the tool loop yourself.' },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    about: 'OpenAI’s coding agent, driven from code with codex exec.',
    needs: 'the Codex CLI and an OpenAI or ChatGPT sign-in',
  },
  {
    id: 'google-adk',
    name: 'Google Agent Development Kit',
    about: 'Google’s agent framework, built for Gemini; here on Azure OpenAI through LiteLLM.',
  },
  {
    id: 'gemini',
    name: 'Gemini API (google-genai)',
    about: 'Gemini called directly with Google’s SDK.',
    needs: 'a GEMINI_API_KEY from Google AI Studio',
  },
  {
    id: 'crewai',
    name: 'CrewAI',
    about: 'Crews of role-playing agents for autonomy, and Flows for event-driven steps you control.',
  },
  { id: 'strands', name: 'Strands Agents', about: 'AWS’s model-driven agent SDK; here on Claude.' },
  {
    id: 'bedrock-agents',
    name: 'Amazon Bedrock Agents',
    about: 'Agents hosted by AWS.',
    needs: 'an AWS account with Bedrock model access',
  },
  { id: 'pydantic-ai', name: 'PydanticAI', about: 'Type-checked agents from the Pydantic team; here on Claude.' },
  { id: 'llamaindex', name: 'LlamaIndex', about: 'Agents and workflows from the retrieval framework.' },
  { id: 'agno', name: 'Agno', about: 'A light, fast agent framework with built-in memory and teams.' },
  { id: 'camel', name: 'CAMEL', about: 'A research framework for role-playing and multi-agent societies.' },
];

export const FRAMEWORKS: Framework[] = LISTED.map((f) => ({
  ...f,
  ladder: RUNGS.every((r) => scriptsOf(f.id).includes(r.task)),
}));

export const COMPANIES: Company[] = [
  { id: 'langchain', name: 'LangChain', frameworks: ['langgraph', 'langchain'] },
  { id: 'microsoft', name: 'Microsoft', frameworks: ['agent-framework', 'semantic-kernel', 'autogen'] },
  { id: 'anthropic', name: 'Anthropic', frameworks: ['claude'] },
  { id: 'openai', name: 'OpenAI', frameworks: ['openai-agents', 'openai', 'codex'] },
  { id: 'google', name: 'Google', frameworks: ['google-adk', 'gemini'] },
  { id: 'crewai', name: 'CrewAI', frameworks: ['crewai'] },
  { id: 'aws', name: 'AWS', frameworks: ['strands', 'bedrock-agents'] },
  { id: 'more', name: 'More', frameworks: ['pydantic-ai', 'llamaindex', 'agno', 'camel'] },
];

/** Names in a sentence: "A", "A and B", "A, B and C"; "none of them" when there are none. */
export function inWords(names: string[]): string {
  if (names.length < 2) return names[0] ?? 'none of them';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The frameworks with the full ladder, named in a sentence: "LangGraph, …, Google ADK and CrewAI". */
export const LADDER_NAMES = inWords(FRAMEWORKS.filter((f) => f.ladder).map((f) => f.name));

export const frameworkById = (id: string): Framework | undefined => FRAMEWORKS.find((f) => f.id === id);

/** The comparison the page opens with, and the side "Compare with another framework" fills in: the most asked-for
    pair, Microsoft Agent Framework and LangGraph. */
export const DEFAULT_PAIR = ['agent-framework', 'langgraph'] as const;

/** The framework to compare one with: the other of the default pair, or LangGraph for any other framework. */
export const partnerOf = (id: string): string => (id === DEFAULT_PAIR[1] ? DEFAULT_PAIR[0] : DEFAULT_PAIR[1]);

/** The numbered scripts in a framework's folder, as task names ("02_tools"), in file order. */
export function scriptsOf(folder: string): string[] {
  const known = SCRIPTS.get(folder);
  if (known) return known;
  const found = PATHS.filter((p) => p.startsWith(`${PREFIX}${folder}/`))
    .map((p) => p.slice(PREFIX.length + folder.length + 1))
    .filter((name) => /^\d\d_[a-z_]+\.py$/.test(name))
    .map((name) => name.replace(/\.py$/, ''))
    .sort();
  SCRIPTS.set(folder, found);
  return found;
}

/** A rung for any script: the ladder's own, or one named from its file (such as 06_responses). */
export function rungFor(task: string): Rung {
  const known = RUNGS.find((r) => r.task === task);
  if (known) return known;
  const words = task.replace(/^\d\d_/, '').replace(/_/g, ' ');
  return {
    task,
    title: words[0].toUpperCase() + words.slice(1),
    shows: 'An extra example in this folder.',
    level: 'More',
  };
}

/** A framework's scripts in ladder order, then any extra ones; given two, the scripts either has. */
export function ladderOf(...folders: string[]): Rung[] {
  const have = [...new Set(folders.flatMap(scriptsOf))];
  const known = RUNGS.filter((r) => have.includes(r.task));
  const extra = have.filter((t) => !RUNGS.some((r) => r.task === t)).map(rungFor);
  return [...known, ...extra];
}

/** The text of one file in examples/sdks/, such as ("langgraph", "02_tools.py"). */
export async function loadFile(folder: string, name: string): Promise<string | null> {
  return (await LAZY[`${PREFIX}${folder}/${name}`]?.()) ?? null;
}

/** The command that runs a script from the repo root. */
/** Whether a folder's requirements.txt lists no packages (only comments), so it runs on the lab's own .venv. */
export function stdlibOnly(folder: string): boolean {
  const req = REQUIREMENTS[`${PREFIX}${folder}/requirements.txt`];
  return req !== undefined && !req.split('\n').some((l) => l.trim() && !l.trim().startsWith('#'));
}

export function runCommand(fw: Framework, task: string): string {
  const python = stdlibOnly(fw.id) ? '.venv/bin/python' : `examples/sdks/${fw.id}/.venv/bin/python`;
  return `${python} examples/sdks/${fw.id}/${task}.py${task === '04_agent' ? ' --auto-approve' : ''}`;
}

/** The last result of each SDK's tasks, by folder then task: "PASS 4s", "SKIP 0s", "FAIL 9s"... */
export const RESULTS: Record<string, Record<string, string>> = results.results;
/** The latest day any result was run; each result keeps its own day in RAN, as reruns replace only some. */
export const RESULTS_DATE: string = results.date;
/** The day each result was run, by folder then task. */
export const RAN: Record<string, Record<string, string>> = results.ran;

/** The notes' opening bullets (package, status, model) and the cheatsheet rows (concept, how). */
export function parseNotes(md: string): { facts: string[]; cheatsheet: [string, string][] } {
  const lines = md.split('\n');
  const facts: string[] = [];
  for (const line of lines) {
    if (line.startsWith('## ')) break;
    if (line.startsWith('- ')) facts.push(line.slice(2));
  }
  const start = lines.findIndex((l) => /^## Cheatsheet/i.test(l));
  const cheatsheet: [string, string][] = [];
  if (start >= 0) {
    for (const line of lines.slice(start + 1)) {
      if (line.startsWith('## ')) break;
      const cells = line
        .replace(/^\||\|$/g, '')
        .split(/(?<!\\)\|/)
        .map((c) => c.trim());
      if (line.startsWith('|') && cells.length >= 2 && !/^-+$/.test(cells[0]) && cells[0] !== 'Concept')
        cheatsheet.push([cells[0], cells.slice(1).join(' | ')]);
    }
  }
  return { facts, cheatsheet };
}

export interface Hit {
  framework: Framework;
  rung: Rung;
  /** The first matching line of code, when the match was in the code. */
  line?: string;
}

interface Entry {
  framework: Framework;
  rung: Rung;
  about: string;
  code: string;
  haystack: string;
}

let index: Promise<Entry[]> | null = null;

/** Every script with its text in lower case, built on the first search and kept, so a query only compares strings. */
function searchIndex(): Promise<Entry[]> {
  index ??= import('./code')
    .then(({ FILES }) =>
      FRAMEWORKS.flatMap((framework) =>
        ladderOf(framework.id).map((rung) => {
          const code = FILES[`${PREFIX}${framework.id}/${rung.task}.py`] ?? '';
          const about = `${framework.name} ${framework.id} ${rung.title} ${rung.shows} ${rung.level}`.toLowerCase();
          return { framework, rung, about, code, haystack: `${about}\n${code.toLowerCase()}` };
        }),
      ),
    )
    .catch((error: unknown) => {
      index = null; // a failed load is tried again on the next search
      throw error;
    });
  return index;
}

/** Every script whose framework, title, description or code matches every word of the query. */
export async function search(query: string): Promise<Hit[]> {
  const words = queryWords(query);
  if (!words.length) return [];
  return (await searchIndex())
    .filter((e) => hasAll(e.haystack, words))
    .map(({ framework, rung, about, code }) => ({
      framework,
      rung,
      line: hasAll(about, words)
        ? undefined
        : code
            .split('\n')
            .find((l) => words.some((w) => l.toLowerCase().includes(w)))
            ?.trim(),
    }));
}
