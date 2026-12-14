import { describe, expect, it } from 'vitest';
import { highlight } from './highlight';

describe('highlight', () => {
  it('marks a docstring over several lines as one string, so the words inside are not keywords', () => {
    const html = highlight('"""Returns the total.\n\nfor each item in the list."""\nreturn x');
    expect(html).toBe(
      '<span class="s">"""Returns the total.\n\nfor each item in the list."""</span>\n' +
        '<span class="k">return</span> x',
    );
    expect(highlight("r'''a\nif b'''")).toBe(`r<span class="s">'''a\nif b'''</span>`);
  });

  it('still marks one-line strings, comments and keywords', () => {
    expect(highlight('x = "a"  # note\nif x:')).toBe(
      'x = <span class="s">"a"</span>  <span class="c"># note</span>\n<span class="k">if</span> x:',
    );
  });

  it('treats triple quotes as one string only in Python, not in shell', () => {
    expect(highlight("echo ''' and\nls", 'shell')).toBe(`echo <span class="s">''</span>' and\nls`);
  });
});
