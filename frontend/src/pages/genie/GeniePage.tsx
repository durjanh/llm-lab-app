import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '@/lib/format';
import type { ComposerModel } from '@/components/chat/ChatComposer';
import { isLocalModel, modelLabel, modelOption, startingModel } from '@/lib/models';
import { statusService } from '@/services/statusService';
import { genieService as svc, type GenieSpace } from '@/services';
import { BenchmarksTab } from './BenchmarksTab';
import { ChatTab } from './ChatTab';
import { DashboardTab } from './DashboardTab';
import { PromptTab } from './PromptTab';
import { SizeLine } from './SizeLine';
import { SpaceTab } from './SpaceTab';
import './genie.css';

/* Genie: talk to the shop's data in plain English. A dashboard answers the questions someone thought of in advance;
   Genie writes the SQL for the rest at run time, over curated read-only views in PostgreSQL. */

/** A model as the message box lists it, under who runs it. */
const listed = (id: string): ComposerModel => ({
  id,
  name: modelLabel(id),
  group: id.startsWith('gpt-') ? 'Azure OpenAI' : isLocalModel(id) ? 'On this machine' : 'Claude',
  efforts: [],
  ...(isLocalModel(id) ? { meta: 'free' } : {}),
});

const TABS = ['Chat', 'Dashboard', 'Space', 'System prompt', 'Benchmarks'] as const;
type Tab = (typeof TABS)[number];

