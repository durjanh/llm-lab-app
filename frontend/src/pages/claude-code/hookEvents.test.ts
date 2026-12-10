import { describe, expect, it } from 'vitest';
import { EVENT_BY_NAME, HOOK_EVENTS, eventHtml, lifecycleSvg } from './hookEvents';

describe('the hook lifecycle chart', () => {
  it('draws every box, lights the named events and dims the rest', () => {
    const svg = lifecycleSvg(['PreToolUse']);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('data-ev="PreToolUse"');
    expect(svg).toMatch(/hl-node hl-\w+ on/);
    expect(svg).toContain(' dim');
    expect(svg).toContain('The Claude Code hook lifecycle: 33 events');
  });

  it('draws nothing dimmed when no event is lit, and gives each chart its own ids', () => {
    const one = lifecycleSvg();
    expect(one).not.toContain(' dim"');
    expect(lifecycleSvg().match(/id="(hl\d+)-t"/)![1]).not.toBe(one.match(/id="(hl\d+)-t"/)![1]);
  });

  it('escapes the title and the labels of the events', () => {
    const svg = lifecycleSvg([], { title: 'Hooks <a> & b' });
    expect(svg).toContain('Hooks &lt;a&gt; &amp; b');
    expect(svg).not.toContain('Hooks <a>');
  });
});

describe('the event details', () => {
  it('shows what an event matches, takes and can decide, as a table', () => {
    const e = HOOK_EVENTS[0];
    const html = eventHtml(e.name);
    expect(html).toContain(`<code>${e.name}</code>`);
    expect(html).toContain('<th>Matcher</th>');
    expect(html).toContain('<th>Exit code 2</th>');
  });

  it('escapes markup in the facts and says nothing for an unknown event', () => {
    const e = HOOK_EVENTS[0];
    const old = e.when;
    e.when = 'a <b> & c';
    try {
      expect(eventHtml(e.name)).toContain('<p>a &lt;b&gt; &amp; c</p>');
    } finally {
      e.when = old;
    }
    expect(EVENT_BY_NAME['Nope']).toBeUndefined();
    expect(eventHtml('Nope')).toBe('');
  });
});
