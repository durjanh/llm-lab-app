import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import IndexPage from './IndexPage';

describe('the home page', () => {
  it('has a card for the cognitive core, with what it helps you decide and what it needs', () => {
    const html = renderToString(<IndexPage />);
    expect(html).toContain('href="/cognitive-core"');
    expect(html).toContain('Lab 59');
    expect(html).toContain('when a small local model with retrieval is enough');
    expect(html).toContain('Needs the backend and the small local model');
  });

  it('has a card for cancer risk from images', () => {
    const html = renderToString(<IndexPage />);
    expect(html).toContain('href="/risk-prediction"');
    expect(html).toContain('Lab 60');
  });

  it('has a card for Cowork', () => {
    expect(renderToString(<IndexPage />)).toContain('href="/cowork"');
  });
});

describe('every page has a card', () => {
  it('links every page in the lab from the home page, each with a number no other card has', async () => {
    const { PAGES } = await import('../registry');
    const html = renderToString(<IndexPage />);
    // Only the cards count: a page linked from the cheat sheet alone has no card.
    const cards = [...html.matchAll(/class="lab-card" href="([^"]+)"/g)].map((m) => m[1]);
    const missing = PAGES.filter((p) => p.path !== '/' && !cards.includes(p.path)).map((p) => p.path);
    expect(missing).toEqual([]);
    expect(new Set(cards).size).toBe(cards.length); // and each page has one card, not two
    const nums = [...html.matchAll(/class="num">([^<]+)</g)].map((m) => m[1]);
    expect(nums.length).toBeGreaterThan(110);
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('puts the exam maps under their own heading', () => {
    const html = renderToString(<IndexPage />);
    const exams = html.indexOf('<h2>Certification</h2>');
    expect(exams).toBeGreaterThan(html.indexOf('<h2>Cost and operations</h2>'));
    expect(html.indexOf('href="/ai-103"')).toBeGreaterThan(exams);
    expect(html.indexOf('href="/claude-architect"')).toBeGreaterThan(exams);
  });
});