export default function GeniePage() {
  const [space, setSpace] = useState<GenieSpace | null>(null);
  const [tab, setTab] = useState<Tab>('Chat');
  const [error, setError] = useState('');
  const [setup, setSetup] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  useEffect(() => {
    statusService.status().then(
      (s) => {
        const offered = s.models ?? [];
        setModels(offered);
        setModel(startingModel(s.default_model, offered));
      },
      () => setModels([]),
    );
  }, []);

  const asked = useRef(0);

  // Shows a space only if it is still the current one, for the current person: a slow reply about another changes nothing.
  const show = useCallback((s: GenieSpace) => {
    if (s.key === svc.current && s.person === svc.person) setSpace(s);
  }, []);

  const load = useCallback(async () => {
    try {
      show(await svc.space());
      setError('');
    } catch (err) {
      setError(errorText(err));
    }
  }, [show]);
  useEffect(() => void load(), [load]);

  // The other space or person is fetched first and then switched to in one go, so no tab ever holds one's content while
  // its calls go to the other. Of two quick clicks, the last one wins.
  async function switchTo(next: string, person: string) {
    const turn = ++asked.current;
    try {
      const s = await svc.space(next, person);
      if (turn !== asked.current) return;
      svc.use(next, person);
      setSpace(s);
      setSetup('');
      setError('');
    } catch (err) {
      if (turn === asked.current) setError(errorText(err));
    }
  }

  /** Just the list of chats, after a question or a delete. It is only a list: a failure leaves the old one. */
  async function refreshChats() {
    const key = svc.current;
    const person = svc.person;
    const { chats } = await svc.chats().catch(() => ({ chats: null }));
    if (chats) setSpace((s) => (s?.key === key && s.person === person ? { ...s, chats } : s));
  }

  /** Opens a tab. The space's own tabs edit it whole, so they start from what is saved now: feedback in the chat may
   *  have added to it. */
  async function go(next: Tab) {
    if (next === 'Space' || next === 'Benchmarks') await load();
    setTab(next);
  }

  async function runSetup() {
    setSetup('Setting up…');
    try {
      const r = await svc.setup();
      setSetup(
        `Made ${r.views.length} views and the read-only reader. ` +
          (r.documents_error
            ? `The policy documents were not loaded: ${r.documents_error}`
            : r.documents
              ? `Loaded ${r.documents} policy documents.`
              : ''),
      );
      await load();
    } catch (err) {
      setSetup(errorText(err));
    }
  }

  const who = `${space?.key}-${space?.person}`; // a tab starts afresh for another space or person
  return (
    <main className="page-genie">
      <div className="kicker">Lab 131 · Genie</div>
      <h1>Talk to your data, with SQL written at run time</h1>
      <p className="lede">
        A dashboard answers the questions someone thought of in advance. People ask many more: which products sold out,
        which suppliers ship late, what the policy says about refunds. Genie answers them by writing PostgreSQL as you
        ask, and each answer comes with the SQL, a table and a chart; a follow-up keeps the context. There are two
        spaces: the lab's invented online shop, with its policy documents, and Microsoft's Northwind Traders sample,
        which can be scaled to millions of order lines to test speed and limits.
      </p>
      <p className="small">
        The model's SQL runs as a login that can only read curated views: pounds rather than pence, readable names, no
        e-mail addresses. Each query is one SELECT, in a read-only transaction that stops after five seconds, so no
        question can change the data. Ask for an Excel workbook, a deck, a PDF or a picture such as a heat map, and
        Genie writes Python that runs in the lab’s sandbox on those rows, away from the database and its passwords. What
        makes the answers right is the space: instructions that say what the business means by “sales” or “FY27”,
        trusted queries, and benchmarks that measure the effect of a change. Ask the same question within the hour and
        the answer comes from the database, with when its data was retrieved, as long as that data has not changed.
      </p>
      <p className="small">
        Each person has their own chats and dashboard, and everybody shares one more. PostgreSQL itself decides which
        rows a person sees: their questions run under their own login, and row-level security on the tables leaves out
        the rest, whatever SQL the model writes. The lab has no sign-in, so the switch below stands in for one.
      </p>
      {error && <p className="small err">{error}</p>}
      {space && !space.status.ready && (
        <div className="card gn-setup">
          <p className="small">{space.status.message}</p>
          <button className="btn primary" onClick={() => void runSetup()}>
            Set up
          </button>{' '}
          <span className="small" role="status">
            {setup}
          </span>
        </div>
      )}
      {space && space.status.ready && setup && <p className="small">{setup}</p>}
      {space && (
        <>
          <div className="gn-space-head">
            {space.spaces.length > 1 && (
              <div className="gn-spaces" role="group" aria-label="Genie spaces">
                {space.spaces.map((sp) => (
                  <button
                    key={sp.key}
                    className={sp.key === space.key ? 'on' : ''}
                    aria-pressed={sp.key === space.key}
                    onClick={() => void switchTo(sp.key, space.person)}
                  >
                    {sp.title}
                  </button>
                ))}
              </div>
            )}
            <h2>{space.title}</h2>
            <p className="small muted">{space.description}</p>
            <div className="gn-who">
              <label className="small">
                Working as{' '}
                <select value={space.person} onChange={(e) => void switchTo(space.key, e.target.value)}>
                  {space.people.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}, {p.title}
                    </option>
                  ))}
                </select>
              </label>{' '}
              <span className="small muted">Sees {space.people.find((p) => p.key === space.person)?.sees}.</span>
            </div>
            {space.status.ready && <SizeLine key={space.key} />}
          </div>
          {models.length > 0 && tab !== 'Chat' && tab !== 'Space' && (
            <label className="small gn-model">
              Model{' '}
              <select value={model} onChange={(e) => setModel(e.target.value)}>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {modelOption(m)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <nav className="gn-tabs" role="tablist" aria-label="Genie">
            {TABS.map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                className={tab === t ? 'on' : ''}
                onClick={() => void go(t)}
              >
                {t}
              </button>
            ))}
          </nav>
          {/* Hidden, not removed, on another tab: the open chat, a half-typed question and an answer still being written
              are there on coming back. */}
          <div hidden={tab !== 'Chat'}>
            <ChatTab
              key={who}
              shown={tab === 'Chat'}
              editable={space.editable}
              samples={space.samples}
              chats={space.chats}
              onChats={() => void refreshChats()}
              models={models.map(listed)}
              model={model}
              onModel={setModel}
            />
          </div>
          {tab === 'Dashboard' && <DashboardTab key={who} model={model || undefined} />}
          {tab === 'System prompt' && <PromptTab key={who} model={model || undefined} editable={space.editable} />}
          {tab === 'Space' && <SpaceTab key={who} space={space} onSaved={show} />}
          {tab === 'Benchmarks' && <BenchmarksTab key={who} space={space} onSaved={show} model={model || undefined} />}
        </>
      )}
    </main>
  );
}
