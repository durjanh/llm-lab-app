// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forget, keep, recall } from './storage';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('choices remembered in this browser', () => {
  it('keeps, recalls and forgets a value', () => {
    expect(recall('k')).toBeNull();
    expect(keep('k', 'v')).toBe(true);
    expect(recall('k')).toBe('v');
    forget('k');
    expect(recall('k')).toBeNull();
  });

  it('keeps a value for the visit only, apart from the lasting ones', () => {
    keep('k', 'lasting');
    expect(keep('k', 'visit', 'visit')).toBe(true);
    expect([recall('k'), recall('k', 'visit')]).toEqual(['lasting', 'visit']);
    expect(sessionStorage.getItem('k')).toBe('visit');
    forget('k', 'visit');
    expect([recall('k'), recall('k', 'visit')]).toEqual(['lasting', null]);
  });

  it('never throws where the browser will not keep anything, as in private browsing', () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(localStorage, 'getItem').mockImplementation(refuse);
    vi.spyOn(localStorage, 'setItem').mockImplementation(refuse);
    vi.spyOn(localStorage, 'removeItem').mockImplementation(refuse);
    expect(recall('k')).toBeNull();
    expect(keep('k', 'v')).toBe(false);
    expect(() => forget('k')).not.toThrow();
  });
});
