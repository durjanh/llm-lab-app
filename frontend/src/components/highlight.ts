import { escapeHtml } from '@/lib/format';
/* Light syntax highlighting for code samples written as plain text: strings, comments and Python keywords, as the
   spans the lab's code blocks already colour (.s, .c, .k). The result is escaped HTML for CodeBlock. */

const KEYWORDS = new Set([
  'and',
  'as',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'elif',
  'else',
  'except',
  'False',
  'for',
  'from',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'None',
  'not',
  'or',
  'raise',
  'return',
  'True',
  'try',
  'while',
  'with',
]);

// One-line strings, comments and words. Python also has triple-quoted strings (docstrings over several lines), tried
// first there; only there, as in shell or JSON a run of quotes is not a string that may span lines.
const TOKEN = /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(#[^\n]*)|\b([A-Za-z_]+)\b/g;
const PYTHON_TOKEN =
  /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(#[^\n]*)|\b([A-Za-z_]+)\b/g;

/** Highlighted HTML for a code sample. Keywords are marked only in Python. */
export function highlight(source: string, language: 'python' | 'shell' | 'json' = 'python'): string {
  let out = '';
  let last = 0;
  for (const m of source.matchAll(language === 'python' ? PYTHON_TOKEN : TOKEN)) {
    out += escapeHtml(source.slice(last, m.index));
    if (m[1]) out += `<span class="s">${escapeHtml(m[1])}</span>`;
    else if (m[2]) out += `<span class="c">${escapeHtml(m[2])}</span>`;
    else out += language === 'python' && KEYWORDS.has(m[3]) ? `<span class="k">${m[3]}</span>` : m[3];
    last = (m.index ?? 0) + m[0].length;
  }
  return out + escapeHtml(source.slice(last));
}
