import { useEffect, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChatComposer, type ComposerModel } from '@/components/chat/ChatComposer';
import { CopyButton } from '@/components/CopyButton';
import { errorText } from '@/lib/format';
import { isLocalModel } from '@/lib/models';
import { forget, keep as remember, recall } from '@/lib/storage';
import {
  genieService as svc,
  type GenieChatInfo,
  type GenieEvent,
  type GenieTurn,
  type GenieWorking,
} from '@/services';
import { Activity, seconds } from './Activity';
import { MadeFiles } from './MadeFiles';
import { ResultCard } from './ResultCard';
import { ago, when } from './retrieved';

/* The chat: saved conversations on the left, the current one on the right with the message box under it. Each answer
   shows what Genie did as it does it, its words, a chart and table of the result, the policy passages it used, and
   feedback that feeds the space. */

const MAX_QUESTION = 2000; // as schemas.GenieAsk

const empty = (question: string): GenieTurn => ({
  question,
  answer: '',
  result: null,
  chart: null,
  trusted: null,
  steps: [],
  documents: [],
});

/** The turn as the stream reports it, one event at a time. */
export function apply(turn: GenieTurn, e: GenieEvent): GenieTurn {
  switch (e.type) {
    case 'text':
      return { ...turn, answer: `${turn.answer}\n\n${e.text}`.trim() };
    case 'step': {
      const { type: _, ...step } = e;
      return { ...turn, steps: [...turn.steps, step] };
    }
    case 'result':
      return {
        ...turn,
        result: { sql: e.sql, columns: e.columns, rows: e.rows, row_count: e.row_count, truncated: e.truncated },
        trusted: e.trusted,
        chart: null,
      };
    case 'chart':
      return { ...turn, chart: e.chart };
    case 'documents':
      return { ...turn, documents: [...(turn.documents ?? []), ...e.passages] };
    case 'files': {
      const names = e.files.map((f) => f.name); // made again under the same name: the newer one
      return { ...turn, files: [...(turn.files ?? []).filter((f) => !names.includes(f.name)), ...e.files] };
    }
    case 'notice':
      return { ...turn, notice: e.text };
    case 'turn':
      return e.turn;
    case 'done':
      return { ...turn, ms: e.ms, cost_usd: e.cost_usd, at: e.at };
    default:
      return turn;
  }
}

/** Saved chats under Today, Yesterday and Earlier, in the order given. */
export function byDay(chats: GenieChatInfo[], now = new Date()): [string, GenieChatInfo[]][] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
  const groups: [string, GenieChatInfo[]][] = [
    ['Today', chats.filter((c) => c.updated >= today)],
    ['Yesterday', chats.filter((c) => c.updated < today && c.updated >= today - 86400)],
    ['Earlier', chats.filter((c) => c.updated < today - 86400)],
  ];
  return groups.filter(([, list]) => list.length);
}

// The model's words as Markdown. react-markdown builds elements and drops raw HTML; pictures are left out, so a reply
// cannot make the browser fetch an outside address.
const COMPONENTS: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

const Spark = () => (
  <span className="gn-avatar" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="16" height="16">
      <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z" />
      <path d="M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
    </svg>
  </span>
);

