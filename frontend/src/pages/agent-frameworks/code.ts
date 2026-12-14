/* Every script in examples/sdks/<folder>/, as text, in one chunk the page loads on the first search: one request for
   the whole set, rather than one per file. Browsing loads only the file it shows (catalog.loadFile). The extra query
   makes these modules of their own: with the same ids as catalog's, the bundler would share them, and this chunk
   would become a list of imports of every per-file chunk, one request each again. */
export const FILES = import.meta.glob<string>('../../../../examples/sdks/*/*.py', {
  query: '?raw&bundle',
  import: 'default',
  eager: true,
});
