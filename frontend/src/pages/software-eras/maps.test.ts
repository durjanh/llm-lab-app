import { describe, expect, it } from 'vitest';
import {
  atlasOf,
  codeMap,
  communities,
  filePlaces,
  Grid,
  isPrompted,
  jaccard,
  lineage,
  noise,
  pack,
  pathWords,
  repoPlaces,
  search,
  settle,
  similarityLinks,
  type Link,
  type ModelRow,
  type Place,
} from './maps';

const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** Two groups of six, each sharing three topics, with one project that has a foot in both and one that is alone. */
const PLACES: Place[] = [
  ...Array.from({ length: 6 }, (_, i) => ({
    name: `v/web${i}`,
    weight: i,
    tags: ['web', 'css', 'html', `w${i}`],
    about: '',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    name: `v/db${i}`,
    weight: i,
    tags: ['sql', 'data', 'store', `d${i}`],
    about: '',
  })),
  { name: 'v/both', weight: 9, tags: ['web', 'css', 'sql', 'data', 'html'], about: '' },
  { name: 'v/alone', weight: 9, tags: ['knitting'], about: '' },
];

describe('comparing projects', () => {
  it('measures what two sets share over all they have', () => {
    expect(jaccard(['a', 'b', 'c'], ['b', 'c', 'd'])).toBe(0.5);
    expect(jaccard([], [])).toBe(0);
  });

  it('joins only those sharing two tags, scored by Jaccard, and at most `top` from each', () => {
    const links = similarityLinks([
      ['a', 'b', 'c'],
      ['b', 'c', 'd'],
      ['c', 'x'],
      ['a', 'b', 'c', 'a'],
    ]);
    expect(links).toEqual(
      expect.arrayContaining([
        [0, 3, 1],
        [0, 1, 0.5],
        [1, 3, 0.5],
      ]),
    );
    expect(links).toHaveLength(3); // the third shares only one with any other
    expect(
      similarityLinks(
        PLACES.map((p) => p.tags),
        1,
      ).length,
    ).toBeLessThan(PLACES.length);
  });
});

describe('finding countries', () => {
  it('splits two dense groups joined by one thin link, and leaves what has no link alone', () => {
    const clique = (from: number): Link[] =>
      [0, 1, 2, 3].flatMap((i) => [1, 2, 3].filter((j) => j > i).map((j): Link => [from + i, from + j, 1]));
    const of = communities(9, [...clique(0), ...clique(4), [3, 4, 0.1]]);
    expect(new Set(of.slice(0, 4)).size).toBe(1);
    expect(new Set(of.slice(4, 8)).size).toBe(1);
    expect(of[0]).not.toBe(of[4]);
    expect([of[0], of[4]]).not.toContain(of[8]);
  });

  it('gives more communities at a higher resolution', () => {
    const ring: Link[] = Array.from({ length: 40 }, (_, i) => [i, (i + 1) % 40, 1]);
    const count = (r: number) => new Set(communities(40, ring, r)).size;
    expect(count(4)).toBeGreaterThan(count(0.5));
    expect(communities(0, [])).toEqual([]);
  });
});

describe('laying out', () => {
  it('puts linked places nearer than unlinked ones, with none on top of another', () => {
    const at = settle(8, [[0, 1, 1], [0, 2, 1], [1, 2, 1]]); // prettier-ignore
    const near = (apart(at[0], at[1]) + apart(at[0], at[2]) + apart(at[1], at[2])) / 3;
    const far = [3, 4, 5, 6, 7].reduce((s, i) => s + apart(at[0], at[i]), 0) / 5;
    expect(near).toBeLessThan(far);
    at.forEach((p, i) => at.slice(i + 1).forEach((q) => expect(apart(p, q)).toBeGreaterThan(0.9)));
    expect(settle(0, [])).toEqual([]);
    expect(settle(1, [])).toEqual([{ x: 0, y: 0 }]);
  });

  it('packs circles without overlap, linked ones close, and fills the middle with small ones', () => {
    const radii = [10, 8, 8, ...Array.from({ length: 120 }, () => 1)];
    const at = pack(radii, [[0, 2, 1]], 1);
    at.forEach((p, i) =>
      at
        .slice(i + 1)
        .forEach((q, k) => expect(apart(p, q)).toBeGreaterThanOrEqual(radii[i] + radii[i + 1 + k] + 1 - 1e-9)),
    );
    expect(Math.max(...at.map((p) => Math.hypot(p.x, p.y)))).toBeLessThan(70);
    expect(pack([], [], 1)).toEqual([]);
  });

  it('finds what is near a point without looking at everything', () => {
    const grid = new Grid([{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 30, y: 0 }], 1); // prettier-ignore
    expect(grid.near(0.2, 0.2)).toEqual([0, 1]);
    expect(grid.near(-50, 0)).toEqual([]);
    expect(noise(3)).toBe(noise(3));
  });
});

