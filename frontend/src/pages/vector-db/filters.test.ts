import { describe, expect, it } from 'vitest';
import { badRange, badTags, buildFilters, parseMetadata, tagList } from './filters';

describe('the search filters', () => {
  it('turns tags into the API’s form, eight at most', () => {
    expect(tagList(' Pay, Board Plans ,,x')).toEqual(['pay', 'board-plans', 'x']);
    expect(tagList(Array.from({ length: 10 }, (_, i) => `t${i}`).join(','))).toHaveLength(8);
  });

  it('reads key=value metadata, and names a part it cannot read', () => {
    expect(parseMetadata('priority=high, Product Line = Billing')).toEqual({
      metadata: { priority: 'high', product_line: 'Billing' },
      bad: null,
    });
    expect(parseMetadata('')).toEqual({ metadata: {}, bad: null });
    for (const bad of ['priority', '=high', 'priority='])
      expect(parseMetadata(`a=b, ${bad}`).bad).toBe(`“${bad}” needs the form key=value`);
  });

  it('refuses in words what the API would refuse: too many pairs, long keys and long values', () => {
    const nine = Array.from({ length: 9 }, (_, i) => `k${i}=v`).join(',');
    expect(parseMetadata(nine).bad).toBe('At most 8 metadata pairs');
    expect(parseMetadata(`${'k'.repeat(31)}=v`).bad).toMatch(/is longer than 30 characters/);
    expect(parseMetadata(`k=${'v'.repeat(61)}`).bad).toBe('The value of “k” is longer than 60 characters');
    expect(badRange('2026-05-01', '2026-03-01')).toBe('The “from” date is after the “to” date');
    // Found in review: tags were never checked, keys could collapse into one, and a key could have no letters.
    expect(tagList('pay, Pay, pay')).toEqual(['pay']);
    expect(badTags(`${'x'.repeat(31)}, pay`)).toMatch(/is longer than 30 characters/);
    expect(badTags('pay, plans')).toBeNull();
    expect(parseMetadata('a-b=1, a b=2').bad).toBe('“a_b” is given twice');
    expect(parseMetadata('--=1').bad).toBe('“--=1” needs a key with letters or digits');
    expect([badRange('2026-03-01', '2026-05-01'), badRange('', '2026-01-01')]).toEqual([null, null]);
  });

  it('sends nothing for a filter left empty', () => {
    expect(buildFilters({ tags: '', region: '', since: '', until: '', metadata: {} })).toEqual({
      tags: [],
      region: null,
      since: null,
      until: null,
      metadata: {},
    });
    expect(
      buildFilters({ tags: 'pay', region: 'UK', since: '2026-01-01', until: '2026-02-01', metadata: { a: 'b' } }),
    ).toEqual({ tags: ['pay'], region: 'UK', since: '2026-01-01', until: '2026-02-01', metadata: { a: 'b' } });
  });
});
