import { describe, expect, it } from 'vitest';
import { Money, addMoney } from './money';

describe('Money', () => {
  it('accepts integer minor units with an ISO currency', () => {
    expect(Money.parse({ amountMinor: 4500, currency: 'EUR' })).toEqual({
      amountMinor: 4500,
      currency: 'EUR',
    });
  });

  it.each([
    [{ amountMinor: 45.5, currency: 'EUR' }],
    [{ amountMinor: 100, currency: 'eur' }],
    [{ amountMinor: 100, currency: 'EURO' }],
    [{ amountMinor: '100', currency: 'EUR' }],
  ])('rejects %j', (input) => {
    expect(Money.safeParse(input).success).toBe(false);
  });

  it('adds same-currency amounts and refuses mixed currencies', () => {
    expect(
      addMoney({ amountMinor: 1, currency: 'EUR' }, { amountMinor: 2, currency: 'EUR' }),
    ).toEqual({ amountMinor: 3, currency: 'EUR' });
    expect(() =>
      addMoney({ amountMinor: 1, currency: 'EUR' }, { amountMinor: 2, currency: 'ILS' }),
    ).toThrow(/Cannot add/);
  });
});
