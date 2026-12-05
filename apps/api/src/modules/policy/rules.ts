import { clockMinutes, OpeningHours, type PolicyReason } from '@wb/shared';
import { localParts } from './localTime';

/**
 * Booking rules (T2.2, T3.2) and approval rules (T3.2, ADR-0017). Pure: everything comes in as
 * data, including "now" (CLAUDE.md rule 5). Hard rules deny; soft rules and approval rules make an
 * item need an org admin's approval.
 */

export interface RuleRow {
  id: string;
  name: string;
  resourceTypeId: string | null;
  locationId: string | null;
  resourceId: string | null;
  minLeadMinutes: number | null;
  maxLeadDays: number | null;
  minDurationMin: number | null;
  maxDurationMin: number | null;
  openingHours: unknown;
  maxActivePerUser: number | null;
  enforcement: 'hard' | 'soft';
}

export interface RuleTarget {
  id: string;
  resourceTypeId: string;
  locationId: string | null;
}

type Field =
  | 'minLeadMinutes'
  | 'maxLeadDays'
  | 'minDurationMin'
  | 'maxDurationMin'
  | 'openingHours'
  | 'maxActivePerUser';
const FIELDS: Field[] = [
  'minLeadMinutes',
  'maxLeadDays',
  'minDurationMin',
  'maxDurationMin',
  'openingHours',
  'maxActivePerUser',
];

export interface Effective<T> {
  value: T;
  ruleId: string;
  /** The rule's scope, so MAX_ACTIVE can count bookings in that same scope. */
  rule: RuleRow;
}
export interface EffectiveRules {
  minLeadMinutes?: Effective<number>;
  maxLeadDays?: Effective<number>;
  minDurationMin?: Effective<number>;
  maxDurationMin?: Effective<number>;
  openingHours?: Effective<OpeningHours>;
  maxActivePerUser?: Effective<number>;
}

/** 3 = resource, 2 = location, 1 = type, 0 = organisation, -1 = does not apply. */
export function specificity(rule: RuleRow, r: RuleTarget): number {
  if (rule.resourceId) return rule.resourceId === r.id ? 3 : -1;
  if (rule.locationId) return rule.locationId === r.locationId ? 2 : -1;
  if (rule.resourceTypeId) return rule.resourceTypeId === r.resourceTypeId ? 1 : -1;
  return 0;
}

/** Per field, the most specific matching rule wins. Ties (same specificity) go to the stricter value. */
export function effectiveRules(rules: RuleRow[], target: RuleTarget): EffectiveRules {
  const out: EffectiveRules = {};
  for (const field of FIELDS) {
    let best: { rule: RuleRow; spec: number } | undefined;
    for (const rule of rules) {
      if (rule[field] === null || rule[field] === undefined) continue;
      const spec = specificity(rule, target);
      if (spec < 0) continue;
      if (
        !best ||
        spec > best.spec ||
        (spec === best.spec && stricter(field, rule[field], best.rule[field]))
      ) {
        best = { rule, spec };
      }
    }
    if (best) {
      const raw = best.rule[field];
      const value = field === 'openingHours' ? OpeningHours.parse(raw) : raw;
      (out as Record<string, unknown>)[field] = { value, ruleId: best.rule.id, rule: best.rule };
    }
  }
  return out;
}

function stricter(field: Field, a: unknown, b: unknown): boolean {
  if (typeof a !== 'number' || typeof b !== 'number') return false; // opening hours: first one wins (stable)
  return field === 'minLeadMinutes' || field === 'minDurationMin' ? a > b : a < b;
}

export interface EvaluateInput {
  now: Date;
  startsAt: Date;
  endsAt: Date;
  /** Zone the opening hours are written in (the resource's). */
  timezone: string;
  rules: EffectiveRules;
  /**
   * Holding, not-yet-ended bookings this user already has in the scope of the MAX_ACTIVE rule,
   * including earlier items of the same draft. Ignored when no such rule applies.
   */
  activeCount: number;
}

type Draft = Omit<PolicyReason, 'effect'>;

/** A booking may start at most this long ago ("book now"). */
export const START_GRACE_MS = 5 * 60_000;

const fmtMinutes = (m: number) =>
  m % 1440 === 0
    ? `${m / 1440} day${m === 1440 ? '' : 's'}`
    : m % 60 === 0
      ? `${m / 60} h`
      : `${m} min`;

/**
 * Reasons from one set of effective rules. `effect` says what they mean: hard rules deny, soft rules
 * need approval. "Already started" always denies, so it's only reported for the hard set.
 */
