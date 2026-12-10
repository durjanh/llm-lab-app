import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe('the tab icon', () => {
  // Without a real file the static host answers /favicon.ico with the app's HTML, and the tab shows no icon.
  it('is linked from the page, and each linked file is in public/ as the image it claims to be', () => {
    const html = readFileSync(at('index.html'), 'utf8');
    const links = [...html.matchAll(/<link rel="(?:alternate )?(?:icon|apple-touch-icon)" href="\/([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(links).toEqual(['favicon.svg', 'favicon-32x32.png', 'favicon.ico', 'apple-touch-icon.png']);
    for (const name of links) {
      const bytes = readFileSync(at(`public/${name}`));
      if (name.endsWith('.png')) expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      if (name.endsWith('.ico')) expect([...bytes.subarray(0, 4)]).toEqual([0, 0, 1, 0]);
      if (name.endsWith('.svg')) expect(bytes.toString('utf8')).toMatch(/^<svg [^>]*viewBox="0 0 64 64"/);
    }
  });
});
