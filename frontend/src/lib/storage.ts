/* Choices a page remembers in this browser. Private browsing, a full store or a blocked site makes localStorage throw;
   these never do, so a choice that cannot be kept lasts for the visit and the page carries on. */

/** The value kept under `key`, or null when there is none or it cannot be read. */
export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `value` under `key`; false when the browser would not keep it. */
export function keep(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Removes what is kept under `key`, if anything. */
export function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing could have been kept */
  }
}
