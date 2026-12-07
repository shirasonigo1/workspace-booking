import { describe, expect, it } from 'vitest';
import {
  type ApprovalRuleRow,
  effectiveRules,
  evaluateRules,
  itemPolicy,
  outcomeOf,
  requiredApprovals,
  type RuleRow,
  withinOpeningHours,
} from './rules';

const rule = (over: Partial<RuleRow>): RuleRow => ({
  id: over.id ?? '00000000-0000-7000-8000-000000000001',
  name: 'r',
  resourceTypeId: null,
  locationId: null,
  resourceId: null,
  minLeadMinutes: null,
  maxLeadDays: null,
  minDurationMin: null,
  maxDurationMin: null,
  openingHours: null,
  maxActivePerUser: null,
  enforcement: 'hard',
  ...over,
});
const target = { id: 'res', resourceTypeId: 'type', locationId: 'loc' };
const now = new Date('2030-03-04T09:00:00Z'); // Monday
const t = (iso: string) => new Date(iso);
const codes = (input: Partial<Parameters<typeof evaluateRules>[0]> & { rules: RuleRow[] }) =>
  evaluateRules({
    now,
    startsAt: t('2030-03-05T10:00:00Z'),
    endsAt: t('2030-03-05T11:00:00Z'),
    timezone: 'Europe/London',
    activeCount: 0,
    ...input,
    rules: effectiveRules(input.rules, target),
  }).map((r) => r.code);

describe('effectiveRules: most specific scope wins per field', () => {
  it('resource beats location beats type beats organisation, field by field', () => {
    const e = effectiveRules(
      [
        rule({ id: 'org', maxDurationMin: 600, minLeadMinutes: 10 }),
        rule({ id: 'type', resourceTypeId: 'type', maxDurationMin: 240 }),
        rule({ id: 'loc', locationId: 'loc', maxDurationMin: 120 }),
        rule({ id: 'res', resourceId: 'res', maxDurationMin: 60 }),
      ],
      target,
    );
    expect(e.maxDurationMin?.value).toBe(60);
    expect(e.minLeadMinutes?.ruleId).toBe('org');
  });

  it('rules for other resources, types or locations are ignored', () => {
    const e = effectiveRules(
      [
        rule({ resourceId: 'other', maxDurationMin: 5 }),
        rule({ resourceTypeId: 'x', maxDurationMin: 5 }),
        rule({ locationId: 'y', maxDurationMin: 5 }),
      ],
      target,
    );
    expect(e.maxDurationMin).toBeUndefined();
  });

  it('two rules at the same level: the stricter value wins', () => {
    const e = effectiveRules(
      [
        rule({ id: 'a', maxDurationMin: 120, minLeadMinutes: 30 }),
        rule({ id: 'b', maxDurationMin: 60, minLeadMinutes: 10 }),
      ],
      target,
    );
    expect(e.maxDurationMin?.ruleId).toBe('b');
    expect(e.minLeadMinutes?.ruleId).toBe('a');
  });
});

describe('evaluateRules', () => {
  it('no rules → allowed', () => expect(codes({ rules: [] })).toEqual([]));

  it.each([
    ['starts more than 5 min ago', { startsAt: t('2030-03-04T08:50:00Z') }, [], ['IN_PAST']],
    [
      'starts 4 min ago (grace)',
      { startsAt: t('2030-03-04T08:56:00Z'), endsAt: t('2030-03-04T10:00:00Z') },
      [],
      [],
    ],
    [
      'too soon',
      { startsAt: t('2030-03-04T09:30:00Z') },
      [rule({ minLeadMinutes: 60 })],
      ['LEAD_TIME'],
    ],
    [
      'exactly the lead time',
      { startsAt: t('2030-03-04T10:00:00Z'), endsAt: t('2030-03-04T11:00:00Z') },
      [rule({ minLeadMinutes: 60 })],
      [],
    ],
    [
      'too far ahead',
      { startsAt: t('2030-04-10T10:00:00Z'), endsAt: t('2030-04-10T11:00:00Z') },
      [rule({ maxLeadDays: 30 })],
      ['MAX_LEAD'],
    ],
    ['too short', {}, [rule({ minDurationMin: 90 })], ['MIN_DURATION']],
    ['too long', {}, [rule({ maxDurationMin: 30 })], ['MAX_DURATION']],
    ['exactly the max', {}, [rule({ maxDurationMin: 60 })], []],
    [
      'several reasons at once',
      { startsAt: t('2030-03-04T09:30:00Z') },
      [rule({ minLeadMinutes: 60, maxDurationMin: 30 })],
      ['LEAD_TIME', 'MAX_DURATION'],
    ],
  ] as const)('%s', (_n, times, rules, expected) => {
    expect(codes({ ...times, rules: [...rules] })).toEqual(expected);
  });

  it('max active: counts existing bookings in scope', () => {
    const rules = [rule({ maxActivePerUser: 2 })];
    expect(codes({ rules, activeCount: 1 })).toEqual([]);
    expect(codes({ rules, activeCount: 2 })).toEqual(['MAX_ACTIVE']);
  });

  it('reasons carry the rule id and a readable message', () => {
    const [r] = evaluateRules({
      now,
      startsAt: t('2030-03-05T10:00:00Z'),
      endsAt: t('2030-03-05T14:00:00Z'),
      timezone: 'UTC',
      activeCount: 0,
      rules: effectiveRules([rule({ id: 'rid', maxDurationMin: 120 })], target),
    });
    expect(r).toMatchObject({
      code: 'MAX_DURATION',
      ruleId: 'rid',
      message: 'Book at most 2 h at a time',
    });
  });
});

