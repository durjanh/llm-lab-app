import { vi } from 'vitest';

/* A stand-in for lib/embedder in tests: words hashed into a small normalised vector, so texts that share words are
   close, with the real model's habit of reading only the first `limit` words. Load and embed can be held back or made
   to fail, to test double clicks, unmounting and errors. */

export function fakeEmbedder(start = 400) {
  let limit = start;
  let ready = false;
  let failWith: Error | null = null;
  let hold: Promise<void> | null = null;
  const vector = (text: string) => {
    const v = new Array(64).fill(0);
    for (const w of text
      .toLowerCase()
      .match(/[a-z0-9£]+/g)
      ?.slice(0, limit) ?? []) {
      let h = 0;
      for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 64;
      v[h] += 1;
    }
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  };
  const Embedder = {
    sizeMB: 23,
    dims: 64,
    isReady: () => ready,
    load: vi.fn(async () => {
      if (hold) await hold;
      ready = true;
    }),
    embed: vi.fn(async (texts: string[]) => {
      if (hold) await hold;
      if (failWith) throw failWith;
      return texts.map(vector);
    }),
    cosine: (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0),
  };
  return {
    Embedder,
    setReady: (r: boolean) => void (ready = r),
    setLimit: (n: number) => void (limit = n),
    fail: (e: Error | null) => void (failWith = e),
    /** Holds load and embed until the returned function is called. */
    pause: () => {
      let release = () => {};
      hold = new Promise<void>((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
  };
}
