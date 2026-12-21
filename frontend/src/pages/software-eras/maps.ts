/* The maths of the two maps, with no drawing in it. Everything is deterministic: the same snapshot always gives the
   same map.

   The map of code: things are joined when they share enough, split into communities (the countries), each country is
   laid out by forces, and the countries are placed near the ones they share most with. The atlas of models needs none
   of that: each model names the model it was made from, so it is a set of family trees. */

export interface Place {
  name: string;
  /** How big it counts for: stars, downloads or lines. */
  weight: number;
  /** What it is compared by: topics, or the words of a file's path. */
  tags: string[];
  about: string;
  url?: string;
}
/** Two places (by position in the list) and how strongly they are joined. */
export type Link = [number, number, number];
export interface Point {
  x: number;
  y: number;
}
export interface Country {
  /** What sets it apart, the most telling first. The label is the first two. */
  tags: string[];
  label: string;
  places: number[];
  x: number;
  y: number;
  r: number;
}
export interface CodeMap {
  places: Place[];
  links: Link[];
  at: Point[];
  countryOf: number[];
  countries: Country[];
}

/** A repeatable number from 0 to 1 for a whole number, used wherever a map needs to look irregular. */
export function noise(i: number): number {
  let h = Math.imul(i + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Jaccard similarity: what two sets share, over everything either has. */
export function jaccard(a: string[], b: string[]): number {
  const has = new Set(b);
  const both = new Set(a.filter((t) => has.has(t))).size;
  const either = new Set([...a, ...b]).size;
  return either ? both / either : 0;
}

/** Joins each place to the `top` most like it. Only pairs sharing two tags or more are compared: one shared tag, such
 *  as "python", says little. */
export function similarityLinks(tags: string[][], top = 8): Link[] {
  const holders = new Map<string, number[]>();
  const sets = tags.map((t) => [...new Set(t)]);
  sets.forEach((s, i) => s.forEach((t) => holders.set(t, [...(holders.get(t) ?? []), i])));
  const links = new Map<string, Link>();
  sets.forEach((s, i) => {
    const shared = new Map<number, number>();
    for (const t of s) for (const j of holders.get(t)!) if (j !== i) shared.set(j, (shared.get(j) ?? 0) + 1);
    [...shared]
      .filter(([, n]) => n >= 2)
      .map(([j, n]): [number, number] => [j, n / (s.length + sets[j].length - n)])
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, top)
      .forEach(([j, score]) => links.set(i < j ? `${i},${j}` : `${j},${i}`, [Math.min(i, j), Math.max(i, j), score]));
  });
  return [...links.values()];
}

/** Adds up links between the same two groups, once every place is replaced by its group. */
function merged(links: Link[], group: number[]): Link[] {
  const sum = new Map<string, Link>();
  for (const [a, b, w] of links) {
    const [x, y] = [Math.min(group[a], group[b]), Math.max(group[a], group[b])];
    const known = sum.get(`${x},${y}`);
    if (known) known[2] += w;
    else sum.set(`${x},${y}`, [x, y, w]);
  }
  return [...sum.values()];
}

/** Louvain community detection. Each place moves to the neighbouring community that raises modularity most (more links
 *  inside communities than chance would give), until none moves; then each community becomes one place and it starts
 *  again. A higher resolution gives more, smaller communities. Returns each place's community. */
export function communities(n: number, links: Link[], resolution = 1): number[] {
  let of = Array.from({ length: n }, (_, i) => i);
  let size = n;
  let level = links;
  for (;;) {
    const near: [number, number][][] = Array.from({ length: size }, () => []);
    const degree = new Array<number>(size).fill(0);
    let total = 0;
    for (const [a, b, w] of level) {
      degree[a] += w;
      degree[b] += w;
      total += 2 * w;
      if (a !== b) {
        near[a].push([b, w]);
        near[b].push([a, w]);
      }
    }
    const group = Array.from({ length: size }, (_, i) => i);
    const held = [...degree];
    let moved = false;
    for (let pass = 0, again = true; again && pass < 20; pass++) {
      again = false;
      for (let i = 0; i < size; i++) {
        const to = new Map<number, number>([[group[i], 0]]);
        for (const [j, w] of near[i]) to.set(group[j], (to.get(group[j]) ?? 0) + w);
        held[group[i]] -= degree[i];
        const gain = (g: number, w: number) => w - (resolution * degree[i] * held[g]) / total;
        let best = group[i];
        let most = gain(best, to.get(best)!);
        for (const [g, w] of to)
          if (gain(g, w) > most + 1e-9) {
            best = g;
            most = gain(g, w);
          }
        held[best] += degree[i];
        if (best !== group[i]) {
          group[i] = best;
          again = moved = true;
        }
      }
    }
    if (!moved) return of;
    const order = new Map([...new Set(group)].map((g, i) => [g, i]));
    const compact = group.map((g) => order.get(g)!);
    of = of.map((g) => compact[g]);
    level = merged(level, compact);
    size = order.size;
  }
}

/** Lays out one country: places push each other apart and links pull, cooling as it goes, then any two still closer
 *  than one step are pushed apart. Returns positions around the middle of the country. */
export function settle(n: number, links: Link[]): Point[] {
  const at = Array.from({ length: n }, (_, i) => {
    const r = Math.sqrt(i + 0.5);
    return { x: r * Math.cos(i * 2.399963), y: r * Math.sin(i * 2.399963) };
  });
  const rounds = n > 1 ? Math.max(30, Math.min(160, Math.round(60_000 / n))) : 0;
  for (let round = 0; round < rounds; round++) {
    const heat = (Math.sqrt(n) / 6) * (1 - round / rounds) + 0.02;
    const push = at.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const dx = at[i].x - at[j].x;
        const dy = at[i].y - at[j].y;
        const f = 0.9 / (dx * dx + dy * dy + 0.01);
        push[i].x += dx * f;
        push[i].y += dy * f;
        push[j].x -= dx * f;
        push[j].y -= dy * f;
      }
    for (const [a, b, w] of links) {
      const dx = at[a].x - at[b].x;
      const dy = at[a].y - at[b].y;
      const f = 0.25 * (0.4 + Math.min(1, w)) * Math.hypot(dx, dy);
      push[a].x -= dx * f;
      push[a].y -= dy * f;
      push[b].x += dx * f;
      push[b].y += dy * f;
    }
    at.forEach((p, i) => {
      const fx = push[i].x - p.x * 0.35; // a pull to the middle keeps loose ends in the country
      const fy = push[i].y - p.y * 0.35;
      const step = Math.min(heat, Math.hypot(fx, fy)) / (Math.hypot(fx, fy) || 1);
      p.x += fx * step;
      p.y += fy * step;
    });
  }
  for (let round = 0; round < 40; round++) {
    const grid = new Grid(at, 1);
    at.forEach((p, i) => {
      for (const j of grid.near(p.x, p.y)) {
        if (j <= i) continue;
        const dx = at[j].x - p.x || 0.01;
        const dy = at[j].y - p.y;
        const d = Math.hypot(dx, dy);
        if (d >= 1) continue;
        const half = (1 - d) / 2 / d;
        p.x -= dx * half;
        p.y -= dy * half;
        at[j].x += dx * half;
        at[j].y += dy * half;
      }
    });
  }
  const mx = at.reduce((s, p) => s + p.x, 0) / (n || 1);
  const my = at.reduce((s, p) => s + p.y, 0) / (n || 1);
  return at.map((p) => ({ x: p.x - mx, y: p.y - my }));
}

