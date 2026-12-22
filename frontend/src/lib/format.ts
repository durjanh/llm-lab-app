/** Dollars per million tokens, as the backend's status reports them (python/common.py is the one price list). */
export interface Price {
  input: number;
  output: number;
  cache_read: number;
}

/** A whole number with thousands separators, in British style. */
export const n0 = (x: number) => Math.round(x).toLocaleString('en-GB');

/** A share from 0 to 1 as a whole percentage, or a dash when there is none yet. */
export const pct = (x: number | null | undefined): string => (x == null ? '—' : `${Math.round(x * 100)}%`);

/** A size in bytes, in the largest unit that fits: "5 KB", "3.0 MB", "2.0 GB". */
export const fileSize = (bytes: number) =>
  bytes >= 2 ** 30
    ? `${(bytes / 2 ** 30).toFixed(1)} GB`
    : bytes >= 2 ** 20
      ? `${(bytes / 2 ** 20).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** A size in decimal units, as model and memory sizes are usually quoted: "328 KB", "4.2 MB", "288 MB", "42.9 GB". */
export const bytesSI = (bytes: number) =>
  bytes >= 999.5e6 // what would round up to "1000 MB"
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : bytes >= 999.5e3
      ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`
      : `${Math.max(1, Math.round(bytes / 1e3))} KB`;

/** Dollars: four decimal places under ten cents, where single calls land, two above. */
export const usd = (v: number) => `$${v < 0.1 ? v.toFixed(4) : v.toFixed(2)}`;

/** Text made safe to put inside HTML or XML: the three characters that would start or break markup are escaped. */
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The text to show for a caught error, whatever was thrown. */
export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