export function evaluateRules(
  input: EvaluateInput,
  effect: PolicyReason['effect'] = 'deny',
): PolicyReason[] {
  const { now, startsAt, endsAt, rules } = input;
  const reasons: Draft[] = [];
  const leadMs = startsAt.getTime() - now.getTime();
  const durationMin = (endsAt.getTime() - startsAt.getTime()) / 60_000;

  if (leadMs < -START_GRACE_MS) {
    if (effect === 'deny') {
      reasons.push({ code: 'IN_PAST', message: 'This time has already started', params: {} });
    }
  } else if (rules.minLeadMinutes && leadMs < rules.minLeadMinutes.value * 60_000) {
    const v = rules.minLeadMinutes.value;
    reasons.push({
      code: 'LEAD_TIME',
      message: `Book at least ${fmtMinutes(v)} in advance`,
      ruleId: rules.minLeadMinutes.ruleId,
      params: { minLeadMinutes: v },
    });
  }
  if (rules.maxLeadDays && leadMs > rules.maxLeadDays.value * 86_400_000) {
    const v = rules.maxLeadDays.value;
    reasons.push({
      code: 'MAX_LEAD',
      message: `Book at most ${v} day${v === 1 ? '' : 's'} ahead`,
      ruleId: rules.maxLeadDays.ruleId,
      params: { maxLeadDays: v },
    });
  }
  if (rules.minDurationMin && durationMin < rules.minDurationMin.value) {
    const v = rules.minDurationMin.value;
    reasons.push({
      code: 'MIN_DURATION',
      message: `Book at least ${fmtMinutes(v)}`,
      ruleId: rules.minDurationMin.ruleId,
      params: { minDurationMin: v },
    });
  }
  if (rules.maxDurationMin && durationMin > rules.maxDurationMin.value) {
    const v = rules.maxDurationMin.value;
    reasons.push({
      code: 'MAX_DURATION',
      message: `Book at most ${fmtMinutes(v)} at a time`,
      ruleId: rules.maxDurationMin.ruleId,
      params: { maxDurationMin: v },
    });
  }
  if (
    rules.openingHours &&
    !withinOpeningHours(startsAt, endsAt, input.timezone, rules.openingHours.value)
  ) {
    reasons.push({
      code: 'OUTSIDE_HOURS',
      message: describeHours(startsAt, input.timezone, rules.openingHours.value),
      ruleId: rules.openingHours.ruleId,
      params: {},
    });
  }
  if (rules.maxActivePerUser && input.activeCount >= rules.maxActivePerUser.value) {
    const v = rules.maxActivePerUser.value;
    reasons.push({
      code: 'MAX_ACTIVE',
      message: `You can hold at most ${v} upcoming booking${v === 1 ? '' : 's'} of this kind`,
      ruleId: rules.maxActivePerUser.ruleId,
      params: { maxActivePerUser: v, current: input.activeCount },
    });
  }
  return reasons.map((r) => ({ ...r, effect }));
}

/** The booking must sit inside one local day's opening interval. An end at local midnight counts as 24:00. */
export function withinOpeningHours(
  startsAt: Date,
  endsAt: Date,
  tz: string,
  hours: OpeningHours,
): boolean {
  const s = localParts(startsAt, tz);
  const lastMinute = localParts(new Date(endsAt.getTime() - 60_000), tz);
  if (lastMinute.date !== s.date) return false;
  const day = hours[s.weekday];
  if (!day) return false;
  const endMinutes = lastMinute.minutes + 1;
  return s.minutes >= clockMinutes(day.open) && endMinutes <= clockMinutes(day.close);
}

function describeHours(startsAt: Date, tz: string, hours: OpeningHours): string {
  const day = hours[localParts(startsAt, tz).weekday];
  return day ? `Open ${day.open}–${day.close} on this day (${tz})` : `Closed on this day (${tz})`;
}

// ------------------------------------------------------------------ approvals (T3.2)

export interface ApprovalRuleRow {
  id: string;
  name: string;
  resourceTypeId: string | null;
  locationId: string | null;
  resourceId: string | null;
  trigger: 'always' | 'cost_over';
  thresholdMinor: bigint | null;
}

export function formatMinor(minor: bigint, currency: string): string {
  const fmt = new Intl.NumberFormat('en-GB', { style: 'currency', currency });
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  return fmt.format(Number(minor) / 10 ** digits);
}