/** Points in square cells, so "what is near here" looks at nine cells and not at every point. */
export class Grid {
  private readonly cells = new Map<string, number[]>();
  constructor(
    at: Point[],
    private readonly cell: number,
  ) {
    at.forEach((p, i) => {
      const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
      const held = this.cells.get(key);
      if (held) held.push(i);
      else this.cells.set(key, [i]);
    });
  }
  near(x: number, y: number): number[] {
    const out: number[] = [];
    const [cx, cy] = [Math.floor(x / this.cell), Math.floor(y / this.cell)];
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cy - 1; j <= cy + 1; j++) for (const p of this.cells.get(`${i},${j}`) ?? []) out.push(p);
    return out;
  }
}

/** Places circles so none overlap, in the order given (largest first reads best). Each starts beside those it is
 *  linked to, or in the middle, and spirals out to the first free spot. */
export function pack(radii: number[], links: Link[], gap: number): Point[] {
  const at: (Point | undefined)[] = radii.map(() => undefined);
  const near: [number, number][][] = radii.map(() => []);
  for (const [a, b, w] of links) {
    near[a].push([b, w]);
    near[b].push([a, w]);
  }
  // Each circle is listed in every square it touches, so a small one is compared only with what is really beside it.
  const CELL = 6;
  const taken = new Map<string, number[]>();
  const squares = (x: number, y: number, r: number, visit: (key: string) => boolean) => {
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++)
        if (!visit(`${i},${j}`)) return false;
    return true;
  };
  const free = (x: number, y: number, r: number) =>
    squares(x, y, r + gap, (key) =>
      (taken.get(key) ?? []).every((o) => Math.hypot(at[o]!.x - x, at[o]!.y - y) >= radii[o] + r + gap),
    );
  let reached = 0; // the middle is full this far out, for circles of about `fitting`; a much smaller one looks again
  let fitting = Infinity;
  radii.forEach((r, i) => {
    const known = near[i].filter(([j]) => at[j]);
    const sum = known.reduce((s, [, w]) => s + w, 0);
    const sx = known.reduce((s, [j, w]) => s + at[j]!.x * w, 0) / (sum || 1);
    const sy = known.reduce((s, [j, w]) => s + at[j]!.y * w, 0) / (sum || 1);
    if (r < fitting * 0.6) [reached, fitting] = [0, r];
    const step = Math.max(0.6, r / 2);
    let d = sum || i < 60 ? 0 : reached; // the largest always look from the middle, to sit close together
    let turn = noise(i) * 2 * Math.PI;
    for (;;) {
      const [x, y] = [sx + d * Math.cos(turn) * 1.35, sy + d * Math.sin(turn)]; // wider than tall, like the screen
      if (free(x, y, r)) {
        at[i] = { x, y };
        if (!sum) reached = d;
        squares(x, y, r, (key) => Boolean(taken.set(key, [...(taken.get(key) ?? []), i])));
        return;
      }
      const angle = step / Math.max(step, d);
      turn += angle;
      d += (step * angle) / (2 * Math.PI);
    }
  });
  return at as Point[];
}

