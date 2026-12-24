/* Choices a page remembers in this browser, or only for this visit (until the browser tab closes). Private browsing, a
   full store or a blocked site makes the browser's storage throw; these never do, so a choice that cannot be kept is
   forgotten with the page and everything else carries on. */

type Lasts = 'always' | 'visit';
const store = (lasts: Lasts) => (lasts === 'visit' ? sessionStorage : localStorage); // reading either can throw too

/** The value kept under `key`, or null when there is none or it cannot be read. */
export function recall(key: string, lasts: Lasts = 'always'): string | null {
  try {
    return store(lasts).getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `value` under `key`; false when the browser would not keep it. */
export function keep(key: string, value: string, lasts: Lasts = 'always'): boolean {
  try {
    store(lasts).setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Removes what is kept under `key`, if anything. */
export function forget(key: string, lasts: Lasts = 'always'): void {
  try {
    store(lasts).removeItem(key);
  } catch {
    /* nothing could have been kept */
  }
}
