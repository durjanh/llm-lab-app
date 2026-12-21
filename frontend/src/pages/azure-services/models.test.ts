import { describe, expect, it } from 'vitest';
import { APP_CONFIG_CODE, ConfigApp, load, STORE, type Entry } from './appconfig';
import { answerKey, CACHE_CODE, day, fill } from './cache';
import {
  COSMOS_CODE,
  customerQuery,
  KEYS,
  LEVELS,
  partitionOf,
  pointRead,
  read,
  spread,
  tickets,
  writeCost,
} from './cosmos';
import { canRead, KEY_VAULT_CODE, ROLES, rotation, STRATEGIES } from './keyvault';
import { run, SERVICE_BUS_CODE, type QueueSettings } from './servicebus';

describe('Key Vault', () => {
  it('lets a vault writer read every secret under access policies, and nobody but the data role under RBAC', () => {
    const readers = (m: 'access policies' | 'Azure RBAC') => ROLES.filter((r) => canRead(m, r).read);
    expect(readers('access policies')).toEqual(['Contributor', 'Key Vault Contributor']);
    expect(readers('Azure RBAC')).toEqual(['Key Vault Secrets User']);
    for (const m of ['access policies', 'Azure RBAC'] as const)
      for (const r of ROLES) expect(canRead(m, r).why.length).toBeGreaterThan(20);
  });

  it('fails until the cache runs out, unless the app refreshes when rejected or the old key stays valid', () => {
    const failed = (s: (typeof STRATEGIES)[number], at = 5, cache = 60) =>
      rotation(s, at, cache).filter((m) => !m.ok).length;
    expect(failed('cache for an hour')).toBe(55);
    expect(failed('cache for an hour', 5, 10)).toBe(5); // a shorter cache, fewer failures
    expect(failed('refresh when rejected')).toBe(0);
    expect(failed('two keys')).toBe(0);
    const refreshed = rotation('refresh when rejected', 5);
    expect(refreshed.filter((m) => m.read).map((m) => m.minute)).toEqual([5]);
    expect(refreshed[59].sent).toBe('B');
    expect(rotation('two keys', 5).every((m) => m.sent === 'A')).toBe(true);
    expect(KEY_VAULT_CODE).toContain('DefaultAzureCredential()');
  });
});

describe('App Configuration', () => {
  it('lets the last selector win, leaves out what a label lacks, and resolves references with the vault', () => {
    expect(
      load(STORE, [
        { keys: 'App:*', label: null },
        { keys: 'App:*', label: 'dev' },
      ]).Model,
    ).toBe('small');
    expect(
      load(STORE, [
        { keys: 'App:*', label: 'dev' },
        { keys: 'App:*', label: null },
      ]).Model,
    ).toBe('large');
    expect(load(STORE, [{ keys: 'App:*', label: 'dev' }])).toEqual({ Model: 'small' });
    expect(() => load(STORE, [{ keys: 'App:*', label: null }], 'App:', false)).toThrow(/load\(\) fails.*403/); // found in review: all or nothing
    expect(load(STORE, [{ keys: 'App:*', label: 'dev' }], 'App:', false)).toEqual({ Model: 'small' }); // no reference, no vault
    expect(load(STORE, [{ keys: 'App:*', label: null }], 'X:')['App:TopK']).toBe('5');
    expect(load(STORE, [{ keys: 'Other:*', label: null }])).toEqual({});
  });

  it('reloads only when the sentinel changes, at most once an interval, with flags on their own track', () => {
    let store: Entry[] = STORE.map((e) => ({ ...e }));
    let flags = { Reranker: false };
    const app = new ConfigApp(() => ({ store, flags }), [{ keys: 'App:*', label: null }]);
    const set = (key: string, value: string) =>
      (store = store.map((e) => (e.key === key && !e.label ? { ...e, value } : e)));
    set('App:Model', 'small');
    expect(app.request(10)).toContain('no check due yet');
    expect(app.request(30)).toContain('unchanged, nothing reloaded');
    expect(app.values.Model).toBe('large'); // the store changed, but not the sentinel
    set('App:Sentinel', '2');
    expect(app.request(45)).toContain('no check due yet');
    expect(app.request(60)).toContain('sentinel changed: reloaded every setting');
    expect(app.values.Model).toBe('small');
    flags = { Reranker: true };
    expect(app.request(90)).toContain('feature flags reloaded');
    expect(app.flags.Reranker).toBe(true);
    expect(APP_CONFIG_CODE).toContain('label_filter="\\0"');
  });
});

