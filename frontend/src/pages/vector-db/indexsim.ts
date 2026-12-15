/* How the vector indexes search, worked out on a few dozen points in two dimensions so every step can be drawn:
   HNSW's layered greedy walk, IVFFlat's clusters and probes, and the two ways a search meets a filter. The same
   rules as the real indexes, on a scale the eye can follow; IndexAnimation draws the steps this returns. */

import { Site } from '@/lib/site';

export type Point = { id: number; x: number; y: number; region: 'UK' | 'EU' | 'US' };
export type Step = { at: number; looked: number[]; note: string; layer?: number };

const REGIONS: Point['region'][] = ['UK', 'EU', 'US'];

/** A repeatable random number generator, so a seed always gives the same picture: the lab's shared mulberry32. */
export const random = (seed: number): (() => number) => Site.mulberry32(seed);

/** n points in the unit square, kept a little apart so the drawing stays readable. */
export function points(seed: number, n: number): Point[] {
  const next = random(seed);
  const out: Point[] = [];
  for (let tries = 0; out.length < n && tries < n * 200; tries++) {
    const p = { x: 0.05 + next() * 0.9, y: 0.08 + next() * 0.84 };
    if (out.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 0.07))
      out.push({ id: out.length, ...p, region: REGIONS[Math.floor(next() * 3)] });
  }
  return out;
}

export const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** The ids of every point, nearest to `q` first: what an exact search (no index) works out by comparing them all. */
export const exact = (pts: Point[], q: { x: number; y: number }) =>
  [...pts].sort((a, b) => distance(a, q) - distance(b, q)).map((p) => p.id);

// ----- HNSW -----

export type Hnsw = { layers: number[][]; links: Map<string, number[]>; entry: number };
const key = (layer: number, id: number) => `${layer}:${id}`;

/** A small HNSW graph: every point on layer 0, about one in four on layer 1, a few on layer 2, each linked to its
    `m` nearest on that layer (both ways, as the real index keeps links in both directions). */
export function buildHnsw(pts: Point[], seed: number, m = 3): Hnsw {
  const next = random(seed + 1);
  const level = pts.map(() => (next() < 0.25 ? (next() < 0.3 ? 2 : 1) : 0));
  const top = pts.reduce((best, p) => (level[p.id] > level[best] ? p.id : best), 0);
  level[top] = 2;
  const layers = [0, 1, 2].map((l) => pts.filter((p) => level[p.id] >= l).map((p) => p.id));
  const links = new Map<string, number[]>();
  layers.forEach((ids, l) => {
    for (const id of ids) {
      const near = ids
        .filter((o) => o !== id)
        .sort((a, b) => distance(pts[a], pts[id]) - distance(pts[b], pts[id]))
        .slice(0, m);
      for (const o of near) {
        links.set(key(l, id), [...new Set([...(links.get(key(l, id)) ?? []), o])]);
        links.set(key(l, o), [...new Set([...(links.get(key(l, o)) ?? []), id])]);
      }
    }
  });
  return { layers, links, entry: top };
}

/** HNSW's search: on each layer from the top, move to whichever linked point is nearer the query until none is,
    then go down a layer from there. Each step records the point it stands on and the neighbours it compared. */
export function searchHnsw(pts: Point[], g: Hnsw, q: { x: number; y: number }): { steps: Step[]; found: number } {
  const steps: Step[] = [];
  let at = g.entry;
  for (let layer = 2; layer >= 0; layer--) {
    steps.push({
      at,
      looked: [],
      layer,
      note:
        layer === 2 ? 'Start at the entry point, on the top layer.' : `Go down to layer ${layer} from the same point.`,
    });
    for (;;) {
      const near = g.links.get(key(layer, at)) ?? [];
      const best = near.reduce((b, o) => (distance(pts[o], q) < distance(pts[b], q) ? o : b), at);
      steps.push({
        at: best,
        looked: near,
        layer,
        note:
          best === at
            ? `No neighbour on layer ${layer} is nearer: this is the closest point here.`
            : `Compare ${near.length} neighbours; move to the nearest of them.`,
      });
      if (best === at) break;
      at = best;
    }
  }
  return { steps, found: at };
}

// ----- IVFFlat -----

export type Ivf = { centres: { x: number; y: number }[]; list: number[] };

/** IVFFlat's training: k-means puts each point in the list of its nearest centre. */
export function buildIvf(pts: Point[], k: number, seed: number, rounds = 8): Ivf {
  const next = random(seed + 2);
  // k different points to start from: two centres on one point would leave one of them an empty list for good.
  const start = new Set<number>();
  while (start.size < Math.min(k, pts.length)) start.add(Math.floor(next() * pts.length));
  let centres = [...start].map((i) => ({ x: pts[i].x, y: pts[i].y }));
  let list = pts.map(() => 0);
  for (let r = 0; r < rounds; r++) {
    list = pts.map((p) => centres.reduce((b, c, i) => (distance(p, c) < distance(p, centres[b]) ? i : b), 0));
    centres = centres.map((c, i) => {
      const mine = pts.filter((_, j) => list[j] === i);
      return mine.length
        ? { x: mine.reduce((s, p) => s + p.x, 0) / mine.length, y: mine.reduce((s, p) => s + p.y, 0) / mine.length }
        : c;
    });
  }
  return { centres, list };
}

/** IVFFlat's search: rank the centres by distance, read only the `probes` nearest lists, and take the nearest point
    in them. With too few probes the true nearest can sit in a list it never read. */
export function searchIvf(pts: Point[], ivf: Ivf, q: { x: number; y: number }, probes: number) {
  const order = ivf.centres.map((_, i) => i).sort((a, b) => distance(ivf.centres[a], q) - distance(ivf.centres[b], q));
  const read = order.slice(0, probes);
  const scanned = pts.filter((p) => read.includes(ivf.list[p.id])).map((p) => p.id);
  // Lists read can hold no points at all (a centre that won none): then nothing is found, which is a miss.
  const found = scanned.length
    ? scanned.reduce((b, id) => (distance(pts[id], q) < distance(pts[b], q) ? id : b), scanned[0])
    : -1;
  return { read, scanned, found, missed: found !== exact(pts, q)[0] };
}

// ----- Filters -----

/** The two plans for "nearest k in one region". Ranking first walks points nearest first and skips the others, so it
    stops after k matches; filtering first keeps the region's points (from a B-tree) and sorts only those. */
export function filtered(pts: Point[], q: { x: number; y: number }, region: Point['region'], k: number) {
  const order = exact(pts, q);
  const rankFirst: { id: number; kept: boolean }[] = [];
  for (const id of order) {
    if (rankFirst.filter((r) => r.kept).length === k) break;
    rankFirst.push({ id, kept: pts[id].region === region });
  }
  const inRegion = pts.filter((p) => p.region === region).map((p) => p.id);
  const filterFirst = order.filter((id) => inRegion.includes(id)).slice(0, k);
  return { rankFirst, inRegion, filterFirst };
}
