import { useEffect, useState } from 'react';
import { errorText } from '@/lib/format';
import { helpdeskService, type Desk } from '@/services/helpdeskService';
import { voiceAgentService, type VoiceInfo } from '@/services/voiceAgentService';
import { useVoiceAgent } from '../voice-agent/useVoiceAgent';
import './it-helpdesk.css';

/* Lab 127: an AI voice agent on an IT helpdesk. The voice agent's engine (turn-taking, barge-in, speculation, the
   voice) with the helpdesk role: tools to verify the caller, look up and fix their account, check for incidents,
   search the knowledge base, raise or link tickets and transfer to an engineer. Beside it, the call centre. */

const PHASE: Record<string, string> = {
  off: 'No call',
  starting: 'Connecting…',
  listening: 'Listening',
  hearing: 'Hearing you',
  thinking: 'Thinking',
  speaking: 'Speaking',
};

const TOOL_NAMES: Record<string, string> = {
  verify_caller: 'Verified the caller',
  lookup_account: 'Looked up the account',
  reset_password: 'Sent a password reset link',
  unlock_account: 'Unlocked the account',
  check_service: 'Checked the service',
  search_knowledge: 'Searched the knowledge base',
  create_ticket: 'Raised a ticket',
  transfer_to_engineer: 'Transferred to an engineer',
};

const seconds = (s: number | null) => (s == null ? '–' : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);

