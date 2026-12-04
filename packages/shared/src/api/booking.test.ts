import { describe, expect, it } from 'vitest';
import { PolicyReason } from '../domain/policy';
import {
  AvailabilitySearchRequest,
  BookingDraft,
  CreateApprovalRuleRequest,
  CreateBookingRuleRequest,
  RejectRequest,
  UpdateApprovalRuleRequest,
} from './booking';

const id = '01a23e08-3225-722d-bae4-7b9622d09e07';
const draft = (startsAt: string, endsAt: string) => ({
  title: 't',
  items: [{ resourceId: id, startsAt, endsAt }],
});

describe('BookingDraft', () => {
  it('parses offsets into dates and defaults quantity, notes and override', () => {
    const d = BookingDraft.parse(draft('2030-03-05T12:00:00+02:00', '2030-03-05T13:00:00+02:00'));
    expect(d.items[0]!.startsAt.toISOString()).toBe('2030-03-05T10:00:00.000Z');
    expect(d).toMatchObject({ notes: '', override: false, items: [{ quantity: 1 }] });
  });

  // Zod 4 runs object refinements even when a field failed; they must not throw on the raw string.
  it.each([
    ['seconds', '2030-03-05T10:00:30Z', '2030-03-05T11:00:00Z'],
    ['no offset', '2030-03-05T10:00:00', '2030-03-05T11:00:00Z'],
    ['garbage', 'tomorrow', 'later'],
    ['end before start', '2030-03-05T11:00:00Z', '2030-03-05T10:00:00Z'],
    ['longer than 31 days', '2030-03-01T00:00:00Z', '2030-04-02T00:00:00Z'],
  ])('rejects %s without throwing', (_n, s, e) => {
    expect(() => BookingDraft.safeParse(draft(s, e))).not.toThrow();
    expect(BookingDraft.safeParse(draft(s, e)).success).toBe(false);
  });

  it('search request rejects a bad time without throwing', () => {
    const r = AvailabilitySearchRequest.safeParse({
      typeId: id,
      startsAt: 'x',
      endsAt: '2030-03-05T10:00:00Z',
    });
    expect(r.success).toBe(false);
  });
});

describe('approval contracts (M3)', () => {
  const org = { kind: 'organization', id: null } as const;
  it('a cost rule needs a threshold; an "always" rule has none', () => {
    const ok = (b: object) =>
      CreateApprovalRuleRequest.safeParse({ name: 'r', scope: org, ...b }).success;
    expect(ok({ trigger: 'cost_over', thresholdMinor: 0 })).toBe(true);
    expect(ok({ trigger: 'always' })).toBe(true);
    expect(ok({ trigger: 'cost_over' })).toBe(false);
    expect(ok({ trigger: 'always', thresholdMinor: 5 })).toBe(false);
    expect(ok({ trigger: 'cost_over', thresholdMinor: 1.5 })).toBe(false);
    expect(ok({ trigger: 'cost_over', thresholdMinor: -1 })).toBe(false);
    expect(UpdateApprovalRuleRequest.safeParse({}).success).toBe(false);
  });

  it('booking rules default to hard enforcement', () => {
    const r = CreateBookingRuleRequest.parse({ name: 'r', scope: org, maxDurationMin: 60 });
    expect(r.enforcement).toBe('hard');
    expect(
      CreateBookingRuleRequest.safeParse({ name: 'r', scope: org, enforcement: 'maybe' }).success,
    ).toBe(false);
  });

  it('a rejection needs a non-blank comment', () => {
    expect(RejectRequest.safeParse({}).success).toBe(false);
    expect(RejectRequest.safeParse({ comment: '   ' }).success).toBe(false);
    expect(RejectRequest.parse({ comment: ' busy ' }).comment).toBe('busy');
  });

  it('a reason without an effect reads as a denial (M2 data and clients)', () => {
    expect(PolicyReason.parse({ code: 'LEAD_TIME', message: 'm', params: {} }).effect).toBe('deny');
  });
});
