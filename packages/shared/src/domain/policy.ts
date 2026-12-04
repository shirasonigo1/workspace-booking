import { z } from 'zod';

/** Why the policy engine allowed, denied or flagged something. The UI and assistant render these; neither invents its own. */
export const PolicyReasonCode = z.enum([
  'NO_ACCESS',
  'IN_PAST',
  'LEAD_TIME',
  'MAX_LEAD',
  'MIN_DURATION',
  'MAX_DURATION',
  'OUTSIDE_HOURS',
  'MAX_ACTIVE',
  /** The paying group's budget can't cover it; an org admin approves the extra spend (D12). */
  'OVER_BUDGET',
  /** A priced item with no group to pay for it (ADR-0018). */
  'NO_BUDGET_GROUP',
  'COST_OVER_THRESHOLD',
  /** An approval rule of trigger `always` covers this resource (ADR-0017). */
  'APPROVAL_REQUIRED',
]);
export type PolicyReasonCode = z.infer<typeof PolicyReasonCode>;

export const PolicyReason = z.object({
  code: PolicyReasonCode,
  message: z.string(),
  ruleId: z.uuid().optional(),
  /** deny: the item can't be booked. needs_approval: an org admin must approve it (ADR-0017). */
  effect: z.enum(['deny', 'needs_approval']).default('deny'),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});
export type PolicyReason = z.infer<typeof PolicyReason>;

export const Weekday = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export type Weekday = z.infer<typeof Weekday>;

/** "HH:MM", 00:00–24:00. 24:00 means end of day. */
const ClockTime = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'HH:MM, e.g. 08:30');

export const DayHours = z
  .object({ open: ClockTime, close: ClockTime })
  .refine((h) => h.open < h.close, 'Opening time must be before closing time');

/** Per weekday in the resource's time zone. A day that is not listed is closed. */
export const OpeningHours = z.partialRecord(Weekday, DayHours);
export type OpeningHours = z.infer<typeof OpeningHours>;

/** "08:30" → 510 */
export const clockMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
