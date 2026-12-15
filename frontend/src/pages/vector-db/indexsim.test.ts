import { describe, expect, it } from 'vitest';
import { buildHnsw, buildIvf, distance, exact, filtered, points, random, searchHnsw, searchIvf } from './indexsim';

const pts = points(7, 40);
const q = { x: 0.6, y: 0.4 };

describe('the index simulations', () => {
  it('makes the same readable picture from the same seed', () => {
    expect(points(7, 40)).toEqual(pts);
    expect(pts).toHaveLength(40);
    for (const a of pts) for (const b of pts) if (a !== b) expect(distance(a, b)).toBeGreaterThan(0.07);
    const r = random(1);
    expect([r(), r()]).not.toEqual([r(), r()]);
  });

  it('works out an exact search by comparing every point', () => {
    const order = exact(pts, q);
    expect(order).toHaveLength(40);
    for (let i = 1; i < order.length; i++)
      expect(distance(pts[order[i - 1]], q)).toBeLessThanOrEqual(distance(pts[order[i]], q));
  });

  it('walks HNSW down its layers to a near neighbour, comparing far fewer points than all of them', () => {
    const g = buildHnsw(pts, 7);
    expect(g.layers[0]).toHaveLength(40);
    expect(g.layers[2].length).toBeLessThan(g.layers[1].length);
    expect(g.layers[2]).toContain(g.entry);
    for (const [k, near] of g.links)
      for (const o of near) expect(g.links.get(`${k.split(':')[0]}:${o}`)).toContain(Number(k.split(':')[1]));
    for (const seed of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const question = { x: seed, y: 1 - seed };
      const { steps, found } = searchHnsw(pts, g, question);
      expect(steps[0]).toMatchObject({ at: g.entry, layer: 2 });
      expect(steps.at(-1)).toMatchObject({ layer: 0, at: found });
      expect(steps.at(-1)!.note).toMatch(/No neighbour/);
      expect(exact(pts, question).slice(0, 4)).toContain(found); // approximate, but close
      expect(new Set(steps.flatMap((s) => s.looked)).size).toBeLessThan(40);
    }
  });

  it('reads only the nearest IVFFlat lists, and can miss the true nearest with too few probes', () => {
    const ivf = buildIvf(pts, 5, 7);
    expect(new Set(ivf.list)).toEqual(new Set([0, 1, 2, 3, 4]));
    const all = searchIvf(pts, ivf, q, 5);
    expect(all.missed).toBe(false);
    expect(all.scanned).toHaveLength(40);
    const one = searchIvf(pts, ivf, q, 1);
    expect(one.read).toHaveLength(1);
    expect(one.scanned.length).toBeLessThan(40);
    const misses = Array.from({ length: 30 }, (_, i) =>
      searchIvf(pts, ivf, { x: (i % 6) / 6 + 0.05, y: Math.floor(i / 6) / 5 + 0.05 }, 1),
    );
    expect(misses.some((m) => m.missed)).toBe(true); // somewhere a single probe reads the wrong list
    const same = [0, 1, 2].map((id) => ({ id, x: 0.5, y: 0.5, region: 'UK' as const }));
    const crowded = buildIvf(same, 3, 1); // every point on one spot: two lists stay empty, their centres stay put
    expect(crowded.list).toEqual([0, 0, 0]);
    expect(crowded.centres).toHaveLength(3);
    // Found in review: a probed list with no points used to crash the drawing. Nothing found is a miss.
    const empty = searchIvf(
      pts,
      {
        centres: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        list: pts.map(() => 0),
      },
      { x: 0.95, y: 0.95 },
      1,
    );
    expect(empty).toMatchObject({ read: [1], scanned: [], found: -1, missed: true });
  });

  it('finds the same filtered answers ranking first or filtering first', () => {
    const f = filtered(pts, q, 'UK', 3);
    expect(f.rankFirst.filter((r) => r.kept).map((r) => r.id)).toEqual(f.filterFirst);
    expect(f.rankFirst.at(-1)!.kept).toBe(true); // it stops at the third match
    expect(f.inRegion.every((id) => pts[id].region === 'UK')).toBe(true);
    expect(f.filterFirst).toEqual(
      exact(pts, q)
        .filter((id) => pts[id].region === 'UK')
        .slice(0, 3),
    );
  });
});