export default function ItHelpdeskPage() {
  const [info, setInfo] = useState<VoiceInfo | null>(null);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [error, setError] = useState('');
  const [deskError, setDeskError] = useState('');
  const [text, setText] = useState('');
  const v = useVoiceAgent(info);

  useEffect(() => {
    voiceAgentService
      .info()
      .then(setInfo)
      .catch((e) => setError(errorText(e)));
  }, []);

  // Every call this page makes is a helpdesk call, on Claude: a call depends on tool calls being reliable.
  useEffect(() => {
    if (!v.settings || !info) return;
    const claude = v.settings.model.startsWith('claude-') ? v.settings.model : info.claude_model;
    if (v.settings.role !== 'it-helpdesk' || v.settings.model !== claude)
      void v.changeSettings({ role: 'it-helpdesk', model: claude });
  }, [v.settings, v.changeSettings, info]);

  useEffect(() => {
    let live = true;
    const load = () =>
      helpdeskService
        .desk()
        .then((d) => {
          if (!live) return;
          setDesk(d);
          setDeskError(''); // it answers again
        })
        .catch((e) => live && setDeskError(errorText(e)));
    void load();
    const timer = setInterval(() => !document.hidden && void load(), 3000); // no polling from a tab out of sight
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  const onCall = v.phase !== 'off';
  const ready = v.settings?.role === 'it-helpdesk';
  const azure = info?.tts.azure.available;
  const m = desk?.metrics;

  return (
    <main className="page-it-helpdesk">
      <div className="kicker">Building · Voice agents</div>
      <h1>An AI voice agent on the IT helpdesk</h1>
      <p className="lede">
        Ring the helpdesk of Northwind, an invented company. Sam, the voice agent, holds the conversation and does the
        work in the same call: it checks who you are, unlocks your account or sends a reset link, tells you when a major
        incident is already live instead of raising a duplicate, searches the knowledge base, raises tickets with a
        priority, and hands you to an engineer with a summary when it should. The rules a real desk keeps are enforced
        in code, not left to the model.
      </p>
      {(v.error || error || deskError) && <p className="hd-bad small">{v.error || error || deskError}</p>}
      {info && !azure && (
        <p className="small muted">
          Listening needs Azure Speech ({info.tts.azure.reason}). You can still type to the agent below.
        </p>
      )}

      <div className="hd-grid">
        <section className="card hd-call" aria-label="The call">
          <h2>The call</h2>
          <div className="hd-row">
            {onCall ? (
              <button className="btn" onClick={() => void v.stop()}>
                End call
              </button>
            ) : (
              <button className="btn primary" onClick={() => void v.start()} disabled={!ready || !azure}>
                Call the helpdesk
              </button>
            )}
            <span className={`hd-phase ${v.phase}`} aria-live="polite">
              {PHASE[v.phase]}
            </span>
          </div>
          <form
            className="hd-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              void v.typed(text.trim());
              setText('');
            }}
          >
            <input
              className="hd-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Or type what you would say"
              aria-label="Say to the helpdesk"
              disabled={!ready}
            />
            <button className="btn" type="submit" disabled={!ready || !text.trim()}>
              Send
            </button>
          </form>
          {v.partial && <p className="small muted">Hearing: {v.partial}</p>}
          <ol className="hd-lines">
            {v.lines.map((l, i) => (
              <li key={i} className={l.who}>
                <b>{l.who === 'you' ? 'You' : 'Sam'}:</b> {l.text}
              </li>
            ))}
          </ol>
          {v.tools.length > 0 && (
            <>
              <h3>What Sam did</h3>
              <ol className="hd-tools small">
                {v.tools.map((t, i) => (
                  <li key={i} className={t.result.error ? 'no' : 'ok'}>
                    <b>{TOOL_NAMES[t.name] ?? t.name}</b>
                    {String(t.result.said ?? '') && <span>: {String(t.result.said)}</span>}
                    {Boolean(t.result.error) && <span className="hd-bad"> ({String(t.result.error)})</span>}
                  </li>
                ))}
              </ol>
            </>
          )}
          {desk && (
            <details className="small">
              <summary>Callers you can play (all invented)</summary>
              <table className="t small">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Employee number</th>
                    <th>Office</th>
                    <th>Account</th>
                  </tr>
                </thead>
                <tbody>
                  {desk.callers.map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td className="mono">{c.id}</td>
                      <td>{c.office}</td>
                      <td>
                        {c.locked ? 'locked' : 'unlocked'}, password {c.password_days} days old, {c.mfa}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">
                Try: say you are locked out; give a wrong office three times; ask why the VPN is down and ask for a
                ticket; say you have a new phone for sign-in.
              </p>
            </details>
          )}
        </section>

        <section className="card hd-desk" aria-label="The call centre">
          <h2>The call centre</h2>
          {m && (
            <div className="hd-tiles">
              <div>
                <b>{m.calls}</b>
                <span>calls ({m.live} live)</span>
              </div>
              <div>
                <b>{m.first_contact == null ? '–' : `${Math.round(m.first_contact * 100)}%`}</b>
                <span>settled first time</span>
              </div>
              <div>
                <b>{seconds(m.handle_seconds)}</b>
                <span>average call</span>
              </div>
              <div>
                <b>{m.transferred}</b>
                <span>to an engineer</span>
              </div>
              <div>
                <b>{m.tickets}</b>
                <span>tickets raised</span>
              </div>
              <div>
                <b>{m.duplicates_avoided}</b>
                <span>duplicates avoided</span>
              </div>
            </div>
          )}
          <h3>Major incidents</h3>
          <ul className="small hd-incidents">
            {desk?.incidents.map((i) => (
              <li key={i.ticket}>
                <b>
                  {i.priority} {i.ticket}
                </b>{' '}
                {i.service}, {i.status} since {i.since}. {i.note}
                {i.affected?.length ? <span className="muted"> Callers added: {i.affected.join(', ')}.</span> : null}
              </li>
            ))}
          </ul>
          <h3>Calls</h3>
          {desk?.calls.length ? (
            <table className="t small">
              <thead>
                <tr>
                  <th>Caller</th>
                  <th>Outcome</th>
                  <th>Actions</th>
                  <th>Length</th>
                </tr>
              </thead>
              <tbody>
                {desk.calls.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.caller ?? (c.checks ? 'not verified' : 'unknown')}
                      {c.live && <span className="hd-live"> live</span>}
                    </td>
                    <td>
                      {c.outcome}
                      {c.transferred && <div className="muted">{c.transferred.summary}</div>}
                    </td>
                    <td>{c.actions.map((a) => a.said).join('; ') || '–'}</td>
                    <td className="mono">{seconds(c.seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="small muted">No calls yet.</p>
          )}
          <h3>Tickets</h3>
          {desk?.tickets.length ? (
            <table className="t small">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Priority</th>
                  <th>Summary</th>
                  <th>Caller</th>
                </tr>
              </thead>
              <tbody>
                {desk.tickets.map((t) => (
                  <tr key={t.number}>
                    <td className="mono">{t.number}</td>
                    <td className="mono">{t.priority}</td>
                    <td>{t.summary}</td>
                    <td>{t.caller}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="small muted">No tickets yet.</p>
          )}
        </section>
      </div>

      <h2>How it is built</h2>
      <ul className="hd-facts">
        <li>
          <b>The voice:</b> the voice agent’s engine, unchanged: Azure Speech listens in the browser, turn-taking
          decides when you have finished, a reply can start before you finish and is dropped if you go on, you can talk
          over it, and an Azure neural voice speaks. See the <a href="/voice-agent">voice agent</a> page for each part.
        </li>
        <li>
          <b>The tools:</b> in this role the model is given eight tools. It may call them in the middle of a reply, read
          the results and carry on speaking, up to four rounds before it must answer.
        </li>
        <li>
          <b>Rules in code:</b> account tools refuse an unverified caller; three failed checks close verification; a
          password is never spoken, only sent as a link; multi-factor resets go to an engineer. A tool that changes
          something waits until your turn has really ended, so a reply started early can never act on words you then
          take back.
        </li>
        <li>
          <b>No duplicates:</b> a ticket about a service with a live major incident joins that incident instead, and the
          caller hears its number and the workaround.
        </li>
      </ul>
    </main>
  );
}
