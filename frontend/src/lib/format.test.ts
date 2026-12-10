import { describe, expect, it } from 'vitest';
import { errorText, n0, pct, usd } from './format';

describe('format', () => {
  it('shows small costs to four places and larger ones to two', () => {
    expect(usd(0.00123)).toBe('$0.0012');
    expect(usd(0.1)).toBe('$0.10');
    expect(usd(2.5)).toBe('$2.50');
  });

  it('gives the message of an Error and the text of anything else thrown', () => {
    expect(errorText(new Error('Budget spent'))).toBe('Budget spent');
    expect(errorText('plain')).toBe('plain');
    expect(errorText(404)).toBe('404');
  });

  it('rounds whole numbers and shares', () => {
    expect(n0(1234.6)).toBe('1,235');
    expect(pct(0.256)).toBe('26%');
    expect(pct(null)).toBe('—');
  });
});
