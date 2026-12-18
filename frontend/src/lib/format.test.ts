import { describe, expect, it } from 'vitest';
import { bytesSI, errorText, n0, pct, usd } from './format';

describe('format', () => {
  it('gives sizes in decimal units', () => {
    expect([328e3, 4.2e6, 288e6, 42.9e9].map(bytesSI)).toEqual(['328 KB', '4.2 MB', '288 MB', '42.9 GB']);
    // Found in review: these read "0 KB", "1000 KB" and "1000 MB"
    expect([200, 999_800, 999_800_000].map(bytesSI)).toEqual(['1 KB', '1.0 MB', '1.0 GB']);
  });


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
