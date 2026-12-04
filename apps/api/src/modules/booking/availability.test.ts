import { describe, expect, it } from 'vitest';
import { checkItem, peakUsage } from './availability';

const at = (h: number, m = 0) => new Date(Date.UTC(2030, 0, 1, h, m));
const use = (s: number, e: number, quantity: number) => ({
  startsAt: at(s),
  endsAt: at(e),
  quantity,
});
const existing = (s: number, e: number, quantity = 1, requesterId = 'other') => ({
  ...use(s, e, quantity),
  id: `item-${s}-${e}-${quantity}`,
  requesterId,
  holderName: 'Dana',
});
const base = {
  capacityUnits: 10,
  existing: [],
  blocks: [],
  draftPrior: [],
  userId: 'me',
  isOrgAdmin: false,
};

describe('peakUsage', () => {
  it.each([
    ['nothing', [], 0],
    ['one', [use(9, 10, 3)], 3],
    ['overlapping add up', [use(9, 11, 3), use(10, 12, 4)], 7],
    ['disjoint do not add up', [use(9, 10, 5), use(11, 12, 5)], 5],
    ['back-to-back do not add up', [use(9, 10, 5), use(10, 11, 5)], 5],
    ['outside the window is ignored', [use(6, 8, 9), use(9, 10, 1)], 1],
  ] as const)('%s', (_n, usages, peak) => {
    expect(peakUsage([...usages], { startsAt: at(9), endsAt: at(12) })).toBe(peak);
  });
});

describe('checkItem', () => {
  it('pooled (T2.4 AC): 10 laptops with 9 booked → 1 free, 2 is a capacity conflict', () => {
    const input = { ...base, bookingMode: 'pooled' as const, existing: [existing(9, 12, 9)] };
    const one = checkItem({ ...input, item: use(10, 11, 1) });
    expect(one).toMatchObject({ conflicts: [], freeQuantity: 1 });
    const two = checkItem({ ...input, item: use(10, 11, 2) });
    expect(two.conflicts).toEqual([{ kind: 'capacity', requested: 2, available: 1 }]);
  });

  it('pooled counts earlier items of the same draft', () => {
    const r = checkItem({
      ...base,
      bookingMode: 'pooled',
      capacityUnits: 3,
      item: use(9, 10, 2),
      draftPrior: [{ ...use(9, 10, 2), index: 0 }],
    });
    expect(r.conflicts).toEqual([{ kind: 'capacity', requested: 2, available: 1 }]);
  });

  it('exclusive: an overlap is a conflict without a name for employees (D21)', () => {
    const r = checkItem({
      ...base,
      bookingMode: 'exclusive',
      item: use(10, 11, 1),
      existing: [existing(10, 12)],
    });
    expect(r.conflicts).toEqual([
      {
        kind: 'booking',
        startsAt: at(10).toISOString(),
        endsAt: at(12).toISOString(),
        mine: false,
      },
    ]);
  });

  it('exclusive: admins see the holder and can bump (D2)', () => {
    const r = checkItem({
      ...base,
      isOrgAdmin: true,
      bookingMode: 'exclusive',
      item: use(10, 11, 1),
      existing: [existing(10, 12)],
    });
    expect(r.conflicts[0]).toMatchObject({ holderName: 'Dana', itemId: 'item-10-12-1' });
    expect(r).toMatchObject({ bumpable: true, bumpIds: ['item-10-12-1'] });
  });

  it('exclusive: external busy time and draft overlaps cannot be bumped', () => {
    const ext = checkItem({
      ...base,
      isOrgAdmin: true,
      bookingMode: 'exclusive',
      item: use(10, 11, 1),
      existing: [existing(10, 12)],
      blocks: [use(10, 11, 1)],
    });
    expect(ext.bumpable).toBe(false);
    const draft = checkItem({
      ...base,
      bookingMode: 'exclusive',
      item: use(10, 11, 1),
      draftPrior: [{ ...use(10, 11, 1), index: 0 }],
    });
    expect(draft.conflicts).toEqual([{ kind: 'draft', otherIndex: 0 }]);
  });

  it('back-to-back is free; order mode never conflicts', () => {
    expect(
      checkItem({
        ...base,
        bookingMode: 'exclusive',
        item: use(11, 12, 1),
        existing: [existing(10, 11)],
      }).conflicts,
    ).toEqual([]);
    expect(
      checkItem({
        ...base,
        bookingMode: 'order',
        item: use(10, 11, 50),
        existing: [existing(10, 11, 99)],
      }).conflicts,
    ).toEqual([]);
  });
});
