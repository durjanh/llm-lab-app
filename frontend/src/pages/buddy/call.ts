/**
 * The words of a reply as sentences to speak one by one, so the first is heard while the next is being made. Markdown
 * marks and web addresses are dropped, because read aloud they are noise; a link keeps its words.
 */
export function spokenSentences(text: string): string[] {
  const plain = text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [words](address) -> words
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(?:#+|>|[-*]\s)\s*/gm, '') // headings, quotes and list marks at the start of a line
    .replace(/\*\*|__|[*`|]/g, '') // bold, italics, code and table marks; an underscore inside a word stays
    .replace(/\s+/g, ' ')
    .trim();
  // A sentence ends at . ! or ? followed by a space or the end, so £21,247.80 and 3.5% stay whole.
  return plain
    .split(/(?<=[.!?]["')\]]?)\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