describe('opening hours across time zones and DST', () => {
  const weekdays = {
    mon: { open: '08:00', close: '18:00' },
    tue: { open: '08:00', close: '18:00' },
    sun: { open: '00:00', close: '24:00' },
  } as const;

  it.each([
    // London winter = UTC
    [
      'inside, London winter',
      '2030-03-05T08:00:00Z',
      '2030-03-05T18:00:00Z',
      'Europe/London',
      true,
    ],
    ['one minute early', '2030-03-05T07:59:00Z', '2030-03-05T09:00:00Z', 'Europe/London', false],
    ['one minute late', '2030-03-05T17:00:00Z', '2030-03-05T18:01:00Z', 'Europe/London', false],
    [
      'closed day (Wednesday)',
      '2030-03-06T10:00:00Z',
      '2030-03-06T11:00:00Z',
      'Europe/London',
      false,
    ],
    // Jerusalem is UTC+2 in March: 06:00Z = 08:00 local
    [
      'other zone: 08:00 Jerusalem',
      '2030-03-05T06:00:00Z',
      '2030-03-05T07:00:00Z',
      'Asia/Jerusalem',
      true,
    ],
    [
      'other zone: 07:00 Jerusalem',
      '2030-03-05T05:00:00Z',
      '2030-03-05T06:00:00Z',
      'Asia/Jerusalem',
      false,
    ],
    // London summer time starts Sun 31 Mar 2030 at 01:00 UTC; the day is 23 h long
    [
      'DST day: whole local day with 24:00 close',
      '2030-03-31T00:00:00Z',
      '2030-03-31T23:00:00Z',
      'Europe/London',
      true,
    ],
    // Monday after the change: 08:00 BST = 07:00Z
    ['after DST: 08:00 BST', '2030-04-01T07:00:00Z', '2030-04-01T08:00:00Z', 'Europe/London', true],
    [
      'after DST: 07:30Z is 08:30 BST',
      '2030-04-01T07:30:00Z',
      '2030-04-01T17:00:00Z',
      'Europe/London',
      true,
    ],
    [
      'after DST: 17:30Z is 18:30 BST',
      '2030-04-01T16:00:00Z',
      '2030-04-01T17:30:00Z',
      'Europe/London',
      false,
    ],
    ['spans midnight', '2030-03-04T17:00:00Z', '2030-03-05T09:00:00Z', 'Europe/London', false],
  ] as const)('%s', (_n, s, e, tz, ok) => {
    expect(withinOpeningHours(t(s), t(e), tz, weekdays)).toBe(ok);
  });

  it('OUTSIDE_HOURS reason names the hours and zone', () => {
    const [r] = evaluateRules({
      now,
      startsAt: t('2030-03-05T19:00:00Z'),
      endsAt: t('2030-03-05T20:00:00Z'),
      timezone: 'Europe/London',
      activeCount: 0,
      rules: effectiveRules([rule({ openingHours: weekdays })], target),
    });
    expect(r?.message).toBe('Open 08:00–18:00 on this day (Europe/London)');
  });
});

// ------------------------------------------------------------ approval rules
const approval = (over: Partial<ApprovalRuleRow>): ApprovalRuleRow => ({
  id: '00000000-0000-7000-8000-0000000000a1',
  name: 'a',
  resourceTypeId: null,
  locationId: null,
  resourceId: null,
  trigger: 'always',
  thresholdMinor: null,
  ...over,
});
const policyOf = (over: Partial<Parameters<typeof itemPolicy>[0]>) =>
  itemPolicy({
    now,
    startsAt: t('2030-03-05T10:00:00Z'),
    endsAt: t('2030-03-05T14:00:00Z'), // 4 h
    timezone: 'Europe/London',
    target,
    rules: [],
    approvalRules: [],
    priceMinor: 0n,
    currency: 'EUR',
    activeCountFor: () => 0,
    ...over,
  });