const Thumb = ({ down = false }: { down?: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    width="15"
    height="15"
    aria-hidden="true"
    style={down ? { transform: 'rotate(180deg)' } : undefined}
  >
    <path d="M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.5 2.6V9h5.2c1.2 0 2 1.1 1.7 2.2l-1.7 6.9c-.2 1.1-1.1 1.9-2.2 1.9H7" />
  </svg>
);

/** When the answer's data was read, and for one served from the database, what that saved and a way to ask afresh. */
function Retrieved({ turn, onAgain }: { turn: GenieTurn; onAgain?: () => void }) {
  if (!turn.at) return null;
  if (!turn.cached) return <span className="muted">Data retrieved {when(turn.at)}</span>;
  return (
    <div className="gn-saved small">
      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
        <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" />
        <path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" />
      </svg>
      <span>
        <b>Saved answer, served from the database.</b> Data retrieved{' '}
        {[when(turn.at), ago(turn.at)].filter(Boolean).join(', ')}. It saved {seconds(turn.cached.ms)}
        {turn.cached.cost_usd > 0 && ` and $${turn.cached.cost_usd.toFixed(4)}`}.
      </span>
      {onAgain && (
        <button className="gn-act" onClick={onAgain}>
          Ask again
        </button>
      )}
    </div>
  );
}

function TurnView({
  turn,
  index,
  chatId,
  working,
  onAgain,
  editable,
}: {
  turn: GenieTurn;
  index: number;
  chatId: string | null;
  working?: GenieWorking | null; // given while this turn is being answered
  onAgain?: () => void; // asks the question afresh, past the saved answer
  editable: boolean; // whether an answer may be turned into part of the space
}) {
  const running = working !== undefined;
  const [rating, setRating] = useState(turn.feedback ?? null);
  const [note, setNote] = useState('');
  const [said, setSaid] = useState('');
  const act = async (what: string, call: () => Promise<unknown>) => {
    try {
      await call();
      setSaid(what);
      return true;
    } catch (err) {
      setSaid(errorText(err));
      return false;
    }
  };
  const rate = (r: 'up' | 'down') => {
    setRating(r);
    void act(r === 'up' ? 'Thanks: marked as a good answer.' : 'Marked as wrong.', () =>
      svc.feedback({ chat_id: chatId!, turn: index, rating: r }),
    );
  };
  const sql = turn.result?.sql;
  const question = turn.question.slice(0, 500);
  return (
    <article className="gn-turn">
      <div className="gn-q">{turn.question}</div>
      <div className="gn-a">
        <Spark />
        <div className="gn-body">
          <Activity steps={turn.steps} working={working} running={running} ms={turn.ms} cost={turn.cost_usd} />
          {turn.cached && <Retrieved turn={turn} onAgain={onAgain} />}
          {turn.answer && (
            <div className="gn-text">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS} disallowedElements={['img']}>
                {turn.answer}
              </ReactMarkdown>
            </div>
          )}
          {turn.notice && <p className="small gn-notice">{turn.notice}</p>}
          {!!turn.files?.length && <MadeFiles files={turn.files} />}
          {turn.result && (
            <ResultCard
              result={turn.result}
              chart={turn.chart}
              trusted={turn.trusted}
              name={`genie-${index + 1}`}
              onAdd={
                chatId && !running
                  ? (viz) =>
                      act('Added to the dashboard. Refresh it there whenever you want newer figures.', () =>
                        svc.addWidget(
                          { title: turn.chart?.title || turn.question.slice(0, 120), sql: turn.result!.sql, viz },
                          { chat_id: chatId, turn: index },
                        ),
                      )
                  : undefined
              }
            />
          )}
          {!!turn.documents?.length && (
            <details className="gn-docs">
              <summary className="small">
                From the policies: {[...new Set(turn.documents.map((d) => d.source))].join(', ')}
              </summary>
              {turn.documents.map((d, i) => (
                <blockquote key={i} className="small">
                  <b>{d.source}</b>: {d.content}
                </blockquote>
              ))}
            </details>
          )}
          {chatId && !running && (
            <div className="gn-actions small">
              {turn.answer && <CopyButton className="gn-act" text={turn.answer} label="Copy" />}
              <button
                className={`gn-act icon${rating === 'up' ? ' on' : ''}`}
                aria-pressed={rating === 'up'}
                aria-label="Good answer"
                title="Good answer"
                onClick={() => rate('up')}
              >
                <Thumb />
              </button>
              <button
                className={`gn-act icon${rating === 'down' ? ' on' : ''}`}
                aria-pressed={rating === 'down'}
                aria-label="Wrong answer"
                title="Wrong answer"
                onClick={() => rate('down')}
              >
                <Thumb down />
              </button>
              {editable && rating === 'up' && sql && (
                <>
                  <button
                    className="gn-act"
                    onClick={() =>
                      void act('Saved as a trusted query.', () =>
                        svc.addTrusted({ name: turn.question.slice(0, 120), question, sql }),
                      )
                    }
                  >
                    Save as trusted query
                  </button>
                  <button
                    className="gn-act"
                    onClick={() => void act('Added as a benchmark.', () => svc.addBenchmark({ question, sql }))}
                  >
                    Add as benchmark
                  </button>
                </>
              )}
              {!turn.cached && <Retrieved turn={turn} />}
              <span className="muted" role="status">
                {said}
              </span>
            </div>
          )}
          {editable && rating === 'down' && (
            <form
              className="gn-correct"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim())
                  void act('Added as an instruction to the space.', () => svc.addInstruction(note.trim()));
              }}
            >
              <label className="small" htmlFor={`fix-${index}`}>
                What should Genie have done? Say it as a rule for the space, such as “Sales exclude orders that are only
                placed.”
              </label>
              <textarea
                id={`fix-${index}`}
                rows={2}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <button className="btn small" disabled={!note.trim()}>
                Add as instruction
              </button>
            </form>
          )}
        </div>
      </div>
    </article>
  );
}

