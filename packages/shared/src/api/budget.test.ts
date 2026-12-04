import { describe, expect, it } from 'vitest';
import {
  AdjustmentRequest,
  AllocateBudgetRequest,
  BookingDraft,
  PeriodStart,
  TopUpRequest,
} from '../index';

const uuid = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

describe('budget contracts (M4)', () => {
  it('a period start is the first of a month', () => {
    expect(PeriodStart.safeParse('2030-03-01').success).toBe(true);
    for (const bad of ['2030-03-02', '2030-3-01', '01-03-2030', '']) {
      expect(PeriodStart.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('allocation and top-up amounts are positive integers; a top-up needs a reason', () => {
    const base = { groupId: uuid, periodStart: '2030-03-01' };
    expect(AllocateBudgetRequest.parse({ ...base, amountMinor: 100 }).memo).toBe('');
    for (const amountMinor of [0, -1, 1.5]) {
      expect(AllocateBudgetRequest.safeParse({ ...base, amountMinor }).success).toBe(false);
    }
    expect(TopUpRequest.safeParse({ amountMinor: 1, memo: '  ' }).success).toBe(false);
    expect(TopUpRequest.parse({ amountMinor: 1, memo: ' x ' }).memo).toBe('x');
  });

  it('an adjustment is signed, never zero, with a reason', () => {
    expect(AdjustmentRequest.parse({ amountMinor: -500, memo: 'typo' }).amountMinor).toBe(-500);
    expect(AdjustmentRequest.safeParse({ amountMinor: 0, memo: 'x' }).success).toBe(false);
    expect(AdjustmentRequest.safeParse({ amountMinor: 5 }).success).toBe(false);
  });

  it('a draft may name the paying group', () => {
    const items = [
      { resourceId: uuid, startsAt: '2030-03-05T10:00:00Z', endsAt: '2030-03-05T11:00:00Z' },
    ];
    expect(BookingDraft.parse({ title: 't', items, budgetGroupId: uuid }).budgetGroupId).toBe(uuid);
    expect(BookingDraft.safeParse({ title: 't', items, budgetGroupId: 'x' }).success).toBe(false);
  });
});