describe('the map of code', () => {
  it('makes countries from topics, names them, and leaves the odd one out in the sea', () => {
    const map = codeMap(PLACES);
    expect(map.countries).toHaveLength(2);
    expect(map.left).toBe(1);
    expect(map.places.map((p) => p.name)).not.toContain('v/alone');
    expect(map.countries.map((c) => c.label).sort()).toEqual(['css · html', 'store · data']);
    map.countries.forEach((c, i) =>
      c.places.forEach((p) => {
        expect(map.countryOf[p]).toBe(i);
        expect(apart(map.at[p], c)).toBeLessThanOrEqual(c.r);
      }),
    );
    expect(apart(map.countries[0], map.countries[1])).toBeGreaterThan(map.countries[0].r + map.countries[1].r);
    expect(codeMap(PLACES).at).toEqual(map.at); // the same every time
  });

  it('uses the links it is given instead of comparing, and copes with nothing to draw', () => {
    const chain: Link[] = [1, 2, 3, 4, 5].map((i) => [0, i, 1]);
    expect(codeMap(PLACES, 1, chain).places).toHaveLength(6);
    expect(codeMap([]).countries).toEqual([]);
  });

  it('reads repositories, and tells which are about prompting a model', () => {
    const [p] = repoPlaces([['o/r', 5, 'Go', ['cli'], 'A tool']]);
    expect(p).toEqual({ name: 'o/r', weight: 5, tags: ['cli'], about: 'Go: A tool', url: 'https://github.com/o/r' });
    expect(repoPlaces([['o/r', 5, '', [], 'A tool']])[0].about).toBe('A tool');
    expect([['llm'], ['prompt-engineering'], ['cli', 'claude-code']].every(isPrompted)).toBe(true);
    expect([['agent-based-modelling'], ['dragon'], []].some(isPrompted)).toBe(false);
  });

  it('reads this lab’s files, joined by imports and calls', () => {
    const node = (id: string, kind: string, file: string, lines?: number) => ({ id, kind, file, lines });
    const { places, links } = filePlaces({
      nodes: [
        node('d', 'folder', 'src'),
        node('a', 'file', 'src/voiceAgent.ts', 40),
        node('b', 'file', 'b.py'),
        node('f', 'function', 'b.py'),
      ],
      edges: [
        { s: 'd', t: 'a', kind: 'contains' },
        { s: 'a', t: 'b', kind: 'imports' },
        { s: 'f', t: 'a', kind: 'calls' },
        { s: 'b', t: 'f', kind: 'calls' },
        { s: 'a', t: 'gone', kind: 'calls' },
      ],
    });
    expect(places.map((p) => [p.name, p.about])).toEqual([
      ['src/voiceAgent.ts', '40 lines'],
      ['b.py', '0 lines'],
    ]);
    expect(links).toEqual([[0, 1, 2]]);
    expect(pathWords('frontend/src/pages/voice-agent/useVoiceAgent.ts')).toEqual(['voice', 'agent', 'use']);
  });
});

const row = (name: string, ...bases: number[]): ModelRow => [name, 1, 1, 0, bases.length ? 0 : -1, bases];

describe('the atlas of models', () => {
  it('finds families, their sizes and each model’s ancestors', () => {
    const atlas = atlasOf([
      row('base'),
      row('tuned', 0),
      row('small', 1),
      row('other'),
      row('merge', 1, 3),
      row('copy', 0),
    ]);
    expect(atlas.family).toEqual([4, 2, 0, 0, 0, 0]);
    expect(lineage(atlas, 2)).toEqual([1, 0]);
    expect(atlas.root).toEqual([0, 0, 0, 3, 0, 0]);
    expect(atlas.others).toEqual([[3, 4]]);
    expect(atlas.roots).toEqual([0, 3]);
  });

  it('breaks a loop of models that each name the other', () => {
    const atlas = atlasOf([row('a', 1), row('b', 0), row('c', 1), row('d', 0)]);
    expect(atlas.parent.filter((p) => p < 0)).toHaveLength(1);
    expect(Math.max(...atlas.family)).toBe(3);
    atlas.at.forEach((p) => expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true));
  });

  it('fans a base’s models round it, and keeps a family with one huge child compact', () => {
    const many = [row('base'), row('chat', 0), ...Array.from({ length: 300 }, (_, i) => row(`q${i}`, 1))];
    const atlas = atlasOf(many);
    const reach = Math.max(...atlas.at.slice(2).map((p) => apart(p, atlas.at[1])));
    expect(reach).toBeLessThan(13);
    const middle = { x: 0, y: 0 }; // one family sits in the middle of the map, drawn round its big child
    expect(apart(atlas.at[1], middle)).toBeLessThan(apart(atlas.at[0], middle));
    atlas.at.forEach((p, i) => atlas.at.slice(i + 1).forEach((q) => expect(apart(p, q)).toBeGreaterThan(0.3)));
  });

  it('sets families that share a merge side by side', () => {
    const bases = Array.from({ length: 30 }, (_, i) => row(`base${i}`));
    const rows = [...bases, row('merge', 0, 29), row('a', 29), row('b', 29)]; // both have a family, so are placed early
    const { at } = atlasOf(rows);
    const typical = at.slice(1, 29).reduce((s, p) => s + apart(p, at[0]), 0) / 28;
    expect(apart(at[0], at[29])).toBeLessThan(typical);
  });
});

describe('searching', () => {
  it('needs every word, and puts the heaviest first', () => {
    const names = ['Qwen/Qwen3-8B', 'Qwen/Qwen3-4B', 'unsloth/qwen3-8b-GGUF'];
    expect(search(names, (i) => i, 'qwen 8b')).toEqual([2, 0]);
    expect(search(names, () => 0, '  ')).toEqual([]);
    expect(search(names, (i) => i, 'qwen', 1)).toEqual([2]);
  });
});