export function ChatTab({
  samples,
  chats,
  onChats,
  models,
  model,
  onModel,
  shown = true,
  editable,
}: {
  samples: string[];
  chats: GenieChatInfo[];
  onChats: () => void;
  models: ComposerModel[];
  model: string;
  onModel: (model: string) => void;
  shown?: boolean; // false while another tab is open
  editable: boolean; // whether this person may change the space
}) {
  const [spot] = useState(() => `genie-chat-${svc.current}-${svc.person}`); // where this visit's open chat is noted
  const [chatId, setChatId] = useState<string | null>(null);
  const [turns, setTurns] = useState<GenieTurn[]>([]);
  const [pending, setPending] = useState<GenieTurn | null>(null);
  const [working, setWorking] = useState<GenieWorking | null>(null);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const opening = useRef(0); // the newest choice of chat: a slower, older one changes nothing
  const abort = useRef<AbortController | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true); // keep the newest line in view, unless the person has scrolled up to read
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [turns, pending, working, error, shown]);

  /** Makes a chat the open one, or none, and notes it, so it is open again after a visit to another page. */
  function choose(id: string | null) {
    setChatId(id);
    if (id) remember(spot, id, 'visit');
    else forget(spot, 'visit');
  }

  /** Opens a saved chat. One opened again by the page itself, not a click, may be gone,
   *  or not saved yet when the page was left as it was answered: that is not worth a message. */
  async function open(id: string, again = false) {
    if (busy.current) return;
    const turn = ++opening.current;
    setError('');
    try {
      const c = await svc.chat(id);
      if (turn !== opening.current) return; // another chat, a new one or a question came while it loaded
      follow.current = true;
      choose(c.id);
      setTurns(c.turns);
    } catch (err) {
      if (turn === opening.current && !again) setError(errorText(err));
    }
  }
  useEffect(() => {
    const last = recall(spot, 'visit');
    if (last) void open(last, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on coming to the page
  }, [spot]);

  async function remove(id: string) {
    try {
      await svc.deleteChat(id);
      if (id === chatId) newChat();
      onChats();
    } catch (err) {
      setError(errorText(err));
    }
  }

  function newChat() {
    if (busy.current) return;
    opening.current++;
    choose(null);
    setTurns([]);
    setError('');
  }

  /** Asks and streams the answer. Resolves at once with whether the question was taken, so the message box clears. */
  function ask(text: string, fresh = false): boolean {
    const q = text.trim();
    if (!q || busy.current) return false;
    busy.current = true;
    opening.current++;
    follow.current = true;
    setError('');
    void answer(q, fresh);
    return true;
  }

  async function answer(q: string, fresh: boolean) {
    const stop = new AbortController();
    abort.current = stop;
    let turn = empty(q);
    let id = chatId;
    const giveBack = () => setQuestion((typed) => typed || q); // not over something typed since
    const keep = (t: GenieTurn) => setTurns((all) => [...all, t]);
    setPending(turn);
    try {
      await svc.ask(
        { question: q, model: model || undefined, ...(chatId ? { chat_id: chatId } : {}), ...(fresh && { fresh }) },
        (e) => {
          if (e.type === 'chat') {
            id = e.chat_id;
            choose(e.chat_id);
          } else if (e.type === 'working') {
            setWorking(e);
          } else if (e.type === 'error') {
            setError(e.message);
            giveBack();
          } else {
            turn = apply(turn, e);
            if (e.type === 'done') keep(turn);
            else setPending(turn);
          }
        },
        stop.signal,
      );
    } catch (err) {
      if (stop.signal.aborted) {
        keep({
          ...turn,
          notice: 'Stopped. Genie finishes the step it is on, so the next question may have to wait a moment.',
        });
      } else {
        setError(errorText(err));
        giveBack();
      }
    } finally {
      busy.current = false;
      setPending(null);
      setWorking(null);
      if (id) onChats();
    }
  }

  const start = turns.length === 0 && !pending;
  return (
    <div className="gn-chat">
      <aside className="gn-side">
        <button className="gn-new" onClick={newChat} disabled={!!pending}>
          <span aria-hidden="true">+</span> New chat
        </button>
        {byDay(chats).map(([day, list]) => (
          <div key={day}>
            <h4>{day}</h4>
            <ul>
              {list.map((c) => (
                <li key={c.id} className={c.id === chatId ? 'on' : ''}>
                  <button className="gn-open" onClick={() => void open(c.id)} title={c.title}>
                    {c.title || 'Untitled'}
                  </button>
                  <button className="gn-x" aria-label={`Delete ${c.title}`} onClick={() => void remove(c.id)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </aside>
      <section className="gn-main">
        <div
          className="gn-scroll"
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {start && (
            <div className="gn-start">
              <Spark />
              <h3>What would you like to know?</h3>
              <p className="small muted">Ask in your own words, or start with one of these.</p>
              <div className="gn-samples">
                {samples.map((s) => (
                  <button key={s} onClick={() => ask(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map((t, i) => (
            <TurnView
              key={`${chatId}-${i}`}
              turn={t}
              index={i}
              chatId={chatId}
              editable={editable}
              // only for the last answer: further up, "show that as a pie" meant something else
              onAgain={pending || i < turns.length - 1 ? undefined : () => ask(t.question, true)}
            />
          ))}
          {pending && (
            <TurnView turn={pending} index={turns.length} chatId={null} editable={editable} working={working} />
          )}
          {error && (
            <p className="small err gn-error" role="alert">
              {error}
            </p>
          )}
          <span className="gn-said" role="status">
            {working ? working.label : ''}
          </span>
        </div>
        <div className="gn-dock">
          <ChatComposer
            text={question}
            onText={setQuestion}
            onSend={(text) => ask(text)}
            onStop={() => abort.current?.abort()}
            running={!!pending}
            blocked={
              question.trim().length > MAX_QUESTION
                ? `A question can be up to ${MAX_QUESTION.toLocaleString('en-GB')} characters.`
                : null
            }
            notice={
              start && isLocalModel(model)
                ? 'The local model is free, but it can get joins wrong. Pick a Claude model for answers you need to rely on.'
                : null
            }
            models={models}
            model={model}
            effort=""
            onModel={(m) => onModel(m)}
            placeholder={turns.length ? 'Ask a follow-up…' : 'Ask about your data…'}
            idBase="genie"
          />
          <p className="gn-hint">
            Genie can be wrong: open Activity to check its SQL. Shift + Enter starts a new line.
          </p>
        </div>
      </section>
    </div>
  );
}
