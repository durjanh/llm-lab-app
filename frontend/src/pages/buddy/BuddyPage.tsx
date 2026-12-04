import { useEffect, useRef, useState } from 'react';
import { buddyService, type BuddyEvent, type BuddyInfo } from '@/services/buddyService';
import { keep, recall } from '@/lib/storage';
import { tutorService } from '@/services';
import { tutorPeopleService } from '@/services/tutorPeopleService';
import { builtInPeople, madePeople, setPeople, tutorFor } from '../tutor/people';
import { YouTile } from './YouTile';
import { PICTURE, choicesFor, useBackdrops } from './backdrops';
import { useCall } from './useCall';
import './buddy.css';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One thing that happened while Buddy worked: a hand-over, a search or code run, or a specialist's answer. */
export interface WorkItem {
  kind: 'handoff' | 'web_search' | 'code' | 'tool_error' | 'handback';
  who: string;
  text: string;
}

export interface Line {
  role: 'you' | 'buddy';
  text: string;
  work: WorkItem[];
  pending?: boolean;
}

/** The work log entry for one streamed event, or null for events that are not work. */
export function workItem(e: BuddyEvent): WorkItem | null {
  if (e.type === 'handoff') return { kind: 'handoff', who: e.role, text: e.task };
  if (e.type === 'step') return { kind: e.kind, who: e.who, text: e.detail };
  if (e.type === 'handback') return { kind: 'handback', who: e.role, text: e.answer };
  return null;
}

const WORK_LABEL: Record<WorkItem['kind'], string> = {
  handoff: 'Asked',
  web_search: 'Searched the web',
  code: 'Ran code',
  tool_error: 'Refused',
  handback: 'Answered',
};

const SAMPLES = [
  'What changed in UK employment law this year that a small business should know about?',
  'If I save £350 a month at 4% interest, how much will I have after five years?',
  'Find the three biggest AI announcements from Microsoft this month and summarise them.',
];

const STATE_LABEL = {
  off: 'Not in a call',
  listening: 'Listening…',
  thinking: 'Working on it…',
  speaking: 'Speaking',
  waiting: 'Your turn',
};

const FACE_KEY = 'buddy.face';
const savedFace = () => recall(FACE_KEY) || 'en-GB-RyanNeural';

