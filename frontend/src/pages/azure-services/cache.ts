/* A cache in front of the model (Azure Managed Redis): cache-aside, keys with a version in them, expiry, and what a
   cache with no eviction does when it is full. */

/** The key an answer is kept under. Bumping the version retires every answer made under the old one. */
export const answerKey = (version: number, region: string, question: string) =>
  `answer:v${version}:${region}:${question.trim().toLowerCase().replace(/\s+/g, ' ')}`;

export interface Day {
  hits: number;
  misses: number;
  /** Answers served after the policy changed that still said the old policy. */
  stale: number;
  /** When the last stale answer was served, in hours from midnight, or null. */
  staleUntil: number | null;
}

/** A day of the same few questions, each asked every 10 minutes from its own first time (so they expire at different
 *  times, as real entries do). The return policy changes at noon. With `bump`, the change raises the policy version, so
 *  new keys are used at once; without it, old answers live out their TTL. */
export function day(ttlHours: number, bump: boolean, questions = 4): Day {
  const cache = new Map<string, { expires: number; version: number }>();
  let version = 1; // the policy the answers were made under
  let keyVersion = 1;
  const out: Day = { hits: 0, misses: 0, stale: 0, staleUntil: null };
  for (let t = 0; t < 24 * 60; t += 10) {
    const hour = t / 60;
    if (t === 12 * 60) {
      version = 2;
      if (bump) keyVersion = 2;
    }
    for (let q = 0; q < questions; q++) {
      if (t < q * 50) continue; // question q is first asked at q × 50 minutes
      const key = answerKey(keyVersion, 'EU', `question ${q}`);
      const held = cache.get(key);
      if (held && held.expires > t) {
        out.hits++;
        if (held.version !== version) {
          out.stale++;
          out.staleUntil = hour;
        }
      } else {
        out.misses++;
        cache.set(key, { expires: t + ttlHours * 60, version });
      }
    }
  }
  return out;
}

/** A cache of `capacity` answers with no eviction: when it is full, writes fail. With a TTL, expired answers make
 *  room. Returns how many of `writes` answers (one a minute) could not be stored. */
export function fill(capacity: number, ttlMinutes: number | null, writes = 240): number {
  const expiries: number[] = [];
  let rejected = 0;
  for (let t = 0; t < writes; t++) {
    while (expiries.length && expiries[0] <= t) expiries.shift();
    if (expiries.length >= capacity) {
      rejected++; // OOM command not allowed when used memory > maxmemory
      continue;
    }
    expiries.push(ttlMinutes === null ? Infinity : t + ttlMinutes);
    expiries.sort((a, b) => a - b);
  }
  return rejected;
}

export const CACHE_CODE = `import hashlib
from redis import Redis
from redis_entraid.cred_provider import create_from_default_azure_credential

# Entra ID instead of an access key; TLS on port 10000
r = Redis(host="<name>.<region>.redis.azure.net", port=10000, ssl=True,
          credential_provider=create_from_default_azure_credential(("https://redis.azure.com/.default",)))

def answer(question: str, region: str) -> str:
    version = r.get(f"policy_version:{region}") or b"1"  # bumped when the policy changes
    asked = " ".join(question.lower().split())  # the same question, however it is spaced
    key = f"answer:v{version.decode()}:{region}:{hashlib.sha256(asked.encode()).hexdigest()}"
    if (held := r.get(key)) is not None:
        return held.decode()  # a hit: no retrieval, no model call
    reply = retrieve_and_ask(question, region)
    r.set(key, reply, ex=3600)  # always a TTL: with no eviction, a full cache refuses writes
    return reply`;
