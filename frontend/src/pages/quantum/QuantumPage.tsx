import { useState } from 'react';
import { Link } from 'react-router';
import { pct } from '@/lib/format';
import { ALGORITHMS, TIMELINES, big, measure, mosca, probabilities, searchQueries } from './quantum';
import './quantum.css';

function Qubit() {
  const [theta, setTheta] = useState(90);
  const [ones, setOnes] = useState<number | null>(null);
  const { p0, p1 } = probabilities(theta);
  const SHOTS = 100;
  return (
    <section className="card qm-box" aria-label="A qubit">
      <label className="qm-slider">
        Angle θ: {theta}°
        <input
          type="range"
          min={0}
          max={180}
          value={theta}
          onChange={(e) => {
            setTheta(Number(e.target.value));
            setOnes(null);
          }}
        />
      </label>
      <div className="qm-bars">
        <div className="qm-bar">
          <span>0</span>
          <span className="qm-fill zero" style={{ width: pct(p0) }} />
          <span>{pct(p0)}</span>
        </div>
        <div className="qm-bar">
          <span>1</span>
          <span className="qm-fill one" style={{ width: pct(p1) }} />
          <span>{pct(p1)}</span>
        </div>
      </div>
      <button type="button" className="btn small" onClick={() => setOnes(measure(p1, SHOTS))}>
        Measure it {SHOTS} times
      </button>
      {ones !== null && (
        <p className="small" aria-live="polite">
          {SHOTS - ones} came out 0 and {ones} came out 1. Each measurement gives one plain bit; the odds only show over
          many tries.
        </p>
      )}
    </section>
  );
}

function Search() {
  const [power, setPower] = useState(6);
  const n = 10 ** power;
  const { classical, grover } = searchQueries(n);
  return (
    <section className="card qm-box" aria-label="Search">
      <label className="qm-slider">
        Items to search: {big(n)}
        <input type="range" min={2} max={12} value={power} onChange={(e) => setPower(Number(e.target.value))} />
      </label>
      <table className="t">
        <tbody>
          <tr>
            <td>Classical, on average</td>
            <td>{big(classical)} tries</td>
          </tr>
          <tr>
            <td>Grover&apos;s algorithm</td>
            <td>about {big(grover)} tries</td>
          </tr>
        </tbody>
      </table>
      <p className="small">
        A square-root speed-up. For a 128-bit key that is like searching 2⁶⁴ keys instead of 2¹²⁸, so AES-128 drops to
        about 64-bit strength while AES-256 keeps about 128. Doubling the key size undoes it.
      </p>
    </section>
  );
}

function Mosca() {
  const [x, setX] = useState(10);
  const [y, setY] = useState(5);
  const [z, setZ] = useState(12);
  const r = mosca(x, y, z);
  const field = (label: string, value: number, set: (v: number) => void) => (
    <label>
      {label}
      <input
        type="number"
        min={0}
        max={50}
        value={value}
        onChange={(e) => set(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
      />
    </label>
  );
  return (
    <section className="card qm-box" aria-label="Harvest now, decrypt later">
      <div className="qm-fields">
        {field('x: years the data must stay secret', x, setX)}
        {field('y: years to move to new cryptography', y, setY)}
        {field('z: years until quantum breaks it (your estimate)', z, setZ)}
      </div>
      <p className={`qm-verdict ${r.atRisk ? 'bad' : 'good'}`} aria-live="polite">
        {r.atRisk
          ? `At risk: x + y = ${x + y} is more than z = ${z}. Traffic recorded today could be read before it stops mattering.`
          : `Safe for now: x + y = ${x + y} is at most z = ${z}, a margin of ${r.margin} year${r.margin === 1 ? '' : 's'}.`}
      </p>
    </section>
  );
}

export default function QuantumPage() {
  return (
    <main className="page-quantum">
      <div className="kicker">Quality and safety · Quantum readiness</div>
      <h1>Quantum computing, and what it means for your encryption</h1>
      <p className="lede">
        A quantum computer large enough to run Shor&apos;s algorithm would break the public-key cryptography that
        protects almost every connection today. It does not exist yet, but encrypted traffic recorded now can be read
        once it does. That is why governments ask for the move to post-quantum cryptography to start now. The EU
        proposed a Quantum Act in November 2026, alongside its tech sovereignty fund.
      </p>

      <h2>A qubit</h2>
      <p>
        A bit is 0 or 1. A qubit can be in a mix of both, but measuring it always gives one plain bit, with odds set by
        its state. Move the angle and measure.
      </p>
      <Qubit />

      <h2>Searching faster: Grover&apos;s algorithm</h2>
      <Search />

      <h2>Harvest now, decrypt later</h2>
      <p>
        Mosca&apos;s test: if the years your data must stay secret plus the years it takes you to move are more than the
        years until a capable quantum computer, you are already late.
      </p>
      <Mosca />

      <h2>What breaks, and what replaces it</h2>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Algorithm</th>
              <th>Used for</th>
              <th>Against a quantum computer</th>
              <th>Move to</th>
            </tr>
          </thead>
          <tbody>
            {ALGORITHMS.map((a) => (
              <tr key={a.name}>
                <td>{a.name}</td>
                <td>{a.use}</td>
                <td className={`qm-${a.tone}`}>{a.quantum}</td>
                <td>{a.replace}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        ML-KEM, ML-DSA and SLH-DSA are the NIST standards published in August 2024. On the web they are used as hybrids
        first: X25519MLKEM768 combines a classical key exchange with ML-KEM, so it is never weaker than today&apos;s.
      </p>

      <h2>Timelines</h2>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Who</th>
              <th>When</th>
              <th>What</th>
            </tr>
          </thead>
          <tbody>
            {TIMELINES.map((t) => (
              <tr key={`${t.who}-${t.when}`}>
                <td>{t.who}</td>
                <td>{t.when}</td>
                <td>{t.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">Check the current guidance from your national cyber security authority.</p>

      <h2>Is your site ready?</h2>
      <ul>
        <li>
          <b>In a browser:</b> open the site in Chrome, then Developer tools, Security. A key exchange of{' '}
          <code>X25519MLKEM768</code> means post-quantum key exchange is already in use.
        </li>
        <li>
          <b>From a terminal</b>, with OpenSSL 3.5 or later:{' '}
          <code>openssl s_client -connect example.com:443 -groups X25519MLKEM768</code>. A completed handshake means the
          site supports it.
        </li>
        <li>
          <b>The rest of the TLS set-up</b>, the certificate and the security headers, you can check with the{' '}
          <Link to="/pentest">web assessment</Link>. It cannot see the key exchange itself yet: the lab&apos;s Python
          does not let a client choose a post-quantum group.
        </li>
      </ul>

      <h2>Learn more</h2>
      <p>
        Free courses on quantum computing, from IBM, Microsoft and MIT, and Quantum Country&apos;s introduction for
        newcomers, are in the <Link to="/courses?q=quantum%20computing">course directory under quantum computing</Link>.
      </p>
    </main>
  );
}