/** A work buddy you talk to: a team of Microsoft Foundry agents behind one voice. */
export default function BuddyPage() {
  const [info, setInfo] = useState<BuddyInfo | null>(null);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [settingUp, setSettingUp] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusyState] = useState(false);
  const [spent, setSpent] = useState(0);
  const [speechReady, setSpeechReady] = useState(false);
  const [faceId, setFaceId] = useState(savedFace);
  const [, setPeopleLoaded] = useState(0); // re-renders once your own people are known
  const [handsFree, setHandsFree] = useState(true);
  const [camera, setCamera] = useState(false);
  const [soundNote, setSoundNote] = useState('');
  const abort = useRef<AbortController | null>(null);
  // The hands-free loop keeps the functions of the render it started in, so the chat and busy state it reads must be
  // refs, kept in step with the state the page shows.
  const chatRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const setChatId = (id: string | null) => {
    chatRef.current = id; // the page shows nothing of it, so a ref is enough
  };
  const setBusy = (on: boolean) => {
    busyRef.current = on;
    setBusyState(on);
  };
  const stage = useRef<HTMLDivElement>(null);
  const person = tutorFor(faceId);
  const call = useCall(stage, person.avatar);
  const backdrop = useBackdrops();
  const activeCall = useRef<object | null>(null); // the call in progress, if any: each join makes a new one
  const looping = useRef<object | null>(null); // the call whose hands-free loop is running
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;
  const voice = useRef(person.voice);
  voice.current = person.voice;

  useEffect(() => {
    buddyService.info().then(setInfo, (err) => setProblem(errorText(err)));
    tutorService.config().then(
      (c) => setSpeechReady(!!c.speech),
      () => setSpeechReady(false),
    );
    tutorPeopleService.list().then(
      (l) => {
        setPeople(l.people);
        setPeopleLoaded((n) => n + 1);
      },
      () => undefined, // only the built-in faces, then
    );
    return () => {
      abort.current?.abort(); // leaving the page stops a turn in flight
      activeCall.current = null;
      // and ends the chat, so its Foundry conversation is not left open until newer chats push it out
      if (chatRef.current) buddyService.end(chatRef.current).catch(() => undefined);
    };
  }, []);

  function chooseFace(id: string) {
    setFaceId(id);
    keep(FACE_KEY, id); // in private mode, for this visit only
  }

  async function setup() {
    setSettingUp(true);
    setProblem('');
    try {
      setInfo(await buddyService.setup());
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setSettingUp(false);
    }
  }

  // Changes Buddy's reply in progress. Nothing to change once New conversation has cleared it.
  const update = (change: (last: Line) => Line) =>
    setLines((ls) => {
      const last = ls[ls.length - 1];
      return last?.role === 'buddy' ? [...ls.slice(0, -1), change(last)] : ls;
    });
  // The reply when a turn ends without one: never a blank bubble.
  const settle = (last: Line): Line =>
    last.pending ? { ...last, pending: false, text: last.text || 'Buddy did not answer. Try again.' } : last;
  const conversation = useRef(0); // which conversation a send belongs to: New conversation starts another

  /** Sends what you said and streams Buddy's work; returns its reply, or null when there was none. */
  async function send(message: string): Promise<string | null> {
    const said = message.trim();
    if (!said || busyRef.current) return null;
    setBusy(true);
    setProblem('');
    setNotice('');
    setText('');
    setLines((ls) => [
      ...ls,
      { role: 'you', text: said, work: [] },
      { role: 'buddy', text: '', work: [], pending: true },
    ]);
    const controller = new AbortController();
    abort.current = controller;
    const mine = conversation.current;
    let reply: string | null = null;
    try {
      const id = chatRef.current ?? (await buddyService.start()).chat_id;
      if (mine !== conversation.current) {
        await buddyService.end(id).catch(() => undefined); // New conversation was pressed while this one started
        return null;
      }
      setChatId(id);
      await buddyService.turn(
        id,
        said,
        (e) => {
          if (controller.signal.aborted) return; // a turn left behind by New conversation
          const item = workItem(e);
          if (item) update((last) => ({ ...last, work: [...last.work, item] }));
          if (e.type === 'reply') {
            reply = e.text;
            update((last) => ({ ...last, text: e.text, pending: false }));
            setSpent(e.total_usd);
          }
          if (e.type === 'error') setProblem(e.message);
          if (e.type === 'notice') setNotice(e.message);
        },
        controller.signal,
      );
      if (!controller.signal.aborted) update(settle);
    } catch (err) {
      if (!controller.signal.aborted) {
        setProblem(errorText(err));
        update(settle);
      }
    } finally {
      if (mine === conversation.current) setBusy(false); // an abandoned send must not unlock a newer one
    }
    return reply;
  }

  /** One exchange on the call: Buddy works on what was said, then says the reply. */
  async function exchange(said: string): Promise<boolean> {
    call.setState('thinking');
    const reply = await send(said);
    if (!reply || !activeCall.current) {
      call.setState(activeCall.current ? 'waiting' : 'off');
      return false;
    }
    await call.say(reply, voice.current);
    return activeCall.current !== null;
  }

  /** Listens and answers, again and again while hands-free is on, until nothing is heard or the call ends. */
  async function converse() {
    const mine = activeCall.current;
    if (!mine || looping.current === mine) return;
    looping.current = mine;
    // A loop still waiting from a call that was hung up must not carry on into the next call.
    const current = () => activeCall.current === mine;
    try {
      do {
        const said = await call.listen();
        if (!said || !current() || !(await exchange(said))) break;
      } while (handsFreeRef.current && current());
    } finally {
      if (looping.current === mine) looping.current = null;
    }
  }

  async function join() {
    activeCall.current = {};
    try {
      await call.join();
    } catch (err) {
      activeCall.current = null; // not in a call: what you type is not spoken to a call that never started
      setProblem(`The call could not start: ${errorText(err)}`);
      return;
    }
    if (lines.length === 0) await call.say("Hi, I'm Buddy. What can I help you with?", voice.current);
    if (handsFreeRef.current && activeCall.current) void converse();
  }

  function micPressed() {
    if (call.state === 'listening') return call.stopListening(); // done talking: send what was heard
    if (call.state === 'speaking') {
      call.interrupt(); // talk over Buddy: it stops, and listens if the hands-free loop is running
      if (looping.current && looping.current === activeCall.current) return;
    }
    void converse();
  }

  function hangUp() {
    activeCall.current = null;
    abort.current?.abort();
    update(settle); // a reply cut off by hanging up is not left saying Buddy is working
    call.hangUp();
  }

  async function typed(message: string) {
    if (activeCall.current) await exchange(message);
    else await send(message);
  }

  async function newConversation() {
    conversation.current += 1;
    abort.current?.abort();
    call.interrupt();
    setBusy(false);
    setNotice('');
    if (chatRef.current) await buddyService.end(chatRef.current).catch(() => undefined);
    setChatId(null);
    setLines([]);
    setSpent(0);
    setProblem('');
  }

  const ready = !!info?.ready;
  const live = call.state !== 'off';
  const faces = [...builtInPeople(), ...madePeople()];

  return (
    <main className="page-buddy">
      <div className="kicker">Building · Lab 118</div>
      <h1>Buddy: a work buddy you talk to</h1>
      <p className="lede">
        Buddy is a team of Microsoft Foundry agents behind one voice. You talk to Buddy; Buddy hands research to a
        researcher that searches the web, and numbers to an analyst that runs code, then tells you the answer in its own
        words. Every hand-over is shown as it happens.
      </p>

      {problem && <p className="bd-problem">{problem}</p>}
      {call.problem && <p className="bd-problem">{call.problem}</p>}
      {notice && <p className="bd-notice small">{notice}</p>}

      {info && (
        <section className="card bd-team" aria-label="The team">
          <h2>The team</h2>
          {!info.configured ? (
            <p className="small">
              Set <code>FOUNDRY_PROJECT_ENDPOINT</code> and <code>FOUNDRY_MODEL</code> in <code>.env</code>, run{' '}
              <code>az login</code>, and restart the backend.
            </p>
          ) : (
            <>
              <ul className="bd-agents">
                {info.agents.map((a) => (
                  <li key={a.name}>
                    <b>{a.name}</b> <span className="small muted">{a.description}</span>{' '}
                    <span className={`bd-version${a.version ? '' : ' missing'}`}>
                      {a.version ? `version ${a.version}` : 'not saved yet'}
                    </span>
                  </li>
                ))}
              </ul>
              {info.problem && <p className="bd-problem small">{info.problem}</p>}
              <p className="small muted">
                Model: <code>{info.model}</code>. Setting up saves each agent in your Foundry project, where you can
                also open it in the portal; it costs nothing until they are used.
              </p>
              <button className={`btn${ready ? '' : ' primary'}`} onClick={() => void setup()} disabled={settingUp}>
                {settingUp ? 'Saving…' : ready ? 'Update the agents' : 'Set up in Foundry'}
              </button>
            </>
          )}
        </section>
      )}

      <section className={`card bd-call${ready ? '' : ' hidden'}`} aria-label="Call with Buddy" aria-hidden={!ready}>
        <div className="bd-tiles">
          <div
            className={`bd-tile buddy${call.state === 'speaking' ? ' speaking' : ''}`}
            style={{ background: backdrop.buddy.css }}
          >
            <div className="bd-stage" ref={stage} />
            {call.loading !== null && (
              <span className="bd-tile-note">Loading Buddy… {Math.round(call.loading * 100)}%</span>
            )}
            <span className={`bd-state s-${call.state}`}>{STATE_LABEL[call.state]}</span>
            <span className="bd-tile-name">Buddy</span>
          </div>
          <YouTile camera={camera} listening={call.state === 'listening'} backdrop={backdrop.you} />
        </div>
        <p className={`bd-caption${call.heard ? ' heard' : ''}`} aria-live="polite">
          {call.heard || call.caption || ' '}
        </p>
        <div className="bd-controls">
          {!live ? (
            <button
              className="btn primary"
              onClick={() => void join()}
              disabled={!speechReady || !call.ready}
              title={speechReady ? undefined : 'Azure Speech is not set up, so Buddy can only type'}
            >
              Join the call
            </button>
          ) : (
            <>
              <button
                className={`btn bd-mic${call.state === 'listening' ? ' on' : ''}`}
                onClick={micPressed}
                disabled={call.state === 'thinking'}
              >
                {call.state === 'listening' ? 'Done talking' : call.state === 'speaking' ? 'Interrupt' : 'Talk'}
              </button>
              <button className="btn bd-hangup" onClick={hangUp}>
                Hang up
              </button>
            </>
          )}
          <button className="btn" onClick={() => void call.soundCheck().then(setSoundNote)} disabled={!call.ready}>
            Sound check
          </button>
          {call.speakers.length > 0 && (
            <label className="small">
              Sound to{' '}
              <select
                value={call.speakers.some((s) => s.id === call.speaker) ? call.speaker : ''} // one unplugged: default
                onChange={(e) => call.chooseSpeaker(e.target.value)}
              >
                <option value="">The computer's default</option>
                {call.speakers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="btn" onClick={() => setCamera((c) => !c)} aria-pressed={camera}>
            {camera ? 'Camera off' : 'Camera on'}
          </button>
          <label className="small">
            <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} /> Hands-free:
            listen again after each reply
          </label>
          <label className="small">
            Face and voice{' '}
            <select
              value={person.id}
              onChange={(e) => chooseFace(e.target.value)}
              disabled={live && call.state !== 'waiting'}
            >
              {faces.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="bd-controls">
          {(['you', 'buddy'] as const).map((tile) => (
            <label key={tile} className="small">
              {tile === 'you' ? 'Your background' : "Buddy's background"}{' '}
              <select value={backdrop[tile].choice} onChange={(e) => backdrop.choose(tile, e.target.value)}>
                {choicesFor(tile).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
                {backdrop.hasPicture && <option value={PICTURE}>Your picture</option>}
              </select>
            </label>
          ))}
          <label className="btn small">
            Use a picture behind you…
            <input
              type="file"
              accept="image/*"
              hidden
              aria-label="A picture to put behind you"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ''; // the same file chosen again still counts
                if (file) void backdrop.loadPicture(file, 'you');
              }}
            />
          </label>
          <span className="small muted">Your camera and picture stay in this browser.</span>
        </div>
        {backdrop.note && <p className="small bd-notice">{backdrop.note}</p>}
        {soundNote && <p className="small bd-notice">{soundNote}</p>}
        {!speechReady && (
          <p className="small muted">Azure Speech is not set up, so the call has no voice. You can still type below.</p>
        )}
      </section>

      {ready && (
        <section className="card bd-chat" aria-label="Conversation">
          <ol className="bd-lines" aria-live="polite">
            {lines.map((l, i) => (
              <li key={i} className={`bd-line ${l.role}`}>
                {l.work.length > 0 && (
                  <ul className="bd-work" aria-label="What Buddy did">
                    {l.work.map((w, j) => (
                      <li key={j} className={`bd-work-item ${w.kind}`}>
                        <span className="bd-work-who">{w.who}</span> {WORK_LABEL[w.kind]}
                        {w.text && <span className="bd-work-text">: {w.text}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {l.pending ? <span className="muted">Buddy is working…</span> : l.text}
              </li>
            ))}
          </ol>
          {lines.length === 0 && (
            <div className="bd-samples">
              {SAMPLES.map((s) => (
                <button key={s} className="btn small" onClick={() => void typed(s)} disabled={busy}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <form
            className="bd-send"
            onSubmit={(e) => {
              e.preventDefault();
              void typed(text);
            }}
          >
            <textarea
              aria-label="Say something to Buddy"
              value={text}
              rows={2}
              maxLength={4000}
              placeholder="Type to Buddy, or join the call and talk"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void typed(text);
                }
              }}
            />
            <button type="submit" className="btn primary" disabled={busy || !text.trim()}>
              Send
            </button>
            <button type="button" className="btn" onClick={() => void newConversation()} disabled={lines.length === 0}>
              New conversation
            </button>
          </form>
          {spent > 0 && <p className="small muted">This conversation: ${spent.toFixed(4)} in model calls.</p>}
        </section>
      )}

      <h2>How it works</h2>
      <p>
        Each agent is a Foundry prompt agent with its own instructions and tools. Buddy has two function tools,{' '}
        <code>ask_researcher</code> and <code>ask_analyst</code>. When it calls one, the lab gives the task to that
        specialist in a fresh conversation of its own, and returns the specialist&rsquo;s answer to Buddy as the
        tool&rsquo;s result. The researcher uses Foundry&rsquo;s web search tool; the analyst uses its Code Interpreter.
        Specialists see only the task, not your conversation, and cannot hand work on again.
      </p>
      <p>
        On the call, Azure Speech turns what you say into text and Buddy&rsquo;s reply into speech, sentence by
        sentence, with the mouth shapes the face moves to. Press Interrupt to talk over Buddy: it stops at once. Your
        camera, if you turn it on, stays in your browser.
      </p>
      <p className="small muted">
        Model calls are charged to the lab&rsquo;s budget at the Foundry model&rsquo;s price. Web searches, Code
        Interpreter sessions and speech are billed by Azure separately and are not counted here.
      </p>
    </main>
  );
}