/** The tags that set a country apart: common in it, and less common elsewhere. */
export function telling(places: number[], tags: string[][], everywhere: Map<string, number>, most = 6): string[] {
  const here = new Map<string, number>();
  for (const p of places) for (const t of new Set(tags[p])) here.set(t, (here.get(t) ?? 0) + 1);
  const score = ([t, n]: [string, number]) => (n / places.length) * Math.log(1 + (n / everywhere.get(t)!) * 20);
  return [...here]
    .sort((a, b) => score(b) - score(a) || a[0].localeCompare(b[0]))
    .slice(0, most)
    .map(([t]) => t);
}

/** The whole map of code. Places joined to nothing, and groups under `smallest`, are left in the sea: `left` says how
 *  many. `direct` gives the links when they are known (imports and calls) and need not be worked out. */
export function codeMap(all: Place[], resolution = 1, direct?: Link[], smallest = 5): CodeMap & { left: number } {
  const every = direct ?? similarityLinks(all.map((p) => p.tags));
  const group = communities(all.length, every, resolution);
  const members = new Map<number, number[]>();
  group.forEach((g, i) => {
    const held = members.get(g);
    if (held) held.push(i);
    else members.set(g, [i]);
  });
  const kept = [...members.values()].filter((m) => m.length >= smallest).sort((a, b) => b.length - a.length);

  const now = new Map<number, number>();
  const places: Place[] = [];
  const countryOf: number[] = [];
  kept.forEach((m, c) => {
    for (const i of m) {
      now.set(i, places.length);
      places.push(all[i]);
      countryOf.push(c);
    }
  });
  const links = every
    .filter(([a, b]) => now.has(a) && now.has(b))
    .map(([a, b, w]): Link => [now.get(a)!, now.get(b)!, w]);
  const inside: Link[][] = kept.map(() => []);
  const start = kept.map((_, c) => countryOf.indexOf(c));
  for (const [a, b, w] of links) {
    const c = countryOf[a];
    if (c === countryOf[b]) inside[c].push([a - start[c], b - start[c], w]);
  }
  const local = kept.map((m, c) => settle(m.length, inside[c]));
  const radii = local.map((ps) => Math.max(...ps.map((p) => Math.hypot(p.x, p.y))) + 1);
  const between = merged(links, countryOf).filter(([a, b]) => a !== b);
  const centres = pack(radii, between, 2.5);

  const tags = places.map((p) => p.tags);
  const everywhere = new Map<string, number>();
  for (const t of tags) for (const one of new Set(t)) everywhere.set(one, (everywhere.get(one) ?? 0) + 1);
  const countries = kept.map((m, c): Country => {
    const mine = m.map((_, i) => start[c] + i);
    const known = telling(mine, tags, everywhere);
    return { tags: known, label: known.slice(0, 2).join(' · '), places: mine, r: radii[c], ...centres[c] };
  });
  const at = places.map((_, i) => {
    const c = countryOf[i];
    const p = local[c][i - start[c]];
    return { x: p.x + centres[c].x, y: p.y + centres[c].y };
  });
  return { places, links, at, countryOf, countries, left: all.length - places.length };
}

