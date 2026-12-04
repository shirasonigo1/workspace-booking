import { describe, expect, it } from 'vitest';
import {
  apply,
  available,
  EMPTY,
  movement,
  periodContaining,
  periodLabel,
  periodStartingOn,
  shortfalls,
} from './rules';

describe('periods (D11)', () => {
  it('monthly, quarterly and annual periods contain the local date', () => {
    const t = new Date('2030-05-15T12:00:00Z');
    expect(periodContaining(t, 'Europe/London', 'monthly')).toEqual({
      start: '2030-05-01',
      end: '2030-06-01',
    });
    expect(periodContaining(t, 'Europe/London', 'quarterly')).toEqual({
      start: '2030-04-01',
      end: '2030-07-01',
    });
    expect(periodContaining(t, 'Europe/London', 'annual')).toEqual({
      start: '2030-01-01',
      end: '2031-01-01',
    });
  });

  it('uses the organisation zone, across DST and the date line', () => {
    // London switches to BST on Sun 31 Mar 2030 at 01:00 UTC.
    expect(
      periodContaining(new Date('2030-03-31T22:30:00Z'), 'Europe/London', 'monthly').start,
    ).toBe('2030-03-01');
    expect(
      periodContaining(new Date('2030-03-31T23:30:00Z'), 'Europe/London', 'monthly').start,
    ).toBe('2030-04-01');
    // 12:30 UTC on 30 June is already 1 July in Auckland (UTC+12).
    expect(
      periodContaining(new Date('2030-06-30T12:30:00Z'), 'Pacific/Auckland', 'quarterly').start,
    ).toBe('2030-07-01');
    // December rolls into the next year.
    expect(periodContaining(new Date('2030-12-31T12:00:00Z'), 'UTC', 'monthly')).toEqual({
      start: '2030-12-01',
      end: '2031-01-01',
    });
  });

  it('only a real period start is accepted', () => {
    expect(periodStartingOn('2030-04-01', 'quarterly')).toEqual({
      start: '2030-04-01',
      end: '2030-07-01',
    });
    for (const [start, kind] of [
      ['2030-05-01', 'quarterly'],
      ['2030-02-01', 'annual'],
      ['2030-04-02', 'monthly'],
      ['2030-13-01', 'monthly'],
      ['2030-00-01', 'monthly'],
      ['30-04-01', 'monthly'],
      ['', 'monthly'],
    ] as const) {
      expect(periodStartingOn(start, kind), `${start} ${kind}`).toBeNull();
    }
  });

  it('labels', () => {
    expect(periodLabel('2030-12-01', 'monthly')).toBe('Dec 2030');
    expect(periodLabel('2030-10-01', 'quarterly')).toBe('Q4 2030');
    expect(periodLabel('2030-01-01', 'annual')).toBe('2030');
  });
});

describe('ledger effects (DATABASE.md §3.6, ADR-0018 §5)', () => {
  it('each kind moves one column', () => {
    let b = EMPTY;
    b = apply(b, 'allocation', 1000n);
    b = apply(b, 'reserve', 300n);
    b = apply(b, 'release_reservation', 300n);
    b = apply(b, 'commit', 300n);
    b = apply(b, 'refund', 100n);
    b = apply(b, 'top_up', 50n);
    b = apply(b, 'adjustment', -25n);
    expect(b).toEqual({ allocated: 1025n, reserved: 0n, committed: 200n });
    expect(available(b)).toBe(825n);
  });

  it('transitions write the right entries', () => {
    expect(movement('none', 'confirmed')).toEqual(['commit']);
    expect(movement('none', 'pending')).toEqual(['reserve']);
    expect(movement('pending', 'confirmed')).toEqual(['release_reservation', 'commit']);
    expect(movement('pending', 'none')).toEqual(['release_reservation']);
    expect(movement('confirmed', 'none')).toEqual(['refund']);
    expect(movement('confirmed', 'confirmed')).toEqual([]);
    expect(movement('confirmed', 'pending')).toEqual([]);
  });
});

describe('over budget (ADR-0018 §3)', () => {
  it('charges are counted in order, per budget; a missing budget has 0', () => {
    const avail = new Map([
      ['2030-03-01', 1000n],
      ['2030-04-01', -50n],
    ]);
    expect(
      shortfalls(
        [
          { budgetKey: '2030-03-01', amount: 600n }, // fits
          { budgetKey: '2030-03-01', amount: 600n }, // 200 short
          { budgetKey: '2030-03-01', amount: 100n }, // all short: nothing left
          { budgetKey: '2030-04-01', amount: 10n }, // already below zero
          { budgetKey: '2030-05-01', amount: 1n }, // no budget
          { budgetKey: '2030-03-01', amount: 0n }, // free
        ],
        avail,
      ),
    ).toEqual([0n, 200n, 100n, 10n, 1n, 0n]);
  });

  it('an exact fit is not over budget', () => {
    expect(shortfalls([{ budgetKey: 'k', amount: 500n }], new Map([['k', 500n]]))).toEqual([0n]);
  });
});
