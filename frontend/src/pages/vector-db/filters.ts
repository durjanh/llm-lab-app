import type { VectorFilters } from '@/services/vectorDbService';

/* The search filters as typed on the page, turned into what the API takes. */

/** Comma-separated tags, as the API wants them: lower case, letters, digits and hyphens. */
export const tagList = (raw: string) =>
  raw
    .split(',')
    .map((t) =>
      t
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-'),
    )
    .filter((t, i, all) => t && all.indexOf(t) === i)
    .slice(0, 8);

export const TAG_LENGTH = 30; // the API's limit

/** Why the tags cannot be searched, or null when they can. */
export const badTags = (raw: string) => {
  const long = tagList(raw).find((t) => t.length > TAG_LENGTH);
  return long ? `The tag “${long.slice(0, 12)}…” is longer than ${TAG_LENGTH} characters` : null;
};

export const METADATA_LIMITS = { pairs: 8, key: 30, value: 60 }; // the API's own limits

/** "priority=high, product=Billing" as key-value pairs. Keys are lower case letters, digits and underscores, as the
    API requires. Anything the API would refuse is reported in words, not sent. */
export function parseMetadata(raw: string): { metadata: Record<string, string>; bad: string | null } {
  const metadata: Record<string, string> = {};
  const fail = (bad: string) => ({ metadata: {}, bad });
  for (const part of raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const at = part.indexOf('=');
    const key = part
      .slice(0, at)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_');
    const value = part.slice(at + 1).trim();
    if (at < 1 || !key || !value) return fail(`“${part}” needs the form key=value`);
    if (!/[a-z0-9]/.test(key)) return fail(`“${part}” needs a key with letters or digits`);
    if (key in metadata) return fail(`“${key}” is given twice`); // "a-b" and "a b" both become a_b
    if (key.length > METADATA_LIMITS.key) return fail(`“${key}” is longer than ${METADATA_LIMITS.key} characters`);
    if (value.length > METADATA_LIMITS.value)
      return fail(`The value of “${key}” is longer than ${METADATA_LIMITS.value} characters`);
    metadata[key] = value;
  }
  if (Object.keys(metadata).length > METADATA_LIMITS.pairs)
    return fail(`At most ${METADATA_LIMITS.pairs} metadata pairs`);
  return { metadata, bad: null };
}

/** Why a date range cannot be searched, or null when it can. Dates are YYYY-MM-DD, so they compare as text. */
export const badRange = (since: string, until: string) =>
  since && until && since > until ? 'The “from” date is after the “to” date' : null;

export function buildFilters(raw: {
  tags: string;
  region: string;
  since: string;
  until: string;
  metadata: Record<string, string>;
}): VectorFilters {
  return {
    tags: tagList(raw.tags),
    region: raw.region || null,
    since: raw.since || null,
    until: raw.until || null,
    metadata: raw.metadata,
  };
}

/** What a “read as” list calls searching as nobody in particular: the trusted server. */
export const TRUSTED = 'The server (sees everything)';
