import { describe, expect, it } from 'vitest';
import { shiftPeriod } from './period';

describe('shiftPeriod', () => {
  it('moves by whole periods across years', () => {
    expect(shiftPeriod('2030-12-01', 'monthly', 1)).toBe('2031-01-01');
    expect(shiftPeriod('2030-01-01', 'monthly', -1)).toBe('2029-12-01');
    expect(shiftPeriod('2030-10-01', 'quarterly', 1)).toBe('2031-01-01');
    expect(shiftPeriod('2030-01-01', 'annual', -1)).toBe('2029-01-01');
  });
});
