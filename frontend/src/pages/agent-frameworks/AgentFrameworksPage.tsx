import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Link } from 'react-router';
import { REPO } from '@/lib/author';
import { errorText, n0, usd } from '@/lib/format';
import { modelOption } from '@/lib/models';
import { useUrlParams } from '@/lib/useUrlParams';
import { agentFrameworksService, type DesignContext, type DesignDone } from '@/services/agentFrameworksService';
import { statusService } from '@/services/statusService';
import {
  DEFAULT_PAIR,
  FRAMEWORKS,
  RESULTS_DATE,
  frameworkById,
  partnerOf,
  search,
  type Framework,
  type Hit,
} from './catalog';
import { Browse, FrameworkOptions } from './Browse';
import { Compare } from './Compare';
import { CopyButton } from '@/components/CopyButton';
import './agent-frameworks.css';

/* Agent framework examples: pick a framework (grouped by company), and read its examples from one call to a traced
   workflow, every one a script in examples/sdks/ that runs and passes its check. Search finds a pattern across all
   of them; the designer writes code for what you want to build, given that framework's examples. */

function SearchBox({ onPick }: { onPick: (fw: Framework, task: string) => void }) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  useUrlParams(['q'], ({ q }) => setQuery(q));
  useEffect(() => {
    if (query.trim().length < 2) {
      setHits(null);
      return;
    }
    let live = true;
    const timer = setTimeout(
      () =>
        void search(query).then(
          (h) => live && setHits(h),
          () => live && setHits([]),
        ),
      200,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  return (
    <div className="af-search">
      <label className="af-search-label" htmlFor="af-q">
        Search every example (frameworks, patterns and code)
      </label>
      <input
        id="af-q"
        type="search"
        value={query}
        placeholder="interrupt, checkpointer, handoff, parallel, citations…"
        onChange={(e) => setQuery(e.target.value)}
      />
      {hits && (
        <div className="af-hits" role="region" aria-label="Search results">
          <p className="small muted">
            {hits.length ? `${hits.length} example${hits.length === 1 ? '' : 's'}` : 'No example matches every word.'}
          </p>
          <ul>
            {hits.slice(0, 40).map((h) => (
              <li key={`${h.framework.id}-${h.rung.task}`}>
                <button
                  type="button"
                  className="af-hit"
                  onClick={() => {
                    setQuery('');
                    onPick(h.framework, h.rung.task);
                  }}
                >
                  <b>{h.framework.name}</b> · {h.rung.task.slice(0, 2)} {h.rung.title}
                  {h.line && <code className="af-hit-line">{h.line}</code>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Ideas to start the designer with; a click puts one in the box, named for the chosen framework, to edit or send. */
const STARTERS = [
  'a support agent that looks up orders and asks a person before any refund',
  'a research assistant that answers questions from our policy documents, with citations',
  'a workflow that drafts a weekly client update, has a reviewer check it, and revises until it passes',
  'a chatbot that remembers each customer across conversations',
  'a team of agents: a planner, a coder and a tester working on one ticket',
  'an agent that runs unattended overnight, with permission rules, a spending limit and a log of every step',
];

function Designer({ framework, setFramework }: { framework: string; setFramework: (id: string) => void }) {
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [request, setRequest] = useState('');
  const [text, setText] = useState('');
  const [context, setContext] = useState<(DesignContext & { folder: string }) | null>(null);
  const [done, setDone] = useState<DesignDone | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const fw = frameworkById(framework);

  useEffect(() => {
    statusService
      .status()
      .then((s) => {
        setModels(s.models || []);
        setModel(s.default_model || s.models?.[0] || '');
      })
      .catch(() => setModels([]));
    return () => abort.current?.abort();
  }, []);

  async function run() {
    if (busy || request.trim().length < 3) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setText('');
    setContext(null);
    setDone(null);
    setError('');
    try {
      const final = await agentFrameworksService.design(
        { framework, request: request.trim(), model: model || undefined },
        { context: (c) => setContext({ ...c, folder: framework }), text: (chunk) => setText((t) => t + chunk) },
        controller.signal,
      );
      setDone(final);
    } catch (err) {
      if (!controller.signal.aborted) setError(errorText(err));
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  }

  return (
    <section className="af-designer" aria-label="Design my build">
      <h2>Design my build</h2>
      <p>
        Say what you want to build. The model is given {fw ? fw.name : 'the framework'}’s examples above and their notes
        (pinned versions, API names, gotchas), so the code follows patterns known to run. It answers with a design, the
        code, how to run it, and what to check. This needs the lab running on your own machine.
      </p>
      <div className="af-designer-row">
        <label>
          Framework{' '}
          <select value={framework} onChange={(e) => setFramework(e.target.value)} disabled={busy}>
            <FrameworkOptions />
          </select>
        </label>
        {models.length > 0 && (
          <label>
            Model{' '}
            <select value={model} onChange={(e) => setModel(e.target.value)} disabled={busy}>
              {models.map((m) => (
                <option key={m} value={m}>
                  {modelOption(m)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="af-starters" role="group" aria-label="Start from an idea">
        {STARTERS.map((idea) => (
          <button
            key={idea}
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => setRequest(`I want to build ${idea}, using ${fw?.name ?? 'this framework'}.`)}
          >
            {idea[0].toUpperCase() + idea.slice(1)}
          </button>
        ))}
      </div>
      <textarea
        aria-label="What do you want to build?"
        rows={4}
        maxLength={2000}
        value={request}
        placeholder={`I want to build a support agent that looks up orders and asks a person before any refund, using ${fw?.name ?? 'LangGraph'}.`}
        onChange={(e) => setRequest(e.target.value)}
      />
      <div className="af-designer-row">
        <button
          type="button"
          className="btn primary"
          disabled={busy || request.trim().length < 3}
          onClick={() => void run()}
        >
          {busy ? 'Designing…' : 'Design it'}
        </button>
        {busy && (
          <button type="button" className="btn" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        )}
      </div>
      {context && (
        <p className="small muted">
          Sent {context.files.length} files from <code>examples/sdks/{context.folder}/</code>
          {context.skipped.length > 0 && ` (left out for length: ${context.skipped.join(', ')})`}.
        </p>
      )}
      {error && <p className="af-error">{error}</p>}
      {text && (
        <div className="af-answer">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
          <CopyButton text={text} label="Copy the whole answer" />
        </div>
      )}
      {done && (
        <p className="small muted">
          {done.truncated && <b>The answer hit the length limit and stops early; ask for a smaller part. </b>}
          {n0(done.usage.input_tokens ?? 0)} tokens in
          {done.usage.cache_read_input_tokens
            ? ` (${n0(done.usage.cache_read_input_tokens)} from the cache)`
            : ''}, {n0(done.usage.output_tokens ?? 0)} out, {(done.total_ms / 1000).toFixed(1)} s
          {done.cost_usd != null && `, ${usd(done.cost_usd)}`}.
        </p>
      )}
    </section>
  );
}

export default function AgentFrameworksPage() {
  const [framework, setFramework] = useState<string>(DEFAULT_PAIR[1]);
  const [open, setOpen] = useState('');
  const [mode, setMode] = useState<'browse' | 'compare'>('browse');
  const [left, setLeft] = useState<string>(DEFAULT_PAIR[0]);
  const [right, setRight] = useState<string>(DEFAULT_PAIR[1]);
  const [task, setTask] = useState('00_hello');
  const fw = frameworkById(framework) ?? FRAMEWORKS[0];
  useUrlParams(['framework', 'example', 'compare'], ({ framework: f, example, compare }) => {
    const [a, b] = compare.split(',');
    if (frameworkById(a) && frameworkById(b)) {
      setMode('compare');
      setLeft(a);
      setRight(b);
      if (example) setTask(example);
      return;
    }
    if (frameworkById(f)) setFramework(f);
    setOpen(example);
    setMode('browse');
  });

  function pick(id: string, example = '') {
    setMode('browse');
    setFramework(id);
    setOpen(example);
  }

  /** In a comparison, the designer's framework is the left side: changing it changes that side, not the view. */
  function designFrom(id: string) {
    if (id === right) setRight(left);
    setLeft(id);
  }

  function compareFrom(id: string, example: string) {
    setLeft(id);
    setRight(partnerOf(id));
    setTask(example);
    setMode('compare');
  }

  return (
    <main className="page-agent-frameworks">
      <div className="kicker">Building · Agent framework examples</div>
      <h1>Agent framework examples</h1>
      <p className="lede">
        The same tasks built in each agent framework, from one model call to a traced workflow. Every example is a
        script in <code>examples/sdks/</code> that runs against the lab’s sample data and prints PASS or FAIL, so you
        can read how each framework does a thing and know the code works. Pick a framework, or compare two side by side.
      </p>
      <SearchBox onPick={(f, example) => pick(f.id, example)} />
      <div className="af-modes" role="group" aria-label="View">
        <button
          type="button"
          aria-pressed={mode === 'browse'}
          className={`btn${mode === 'browse' ? ' primary' : ''}`}
          onClick={() => setMode('browse')}
        >
          Browse one framework
        </button>
        <button
          type="button"
          aria-pressed={mode === 'compare'}
          className={`btn${mode === 'compare' ? ' primary' : ''}`}
          onClick={() => setMode('compare')}
        >
          Compare two side by side
        </button>
      </div>
      {mode === 'compare' ? (
        <Compare left={left} right={right} task={task} setLeft={setLeft} setRight={setRight} setTask={setTask} />
      ) : (
        <Browse
          fw={fw}
          open={open}
          setFramework={(id) => pick(id)}
          setOpen={setOpen}
          onCompare={(example) => compareFrom(fw.id, example)}
        />
      )}
      <p className="small muted">
        Results are from <code>python examples/sdks/run_all.py</code>, each with the day it ran
        {RESULTS_DATE && ` (most recently ${RESULTS_DATE})`}. The tasks and their checks are in{' '}
        <a href={`${REPO}/blob/main/examples/sdks/TASKS.md`} target="_blank" rel="noreferrer">
          TASKS.md
        </a>
        ; the comparison across frameworks is in{' '}
        <a href={`${REPO}/blob/main/examples/sdks/CHEATSHEET.md`} target="_blank" rel="noreferrer">
          CHEATSHEET.md
        </a>
        . For the kinds of agent and when to use each, see <Link to="/agent-types">agent types</Link>; for where each
        tool sits in the wider stack, the <Link to="/ai-stack">AI tech stack map</Link>.
      </p>
      <Designer
        framework={mode === 'compare' ? left : fw.id}
        setFramework={(id) => (mode === 'compare' ? designFrom(id) : pick(id))}
      />
    </main>
  );
}
