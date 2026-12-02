/* The arithmetic behind the quantum page: a qubit's measurement odds, what Grover's search costs, and Mosca's test for
   whether data is already at risk from "harvest now, decrypt later". Plain functions, so they are tested on their own. */

/** A qubit cos(θ/2)|0⟩ + sin(θ/2)|1⟩, with θ the angle from the north pole of the Bloch sphere in degrees. */
export function probabilities(thetaDeg: number): { p0: number; p1: number } {
  const half = ((Math.min(180, Math.max(0, thetaDeg)) / 180) * Math.PI) / 2;
  const p1 = Math.sin(half) ** 2;
  return { p0: 1 - p1, p1 };
}

/** How many of `shots` measurements give 1, drawing from `rng` (Math.random by default). */
export function measure(p1: number, shots: number, rng: () => number = Math.random): number {
  let ones = 0;
  for (let i = 0; i < shots; i++) if (rng() < p1) ones++;
  return ones;
}

/** Queries to find one marked item among n: on average n/2 classically, about (π/4)·√n with Grover's algorithm. */
export function searchQueries(n: number): { classical: number; grover: number } {
  return { classical: n / 2, grover: Math.ceil((Math.PI / 4) * Math.sqrt(n)) };
}

/** Mosca's inequality: data that must stay secret for x years, with y years to move to new cryptography, is at risk
 * if x + y is more than z, the years until a quantum computer can break today's public-key cryptography. */
export function mosca(x: number, y: number, z: number): { atRisk: boolean; margin: number } {
  return { atRisk: x + y > z, margin: z - (x + y) };
}

/** Numbers too large to read in full, in words. */
export function big(n: number): string {
  if (n < 1e4) return Math.round(n).toLocaleString('en-GB');
  const units: [number, string][] = [
    [1e12, 'trillion'],
    [1e9, 'billion'],
    [1e6, 'million'],
    [1e3, 'thousand'],
  ];
  const [size, word] = units.find(([s]) => n >= s)!;
  return `${(n / size).toLocaleString('en-GB', { maximumFractionDigits: 1 })} ${word}`;
}

export const ALGORITHMS: {
  name: string;
  use: string;
  quantum: string;
  replace: string;
  tone: 'bad' | 'mid' | 'good';
}[] = [
  {
    name: 'RSA',
    use: 'Key exchange and signatures',
    quantum: "Broken by Shor's algorithm",
    replace: 'ML-KEM (FIPS 203), ML-DSA (FIPS 204)',
    tone: 'bad',
  },
  {
    name: 'Elliptic curves (ECDH, ECDSA, X25519)',
    use: 'Key exchange and signatures',
    quantum: "Broken by Shor's algorithm",
    replace: 'ML-KEM; ML-DSA or SLH-DSA (FIPS 205)',
    tone: 'bad',
  },
  {
    name: 'AES-128',
    use: 'Encrypting data',
    quantum: "Grover's search halves its strength, to about 64 bits",
    replace: 'AES-256',
    tone: 'mid',
  },
  {
    name: 'AES-256',
    use: 'Encrypting data',
    quantum: 'About 128 bits left: still safe',
    replace: 'Keep it',
    tone: 'good',
  },
  {
    name: 'SHA-256, SHA-3',
    use: 'Hashing',
    quantum: 'Weakened, still safe at these sizes',
    replace: 'Keep them',
    tone: 'good',
  },
];

export const TIMELINES: { who: string; when: string; what: string }[] = [
  {
    who: 'EU coordinated roadmap (June 2025)',
    when: 'End of 2026',
    what: 'Every member state starts the move: inventories and first steps',
  },
  { who: 'EU coordinated roadmap', when: 'End of 2030', what: 'High-risk uses moved to post-quantum cryptography' },
  { who: 'EU coordinated roadmap', when: '2035', what: 'As many systems as is practical moved' },
  {
    who: 'NIST (US)',
    when: '2030 and 2035',
    what: 'RSA and elliptic curves deprecated from 2030, disallowed from 2035',
  },
];