// ------------------------------------------------------------------------------------------- the atlas of models

/** One row of the snapshot: name, downloads, likes, task, relation to its bases, and the bases' positions. */
export type ModelRow = [string, number | null, number | null, number, number, number[]];
export interface Atlas {
  at: Point[];
  /** The model each was made from (-1 for none): the first base named, when there are several. */
  parent: number[];
  children: number[][];
  /** Bases beyond the first, which a merge has. Drawn as arcs, because they cross between families. */
  others: [number, number][];
  /** The first ancestor of each model, and how many models descend from each. */
  root: number[];
  family: number[];
  /** The models with no known base, largest family first. */
  roots: number[];
}

/** Family trees laid out as dandelions: what has no models of its own fans out in rings around its base, and each
 *  child with a family of its own is a smaller dandelion beside it. */
export function atlasOf(rows: ModelRow[]): Atlas {
  const parent = rows.map((r) => r[5][0] ?? -1);
  // Authors state the base, so two models can each name the other. Following a chain back to its start breaks the loop.
  const state = new Uint8Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const path: number[] = [];
    let at = i;
    while (at >= 0 && !state[at]) {
      state[at] = 1;
      path.push(at);
      at = parent[at];
    }
    if (at >= 0 && state[at] === 1) parent[path[path.length - 1]] = -1;
    for (const p of path) state[p] = 2;
  }
  const children: number[][] = rows.map(() => []);
  parent.forEach((p, i) => p >= 0 && children[p].push(i));

  // Parents before children, so the reverse order has every child's size ready before its parent needs it.
  const order = parent.flatMap((p, i) => (p < 0 ? [i] : []));
  const roots = order.length;
  for (let k = 0; k < order.length; k++) order.push(...children[order[k]]);
  const root = rows.map((_, i) => i);
  for (const i of order.slice(roots)) root[i] = root[parent[i]];

  const radius = rows.map(() => 0.5);
  const family = rows.map(() => 0);
  const offset: Point[] = rows.map(() => ({ x: 0, y: 0 }));
  const centre: Point[] = rows.map(() => ({ x: 0, y: 0 })); // of a family's circle, from its base
  for (const i of [...order].reverse()) {
    if (!children[i].length) continue;
    const leaves = children[i].filter((c) => !children[c].length);
    const branches = children[i].filter((c) => children[c].length).sort((a, b) => radius[b] - radius[a] || a - b);
    const hollow = leaves.length ? 3 + leaves.length / 14 : 0; // a clear middle, so the base and its spokes show
    leaves.forEach((c, k) => {
      const r = Math.sqrt(hollow + k + 1) * 0.62;
      offset[c] = { x: r * Math.cos(k * 2.399963), y: r * Math.sin(k * 2.399963) };
    });
    const core = leaves.length ? Math.sqrt(hollow + leaves.length) * 0.62 + 0.5 : 0.8;
    const spots = pack(
      [core, ...branches.map((c) => radius[c])],
      branches.map((_, k): Link => [0, k + 1, 1]),
      0.5,
    );
    const around = (o: number) =>
      Math.max(
        ...spots.map((p, k) => Math.hypot(p.x - spots[o].x, p.y - spots[o].y) + (k ? radius[branches[k - 1]] : core)),
      );
    // A base with one very large child fits a smaller circle drawn round that child than round itself.
    const middle = branches.length && around(1) < around(0) ? 1 : 0;
    centre[i] = { x: spots[middle].x - spots[0].x, y: spots[middle].y - spots[0].y };
    radius[i] = around(middle);
    branches.forEach(
      (c, k) =>
        (offset[c] = { x: spots[k + 1].x - spots[0].x - centre[c].x, y: spots[k + 1].y - spots[0].y - centre[c].y }),
    );
    family[i] = children[i].reduce((s, c) => s + 1 + family[c], 0);
  }

  const others = rows.flatMap((r, i) => r[5].slice(1).map((b): [number, number] => [b, i]));
  const trees = order.slice(0, roots).sort((a, b) => radius[b] - radius[a] || a - b);
  const rank = new Map(trees.map((t, i) => [t, i]));
  const ties = others.map(([b, i]): Link => [rank.get(root[b])!, rank.get(root[i])!, 1]).filter(([a, b]) => a !== b);
  const centres = pack(
    trees.map((t) => radius[t]),
    ties,
    1.2,
  );
  const at: Point[] = rows.map(() => ({ x: 0, y: 0 }));
  for (const i of order) {
    const from = parent[i] < 0 ? centres[rank.get(i)!] : at[parent[i]];
    const move = parent[i] < 0 ? { x: -centre[i].x, y: -centre[i].y } : offset[i];
    at[i] = { x: from.x + move.x, y: from.y + move.y };
  }
  return {
    at,
    parent,
    children,
    others,
    root,
    family,
    roots: [...trees].sort((a, b) => family[b] - family[a] || a - b),
  };
}