const summary = (reasons: { code: string; effect: string }[]) =>
  reasons.map((r) => `${r.code}:${r.effect}`);

describe('itemPolicy (T3.2, ADR-0017)', () => {
  it('no rules → allowed (D1: free rooms confirm instantly)', () => {
    expect(outcomeOf(policyOf({}))).toBe('allowed');
  });

  it('a soft rule needs approval; the same limit as a hard rule denies', () => {
    const soft = policyOf({ rules: [rule({ maxDurationMin: 120, enforcement: 'soft' })] });
    expect(summary(soft)).toEqual(['MAX_DURATION:needs_approval']);
    expect(outcomeOf(soft)).toBe('needs_approval');
    const hard = policyOf({ rules: [rule({ maxDurationMin: 120 })] });
    expect(outcomeOf(hard)).toBe('denied');
  });

  it('hard and soft are resolved separately: hard 8 h + soft 2 h → 4 h needs approval, 9 h denied', () => {
    const rules = [
      rule({ id: '00000000-0000-7000-8000-000000000001', maxDurationMin: 480 }),
      rule({
        id: '00000000-0000-7000-8000-000000000002',
        maxDurationMin: 120,
        enforcement: 'soft',
        resourceTypeId: 'type',
      }),
    ];
    expect(outcomeOf(policyOf({ rules }))).toBe('needs_approval');
    const long = policyOf({ rules, endsAt: t('2030-03-05T19:00:00Z') });
    expect(summary(long)).toEqual(['MAX_DURATION:deny', 'MAX_DURATION:needs_approval']);
    expect(outcomeOf(long)).toBe('denied');
  });

  it('"already started" is reported once, as a denial, even with soft rules', () => {
    const r = policyOf({
      rules: [rule({ maxDurationMin: 60, enforcement: 'soft' })],
      startsAt: t('2030-03-04T08:00:00Z'),
      endsAt: t('2030-03-04T08:30:00Z'),
    });
    expect(summary(r)).toEqual(['IN_PAST:deny']);
  });

  it('a soft MAX_ACTIVE uses the count for its own rule', () => {
    const softMax = rule({
      id: '00000000-0000-7000-8000-000000000003',
      maxActivePerUser: 2,
      enforcement: 'soft',
    });
    const counts = new Map([[softMax.id, 2]]);
    const r = policyOf({ rules: [softMax], activeCountFor: (x) => counts.get(x.id) ?? 0 });
    expect(summary(r)).toEqual(['MAX_ACTIVE:needs_approval']);
  });
});

describe('requiredApprovals (T3.2)', () => {
  const base = { target, priceMinor: 5000n, currency: 'EUR' };
  it('"always" applies when its scope matches, at any level', () => {
    for (const scope of [
      {},
      { resourceTypeId: 'type' },
      { locationId: 'loc' },
      { resourceId: 'res' },
    ]) {
      expect(requiredApprovals({ ...base, rules: [approval(scope)] }).map((r) => r.code)).toEqual([
        'APPROVAL_REQUIRED',
      ]);
    }
    expect(requiredApprovals({ ...base, rules: [approval({ resourceTypeId: 'other' })] })).toEqual(
      [],
    );
  });

  it('cost_over triggers strictly above the threshold, with the amount in the message', () => {
    const r = (threshold: bigint) =>
      requiredApprovals({
        ...base,
        rules: [approval({ trigger: 'cost_over', thresholdMinor: threshold })],
      });
    expect(r(5000n)).toEqual([]); // exactly at the threshold: no approval
    const over = r(4999n);
    expect(over.map((x) => x.code)).toEqual(['COST_OVER_THRESHOLD']);
    expect(over[0]!.message).toBe('Costs more than €49.99, so an administrator approves it');
    expect(over[0]!.effect).toBe('needs_approval');
  });

  it('every matching rule applies (not only the most specific)', () => {
    const rules = [
      approval({ id: '00000000-0000-7000-8000-0000000000a1', resourceTypeId: 'type' }),
      approval({
        id: '00000000-0000-7000-8000-0000000000a2',
        trigger: 'cost_over',
        thresholdMinor: 100n,
      }),
    ];
    expect(requiredApprovals({ ...base, rules }).map((r) => r.code)).toEqual([
      'APPROVAL_REQUIRED',
      'COST_OVER_THRESHOLD',
    ]);
  });

  it('currencies without minor units format correctly', () => {
    const r = requiredApprovals({
      ...base,
      currency: 'JPY',
      priceMinor: 6000n,
      rules: [approval({ trigger: 'cost_over', thresholdMinor: 5000n })],
    });
    expect(r[0]!.message).toContain('¥5,000');
  });
});
