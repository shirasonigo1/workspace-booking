import { describe, expect, it } from 'vitest';
import { minorFactor, parseMajorToMinor } from './money';

describe('money', () => {
  it('knows currency minor units', () => {
    expect(minorFactor('EUR')).toBe(100);
    expect(minorFactor('JPY')).toBe(1);
  });

  it.each([
    ['12.50', 'EUR', 1250],
    ['0', 'EUR', 0],
    ['9', 'EUR', 900],
    ['0.1', 'EUR', 10],
    ['0.07', 'EUR', 7],
    ['1.10', 'EUR', 110],
    ['500', 'JPY', 500],
  ])('parses %s %s', (text, cur, minor) => {
    expect(parseMajorToMinor(text, cur)).toBe(minor);
  });

  it.each([
    ['-1'],
    ['abc'],
    [''],
    ['1,5'],
    ['1e3'],
    [' . '],
    ['1.005'],
    ['1.'],
    ['.5'],
    ['99999999999999999999'],
  ])('rejects %j', (text) => {
    expect(parseMajorToMinor(text, 'EUR')).toBeNull();
  });

  it('JPY has no decimals', () => {
    expect(parseMajorToMinor('5.5', 'JPY')).toBeNull();
  });
});