describe('the cache', () => {
  it('serves the old policy until the TTL runs out, unless the version in the key is bumped', () => {
    const stale = day(24, false);
    expect(stale.stale).toBeGreaterThan(200);
    expect(stale.staleUntil).toBeGreaterThan(23);
    expect(day(24, true)).toMatchObject({ stale: 0, staleUntil: null });
    // Found in review: every entry expired exactly at noon, so short TTLs never showed a stale answer
    const short = day(1, false);
    expect(short.stale).toBeGreaterThan(0);
    expect(short.staleUntil).toBeLessThan(13);
    expect(day(6, false).staleUntil).toBeGreaterThan(short.staleUntil!);
    expect(short.misses).toBeGreaterThan(stale.misses); // fresher, but more model calls
    expect(answerKey(2, 'EU', '  How do  I return? ')).toBe('answer:v2:EU:how do i return?');
  });

  it('refuses writes when full with no eviction, and not when answers expire', () => {
    expect(fill(100, null)).toBe(140);
    expect(fill(100, 60)).toBe(0);
    expect(CACHE_CODE).toContain('ex=3600');
  });
});

describe('Cosmos DB', () => {
  it('crowds tickets with a few-valued key, and keeps a customer in one partition with the customer key', () => {
    const all = tickets();
    expect(all).toHaveLength(500);
    expect(spread(all, '/category').filter((n) => n === 0).length).toBeGreaterThan(0); // a hot partition, idle ones
    for (const k of KEYS) expect(spread(all, k).reduce((a, b) => a + b)).toBe(500);
    const mine = all.filter((t) => t.customerId === 'c7');
    expect(new Set(mine.map((t) => partitionOf(t, '/customerId'))).size).toBe(1);
    const one = customerQuery(all, '/customerId', 'c7', 3.2);
    const fan = customerQuery(all, '/id', 'c7', 3.2);
    expect([one.partitions, fan.partitions]).toEqual([1, 4]);
    expect(fan.ru).toBeGreaterThan(one.ru);
    expect(customerQuery(all, '/customerId', 'c7', 0.2).ru).toBeLessThan(one.ru); // projection
  });

  it('prices point reads, writes and consistency as the service does', () => {
    expect([pointRead(0.5), pointRead(1), pointRead(3.2), pointRead(100)]).toEqual([1, 1, 1.2, 9.91]); // found in review: not 1 RU a KB
    expect(writeCost(3.2, 20)).toBeGreaterThan(writeCost(3.2, 3));
    expect([writeCost(1, 0), writeCost(100, 0)]).toEqual([5, 49.55]);
    expect(read('Session', 'Strong')).toEqual({ allowed: false, ruTimes: 1 });
    expect(read('Session', 'Eventual')).toEqual({ allowed: true, ruTimes: 1 });
    expect(read('Strong', 'Bounded staleness')).toEqual({ allowed: true, ruTimes: 2 });
    expect(LEVELS).toHaveLength(5);
    expect(COSMOS_CODE).toContain('x-ms-request-charge');
  });
});

describe('Service Bus', () => {
  const base: QueueSettings = {
    messages: 12,
    receivers: 3,
    lockSeconds: 30,
    maxDeliveries: 3,
    slowSeconds: 50,
    renewLock: false,
    idempotent: false,
    poison: false,
  };

  it('redelivers work that outlasts its lock, doing it twice and in the end dead-lettering it', () => {
    const out = run(base);
    expect(out).toMatchObject({ completed: 9, duplicates: 6, deadLettered: 3 });
    expect(out.log[0]).toMatch(/lock ran out/);
    expect(out.log.some((l) => l.includes('complete() fails'))).toBe(true);
  });

  it('renewing the lock, or a short enough call, completes each once; idempotence stops the repeats', () => {
    expect(run({ ...base, renewLock: true })).toMatchObject({
      completed: 12,
      effects: 12,
      duplicates: 0,
      deadLettered: 0,
      deliveries: 12,
    });
    expect(run({ ...base, slowSeconds: 20 })).toMatchObject({ completed: 12, duplicates: 0 });
    expect(run({ ...base, idempotent: true })).toMatchObject({ effects: 12, duplicates: 0 });
  });

  it('dead-letters a message that always fails after the most deliveries', () => {
    const out = run({ ...base, renewLock: true, poison: true });
    expect(out).toMatchObject({ completed: 11, deadLettered: 1, deliveries: 14 });
    expect(out.log).toEqual([expect.stringContaining('message 0: failed 3 times: dead-lettered')]);
    expect(SERVICE_BUS_CODE).toContain('AutoLockRenewer');
  });
});