/** Every matching approval rule applies, not only the most specific one (ADR-0017). */
export function requiredApprovals(input: {
  target: RuleTarget;
  priceMinor: bigint;
  currency: string;
  rules: ApprovalRuleRow[];
}): PolicyReason[] {
  const out: PolicyReason[] = [];
  for (const rule of input.rules) {
    if (specificity(rule as unknown as RuleRow, input.target) < 0) continue;
    if (rule.trigger === 'always') {
      out.push({
        code: 'APPROVAL_REQUIRED',
        message: `An administrator approves these bookings (${rule.name})`,
        ruleId: rule.id,
        effect: 'needs_approval',
        params: {},
      });
    } else if (rule.thresholdMinor !== null && input.priceMinor > rule.thresholdMinor) {
      out.push({
        code: 'COST_OVER_THRESHOLD',
        message: `Costs more than ${formatMinor(rule.thresholdMinor, input.currency)}, so an administrator approves it`,
        ruleId: rule.id,
        effect: 'needs_approval',
        params: {
          thresholdMinor: Number(rule.thresholdMinor),
          priceMinor: Number(input.priceMinor),
        },
      });
    }
  }
  return out;
}

/**
 * Every reason for one item (T3.2): hard rules deny, soft rules and approval rules need approval.
 * Hard and soft rules are resolved separately, each "most specific scope wins" per field.
 * `activeCountFor` gives the user's holding bookings in a MAX_ACTIVE rule's scope (incl. the draft).
 */
export function itemPolicy(input: {
  now: Date;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  target: RuleTarget;
  rules: RuleRow[];
  approvalRules: ApprovalRuleRow[];
  priceMinor: bigint;
  currency: string;
  activeCountFor: (rule: RuleRow) => number;
}): PolicyReason[] {
  const run = (enforcement: RuleRow['enforcement']) => {
    const eff = effectiveRules(
      input.rules.filter((r) => r.enforcement === enforcement),
      input.target,
    );
    return evaluateRules(
      {
        now: input.now,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        timezone: input.timezone,
        rules: eff,
        activeCount: eff.maxActivePerUser ? input.activeCountFor(eff.maxActivePerUser.rule) : 0,
      },
      enforcement === 'hard' ? 'deny' : 'needs_approval',
    );
  };
  return [
    ...run('hard'),
    ...run('soft'),
    ...requiredApprovals({
      target: input.target,
      priceMinor: input.priceMinor,
      currency: input.currency,
      rules: input.approvalRules,
    }),
  ];
}

/** The MAX_ACTIVE rules (hard and soft) that apply to a target, so their counts can be loaded. */
export function maxActiveRules(rules: RuleRow[], target: RuleTarget): RuleRow[] {
  const out: RuleRow[] = [];
  for (const enforcement of ['hard', 'soft'] as const) {
    const eff = effectiveRules(
      rules.filter((r) => r.enforcement === enforcement),
      target,
    );
    if (eff.maxActivePerUser) out.push(eff.maxActivePerUser.rule);
  }
  return out;
}

export type Outcome = 'allowed' | 'denied' | 'needs_approval';

/** Any deny reason denies; otherwise any approval reason needs approval (ADR-0017). */
export function outcomeOf(reasons: PolicyReason[]): Outcome {
  if (reasons.some((r) => r.effect === 'deny')) return 'denied';
  return reasons.length > 0 ? 'needs_approval' : 'allowed';
}

/**
 * The rules that apply to one resource, resolved as a booking would resolve them (T5.3,
 * `explain_policy`): per field the most specific hard and soft rule, and every matching approval
 * rule. Pure; the assistant phrases it but never computes it.
 */
export function explainRules(input: {
  target: RuleTarget;
  rules: RuleRow[];
  approvalRules: ApprovalRuleRow[];
  currency: string;
}) {
  const values = (enforcement: RuleRow['enforcement']) => {
    const eff = effectiveRules(
      input.rules.filter((r) => r.enforcement === enforcement),
      input.target,
    );
    return Object.fromEntries(
      Object.entries(eff).map(([field, e]) => [field, { value: e.value, rule: e.rule.name }]),
    );
  };
  return {
    /** Breaking one of these refuses the booking. */
    hard: values('hard'),
    /** Breaking one of these sends the booking to an org admin for approval. */
    soft: values('soft'),
    approvals: input.approvalRules
      .filter((r) => specificity(r as unknown as RuleRow, input.target) >= 0)
      .map((r) =>
        r.trigger === 'always'
          ? { rule: r.name, when: 'always' as const }
          : {
              rule: r.name,
              when: 'cost_over' as const,
              threshold: formatMinor(r.thresholdMinor ?? 0n, input.currency),
            },
      ),
  };
}
export type PolicyExplanation = ReturnType<typeof explainRules>;
