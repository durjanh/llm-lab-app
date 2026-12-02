import { describe, expect, it } from 'vitest';
import { DATES, EXAMPLES, GROUPS, TIER_LABEL, assess } from './rules';

const on = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, true]));
const titles = (d: { title: string }[]) => d.map((x) => x.title);

describe('the EU AI Act rules', () => {
  it('stops at a banned practice, whatever else is ticked', () => {
    const r = assess(on('social_scoring', 'employment', 'interacts', 'gpai_provider'), 'provider');
    expect(r.tier).toBe('prohibited');
    expect(r.reasons[0]).toMatch(/social scoring/);
    expect(titles(r.duties)).toEqual(['Do not place it on the market or use it']);
    expect(r.transparency).toEqual([]);
    expect(r.gpai.length).toBe(4); // a model provider's own duties still stand
  });

  it('makes an Annex III area high-risk, with duties that depend on the role', () => {
    const provider = assess(on('employment'), 'provider');
    expect(provider.tier).toBe('high');
    expect(titles(provider.duties)).toContain('Conformity assessment and CE marking');
    expect(provider.applies_from).toBe('2 August 2026');
    const deployer = assess(on('employment'), 'deployer');
    expect(titles(deployer.duties)).toContain('Fundamental rights impact assessment');
    expect(titles(deployer.duties)).not.toContain('Conformity assessment and CE marking');
    expect(titles(deployer.duties)[0]).toBe('AI literacy'); // always
  });

  it('lets the narrow-task exception through, unless the system profiles people', () => {
    const narrow = assess(on('education', 'narrow_task'), 'provider');
    expect(narrow.tier).toBe('minimal');
    expect(narrow.reasons.join(' ')).toMatch(/not high-risk under Article 6\(3\)/);
    expect(titles(narrow.duties)).toContain('Record why it is not high-risk');
    expect(titles(assess(on('education', 'narrow_task'), 'deployer').duties)).toEqual(['AI literacy']);
    const profiling = assess(on('education', 'narrow_task', 'profiling'), 'provider');
    expect(profiling.tier).toBe('high');
    expect(profiling.reasons.join(' ')).toMatch(/profiles people/);
  });

  it('treats a regulated product as high-risk from 2027', () => {
    const r = assess(on('product_safety'), 'provider');
    expect(r.tier).toBe('high');
    expect(r.applies_from).toBe('2 August 2027');
    expect(assess(on('product_safety', 'employment'), 'provider').applies_from).toBe('2 August 2026'); // the earlier
  });

  it('adds the duty to tell people on top of any tier', () => {
    const chatbot = assess(on('interacts'), 'deployer');
    expect(chatbot.tier).toBe('limited');
    expect(titles(chatbot.transparency)).toEqual(['Say it is an AI']);
    const both = assess(
      on('employment', 'deepfake', 'synthetic', 'emotion_or_categorisation', 'public_text'),
      'deployer',
    );
    expect(both.tier).toBe('high');
    expect(both.transparency.length).toBe(4);
    const excepted = assess(on('education', 'narrow_task', 'interacts'), 'provider');
    expect(excepted.tier).toBe('limited');
  });

  it('is minimal when nothing applies, and lists systemic-risk duties for large models', () => {
    const r = assess({}, 'deployer');
    expect(r.tier).toBe('minimal');
    expect(r.applies_from).toBe('2 February 2025');
    expect(r.reasons[0]).toMatch(/None of the banned practices/);
    expect(assess(on('gpai_provider', 'gpai_systemic'), 'provider').gpai.length).toBe(8);
    expect(assess(on('gpai_systemic'), 'provider').gpai).toEqual([]); // systemic only matters for a model provider
  });

  it('has worked examples that land where they should, and a label for every tier', () => {
    const tier = (name: string) => {
      const ex = EXAMPLES.find((e) => e.name === name)!;
      return assess(on(...ex.answers), ex.role).tier;
    };
    expect(tier('Screening job applications')).toBe('high');
    expect(tier('Customer service chatbot')).toBe('limited');
    expect(tier('Internal document search')).toBe('minimal');
    expect(tier('Emotion tracking of staff')).toBe('prohibited');
    expect(Object.keys(TIER_LABEL).sort()).toEqual(['high', 'limited', 'minimal', 'prohibited']);
    expect(GROUPS.flatMap((g) => g.questions).every((q) => q.article)).toBe(true);
    expect(DATES.length).toBe(4);
  });
});
