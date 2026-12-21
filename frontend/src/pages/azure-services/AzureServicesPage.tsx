import { useMemo, useRef, useState } from 'react';
import { CodeBlock } from '@/components/CodeBlock';
import { highlight } from '@/components/highlight';
import { APP_CONFIG_CODE, ConfigApp, load, STORE, type Entry, type Selector } from './appconfig';
import { answerKey, CACHE_CODE, day, fill } from './cache';
import {
  COSMOS_CODE,
  customerQuery,
  KEYS,
  LEVELS,
  pointRead,
  read,
  spread,
  tickets,
  writeCost,
  type Consistency,
  type PartitionKey,
} from './cosmos';
import {
  canRead,
  KEY_VAULT_CODE,
  ROLES,
  rotation,
  STRATEGIES,
  type Role,
  type Strategy,
  type VaultModel,
} from './keyvault';
import { run, SERVICE_BUS_CODE, type QueueSettings } from './servicebus';
import './azure-services.css';

/* Lab 130: five Azure services an AI backend leans on, each as a small model of how the service behaves that you can
   push until it breaks, with the Python that does it for real. Keyless throughout: Entra ID, never a key in code. */

function KeyVault() {
  const [model, setModel] = useState<VaultModel>('access policies');
  const [strategy, setStrategy] = useState<Strategy>('cache for an hour');
  const [rotateAt, setRotateAt] = useState(5);
  const minutes = useMemo(() => rotation(strategy, rotateAt), [strategy, rotateAt]);
  const failed = minutes.filter((m) => !m.ok).length;
  return (
    <section className="card" id="key-vault">
      <h2>1. Key Vault: who can read a secret, and rotating it</h2>
      <p>
        The model key lives in the vault, not in app settings, and the app reads it with its managed identity: no second
        secret to protect. Two questions decide whether that is safe: who else can read it, and what happens to the app
        when the key changes.
      </p>
      <h3>Who can read the model key?</h3>
      <label className="small">
        The vault’s permission model{' '}
        <select value={model} onChange={(e) => setModel(e.target.value as VaultModel)}>
          <option>access policies</option>
          <option>Azure RBAC</option>
        </select>
      </label>
      <div className="table-wrap">
        <table className="small az-table">
          <thead>
            <tr>
              <th>Role on the vault</th>
              <th>Reads the key?</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {ROLES.map((r: Role) => {
              const got = canRead(model, r);
              return (
                <tr key={r}>
                  <td>{r}</td>
                  <td className={got.read ? 'az-bad' : 'az-good'}>{got.read ? 'yes' : 'no'}</td>
                  <td>{got.why}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        A role’s name says what it is for; the vault’s permission model says what it can do. New vaults should use Azure
        RBAC, with Key Vault Secrets User for apps and Key Vault Secrets Officer for the people who rotate keys.
      </p>
      <h3>The key is rotated. What happens to the app?</h3>
      <div className="az-row">
        <label className="small">
          The app{' '}
          <select value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)}>
            {STRATEGIES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="small">
          Rotated at minute {rotateAt}
          <input type="range" min={1} max={55} value={rotateAt} onChange={(e) => setRotateAt(Number(e.target.value))} />
        </label>
      </div>
      <ol className="az-minutes" aria-label="One request a minute for an hour">
        {minutes.map((m) => (
          <li
            key={m.minute}
            className={m.ok ? 'ok' : 'bad'}
            title={`minute ${m.minute}: sent key ${m.sent}${m.read ? ', after reading the vault' : ''}${m.ok ? '' : ', rejected'}`}
          >
            {m.read ? '↻' : ''}
          </li>
        ))}
      </ol>
      <p role="status">
        <b>{failed}</b> of 60 requests failed.{' '}
        {strategy === 'cache for an hour' &&
          failed > 0 &&
          'The app keeps sending the revoked key until its cache runs out.'}
        {strategy === 'refresh when rejected' &&
          'The one request that was rejected read the newest version and was sent again.'}
        {strategy === 'two keys' && 'The old key stays valid until every app has moved, and only then is it revoked.'}
      </p>
      <CodeBlock html={highlight(KEY_VAULT_CODE)} />
    </section>
  );
}

const SELECTORS: Record<string, Selector[]> = {
  'no label, then dev': [
    { keys: 'App:*', label: null },
    { keys: 'App:*', label: 'dev' },
  ],
  'dev, then no label': [
    { keys: 'App:*', label: 'dev' },
    { keys: 'App:*', label: null },
  ],
  'dev only': [{ keys: 'App:*', label: 'dev' }],
};

function AppConfiguration() {
  const [order, setOrder] = useState('no label, then dev');
  const [vault, setVault] = useState(true);
  const [store, setStore] = useState<Entry[]>(STORE);
  const [flags, setFlags] = useState({ Reranker: false });
  const [clock, setClock] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  // The running app reads the store as it is now; it is made once and kept, as a real one would be
  const current = useRef({ store, flags });
  current.current = { store, flags };
  const running = useRef<ConfigApp | null>(null);
  running.current ??= new ConfigApp(() => current.current, [{ keys: 'App:*', label: null }]);
  const app = running.current;
  let loaded: Record<string, string> = {};
  let failure = '';
  try {
    loaded = load(store, SELECTORS[order], 'App:', vault);
  } catch (e) {
    failure = (e as Error).message; // the provider loads all or nothing
  }
  const set = (key: string, value: string) =>
    setStore((s) => s.map((e) => (e.key === key && e.label === null ? { ...e, value } : e)));
  const note = (text: string) => setLog((l) => [...l.slice(-7), `${clock}s: ${text}`]);
  return (
    <section className="card" id="app-configuration">
      <h2>2. App Configuration: settings changed without a deploy</h2>
      <p>
        Settings anyone may see go in App Configuration; secrets stay in Key Vault, and App Configuration holds only
        their address. One key can have a value per label, so production and dev read the same key and get their own
        value.
      </p>
      <h3>Which value wins?</h3>
      <div className="az-row">
        <label className="small">
          Load with{' '}
          <select value={order} onChange={(e) => setOrder(e.target.value)}>
            {Object.keys(SELECTORS).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="small">
          <input type="checkbox" checked={vault} onChange={(e) => setVault(e.target.checked)} /> The app may read the
          vault
        </label>
      </div>
      {failure && <p className="az-bad small">{failure}. The app does not start.</p>}
      <div className="table-wrap">
        <table className="small az-table">
          <tbody>
            {Object.entries(loaded).map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        The last selector to load a key wins, so put the defaults first and the environment’s label last. A key with no
        value under a label is not loaded by that selector; with no default first, it is missing altogether.
      </p>
      <h3>Change it while the app runs</h3>
      <p className="small">
        The app checks one watched key, the sentinel, at most every 30 seconds, and reloads everything only when it
        changed. Feature flags refresh on their own.
      </p>
      <div className="az-row">
        <button
          className="btn small"
          onClick={() => (set('App:Model', 'small'), note('App:Model set to small in the store'))}
        >
          Set the model to small
        </button>
        <button
          className="btn small"
          onClick={() => {
            const next = String(Number(store.find((e) => e.key === 'App:Sentinel')!.value) + 1);
            set('App:Sentinel', next);
            note(`App:Sentinel bumped to ${next}`);
          }}
        >
          Bump the sentinel
        </button>
        <button
          className="btn small"
          onClick={() => (
            setFlags((f) => ({ Reranker: !f.Reranker })),
            note(`Reranker flag turned ${flags.Reranker ? 'off' : 'on'}`)
          )}
        >
          {flags.Reranker ? 'Turn the reranker off' : 'Turn the reranker on'}
        </button>
        <button className="btn small" onClick={() => setClock((c) => c + 30)}>
          Wait 30 seconds
        </button>
        <button
          className="btn small primary"
          onClick={() =>
            note(
              `request: ${app.request(clock)}. Model ${app.values.Model}, reranker ${app.flags.Reranker ? 'on' : 'off'}`,
            )
          }
        >
          Send a request
        </button>
      </div>
      <ol className="small az-log" aria-label="What the app did">
        {log.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
        {!log.length && (
          <li className="muted">Change something, wait, and send requests to see when the app notices.</li>
        )}
      </ol>
      <CodeBlock html={highlight(APP_CONFIG_CODE)} />
    </section>
  );
}

function Cache() {
  const [ttl, setTtl] = useState(24);
  const [bump, setBump] = useState(false);
  const [withTtl, setWithTtl] = useState(false);
  const d = useMemo(() => day(ttl, bump), [ttl, bump]);
  const rejected = useMemo(() => fill(100, withTtl ? 60 : null), [withTtl]);
  return (
    <section className="card" id="redis">
      <h2>3. Azure Managed Redis: answers you do not pay for twice</h2>
      <p>
        The app looks in the cache first and asks the model only on a miss (cache-aside). The key says what the answer
        depends on: <code>{answerKey(3, 'EU', 'How do I return an item?')}</code>. Similar questions in other words are
        the semantic cache’s job, on <a href="/semantic-cache">its own page</a>.
      </p>
      <h3>The return policy changes at noon</h3>
      <div className="az-row">
        <label className="small">
          Answers kept for{' '}
          <select value={ttl} onChange={(e) => setTtl(Number(e.target.value))}>
            {[1, 6, 24].map((h) => (
              <option key={h} value={h}>
                {h} hour{h === 1 ? '' : 's'}
              </option>
            ))}
          </select>
        </label>
        <label className="small">
          <input type="checkbox" checked={bump} onChange={(e) => setBump(e.target.checked)} /> The change bumps the
          policy version in the key
        </label>
      </div>
      <p role="status">
        {d.hits} hits and {d.misses} model calls in the day.{' '}
        {d.stale ? (
          <span className="az-bad">
            {d.stale} answers gave the old policy, the last at {Math.floor(d.staleUntil!)}:
            {String(Math.round((d.staleUntil! % 1) * 60)).padStart(2, '0')}.
          </span>
        ) : (
          <span className="az-good">No answer gave the old policy.</span>
        )}
      </p>
      <p className="small muted">
        A short TTL limits how long a wrong answer lives but calls the model more; a version in the key retires every
        answer at once, with no waiting.
      </p>
      <h3>A full cache with no eviction</h3>
      <label className="small">
        <input type="checkbox" checked={withTtl} onChange={(e) => setWithTtl(e.target.checked)} /> Every answer has a
        one-hour TTL
      </label>
      <p role="status">
        Room for 100 answers, one written a minute for four hours: <b>{rejected}</b> writes refused.{' '}
        {rejected
          ? 'A vector index needs the no-eviction policy, so nothing makes room and writes fail.'
          : 'Expired answers make room for new ones.'}
      </p>
      <CodeBlock html={highlight(CACHE_CODE)} />
    </section>
  );
}

function Cosmos() {
  const all = useMemo(tickets, []);
  const [key, setKey] = useState<PartitionKey>('/category');
  const [projected, setProjected] = useState(false);
  const [paths, setPaths] = useState(20);
  const [account, setAccount] = useState<Consistency>('Session');
  const [client, setClient] = useState<Consistency>('Strong');
  const kb = projected ? 0.2 : 3.2;
  const parts = spread(all, key);
  const q = customerQuery(all, key, 'c7', kb);
  const consistency = read(account, client);
  return (
    <section className="card" id="cosmos">
      <h2>4. Cosmos DB for NoSQL: what each lookup costs</h2>
      <p>
        Every operation is billed in Request Units. The partition key decides where items live and so which lookups
        touch one partition and which touch them all. The charges here follow Cosmos DB’s published shape and are an
        illustration, not a bill: read the real charge from each response.
      </p>
      <div className="az-row">
        <label className="small">
          Partition key{' '}
          <select value={key} onChange={(e) => setKey(e.target.value as PartitionKey)}>
            {KEYS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="small">
          <input type="checkbox" checked={projected} onChange={(e) => setProjected(e.target.checked)} /> Return only the
          fields needed (leave the embedding out)
        </label>
      </div>
      <div className="az-parts" aria-label="Tickets in each physical partition">
        {parts.map((n, i) => (
          <span key={i} style={{ height: `${(n / 500) * 100}%` }} title={`partition ${i}: ${n} tickets`}>
            {n}
          </span>
        ))}
      </div>
      <ul className="small">
        <li>
          <b>{pointRead(kb)} RU</b> to read one ticket by its id and partition key: the cheapest lookup there is.
        </li>
        <li>
          <b>{q.ru} RU</b> for one customer’s {q.items} tickets:{' '}
          {q.partitions === 1 ? 'one partition' : `all ${q.partitions} partitions`}.
          {key === '/category' && ' Few values also crowd most tickets into one hot partition.'}
        </li>
        <li>
          Writing a ticket indexed on{' '}
          <select aria-label="Indexed paths" value={paths} onChange={(e) => setPaths(Number(e.target.value))}>
            <option value={20}>every path (the default)</option>
            <option value={3}>only the three it is queried by</option>
          </select>{' '}
          costs <b>{writeCost(3.2, paths)} RU</b>. Leave the embedding out of the index: vector search has its own.
        </li>
      </ul>
      <div className="az-row">
        <label className="small">
          The account’s consistency{' '}
          <select value={account} onChange={(e) => setAccount(e.target.value as Consistency)}>
            {LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label className="small">
          The client asks for{' '}
          <select value={client} onChange={(e) => setClient(e.target.value as Consistency)}>
            {LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" className={consistency.allowed ? '' : 'az-bad'}>
        {consistency.allowed
          ? `Allowed${consistency.ruTimes > 1 ? ': it reads two replicas, so each read costs twice' : ''}.`
          : 'Refused (BadRequest): a client can only relax the account’s level, never strengthen it.'}
      </p>
      <CodeBlock html={highlight(COSMOS_CODE)} />
    </section>
  );
}

function ServiceBus() {
  const [s, setS] = useState<QueueSettings>({
    messages: 12,
    receivers: 3,
    lockSeconds: 30,
    maxDeliveries: 3,
    slowSeconds: 50,
    renewLock: false,
    idempotent: false,
    poison: false,
  });
  const out = useMemo(() => run(s), [s]);
  const toggle = (k: 'renewLock' | 'idempotent' | 'poison') => (
    <label className="small">
      <input type="checkbox" checked={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })} />{' '}
      {k === 'renewLock'
        ? 'Renew the lock while working'
        : k === 'idempotent'
          ? 'Idempotent handler (skip work already done)'
          : 'One message always fails'}
    </label>
  );
  return (
    <section className="card" id="service-bus">
      <h2>5. Service Bus: slow model calls and the message lock</h2>
      <p>
        A receiver takes a message under a lock (peek-lock), does the work and completes it. A model call can outlast
        the lock: the message goes back to the queue and another receiver does the same work again. Delivery is at least
        once, so the work must be safe to repeat. <a href="/data-integration#messaging">Queues and dead letters</a>{' '}
        covers the basics.
      </p>
      <div className="az-row">
        <label className="small">
          Lock{' '}
          <select value={s.lockSeconds} onChange={(e) => setS({ ...s, lockSeconds: Number(e.target.value) })}>
            {[30, 60, 300].map((v) => (
              <option key={v} value={v}>
                {v} seconds
              </option>
            ))}
          </select>
        </label>
        <label className="small">
          A slow model call takes{' '}
          <select value={s.slowSeconds} onChange={(e) => setS({ ...s, slowSeconds: Number(e.target.value) })}>
            {[20, 50, 120].map((v) => (
              <option key={v} value={v}>
                {v} seconds
              </option>
            ))}
          </select>
        </label>
        {toggle('renewLock')}
        {toggle('idempotent')}
        {toggle('poison')}
      </div>
      <ul className="small az-tiles" role="status">
        <li>
          <b>{out.completed}</b> completed
        </li>
        <li className={out.duplicates ? 'az-bad' : ''}>
          <b>{out.duplicates}</b> done twice
        </li>
        <li className={out.deadLettered ? 'az-bad' : ''}>
          <b>{out.deadLettered}</b> dead-lettered
        </li>
        <li>
          <b>{out.deliveries}</b> deliveries for {s.messages} messages
        </li>
      </ul>
      <details className="small">
        <summary>What happened</summary>
        <ol className="az-log">
          {out.log.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
          {!out.log.length && <li className="muted">Every message was completed once.</li>}
        </ol>
      </details>
      <CodeBlock html={highlight(SERVICE_BUS_CODE)} />
    </section>
  );
}

export default function AzureServicesPage() {
  return (
    <main className="page-azure-services">
      <div className="kicker">Building · Azure services</div>
      <h1>Five Azure services behind an AI backend</h1>
      <p className="lede">
        Where the secret lives, where the settings live, what is cached, what is stored and what is queued. Each is a
        small model of how the service behaves, run in your browser so you can push it until it breaks, with the Python
        that does the same against Azure. Every client signs in with Entra ID: there is no key in any of it.
      </p>
      <nav className="small az-nav" aria-label="On this page">
        <a href="#key-vault">Key Vault</a> · <a href="#app-configuration">App Configuration</a> ·{' '}
        <a href="#redis">Redis</a> · <a href="#cosmos">Cosmos DB</a> · <a href="#service-bus">Service Bus</a> · and{' '}
        <a href="/tracing">tracing, KQL and alerts</a> to watch them
      </nav>
      <KeyVault />
      <AppConfiguration />
      <Cache />
      <Cosmos />
      <ServiceBus />
    </main>
  );
}