/** A model's ancestors, nearest first. */
export function lineage(atlas: Atlas, i: number): number[] {
  const out: number[] = [];
  for (let p = atlas.parent[i]; p >= 0; p = atlas.parent[p]) out.push(p);
  return out;
}

/** Positions whose name contains the words typed, the heaviest first. */
export function search(names: string[], weight: (i: number) => number, typed: string, most = 8): number[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return names
    .flatMap((n, i) => (words.every((w) => n.toLowerCase().includes(w)) ? [i] : []))
    .sort((a, b) => weight(b) - weight(a))
    .slice(0, most);
}

// ------------------------------------------------------------------------------------------- where the data comes from

/** One repository in the snapshot: name, stars, language, topics, description. */
export type RepoRow = [string, number, string, string[], string];

export const repoPlaces = (rows: RepoRow[]): Place[] =>
  rows.map(([name, weight, language, tags, about]) => ({
    name,
    weight,
    tags,
    about: [language, about].filter(Boolean).join(': '),
    url: `https://github.com/${name}`,
  }));

/** Whether a repository is about Software 3.0: programs that are prompts, and the agents and tools around them. */
export const isPrompted = (tags: string[]): boolean =>
  tags.some((t) =>
    /^(llms?|large-language-models?|prompts?|prompt-.*|chatgpt.*|gpt(-.*)?|openai(-.*)?|claude.*|gemini(-.*)?|ai-agents?|agentic.*|rag|langchain|mcp(-.*)?|generative-ai|genai|copilot|vibe-coding)$/.test(
      t,
    ),
  );

const PLAIN = new Set(
  'src app test tests index init py ts tsx js jsx mjs cjs page pages frontend backend api service services engine css lib core examples'.split(
    ' ',
  ),
);
/** The telling words of a file's path: "pages/voice-agent/useVoiceAgent.ts" gives voice, agent and use. */
export const pathWords = (path: string): string[] => [
  ...new Set(
    path
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 1 && !PLAIN.has(w)),
  ),
];

/** This lab's files and how they use each other, from the code graph: links here are imports and calls, not a guess. */
export function filePlaces(graph: {
  nodes: { id: string; kind: string; file: string; lines?: number }[];
  edges: { s: string; t: string; kind: string }[];
}): { places: Place[]; links: Link[] } {
  const files = graph.nodes.filter((n) => n.kind === 'file');
  const index = new Map(files.map((f, i) => [f.file, i]));
  const fileOf = new Map(graph.nodes.filter((n) => n.kind !== 'folder').map((n) => [n.id, index.get(n.file)]));
  const uses: Link[] = [];
  for (const e of graph.edges) {
    const [a, b] = [fileOf.get(e.s), fileOf.get(e.t)];
    if (e.kind !== 'contains' && a !== undefined && b !== undefined && a !== b) uses.push([a, b, 1]);
  }
  return {
    places: files.map((f) => ({
      name: f.file,
      weight: f.lines ?? 0,
      tags: pathWords(f.file),
      about: `${f.lines ?? 0} lines`,
    })),
    links: merged(
      uses,
      files.map((_, i) => i),
    ),
  };
}
