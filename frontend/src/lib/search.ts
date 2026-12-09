/** The words of a search box's query: lower case, split on spaces, empty ones dropped. */
export function queryWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Whether every word appears somewhere in the text, in any order. `text` must already be lower case. */
export function hasAll(text: string, words: string[]): boolean {
  return words.every((w) => text.includes(w));
}
