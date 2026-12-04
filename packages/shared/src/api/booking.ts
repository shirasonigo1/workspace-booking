import { z } from 'zod';
import { BookingItemStatus, BookingMode, PriceModel } from '../domain/enums';
import { Money } from '../domain/money';
import { ApprovalBudget, BudgetImpact } from './budget';
import { OpeningHours, PolicyReason } from '../domain/policy';
import { CatalogResource } from './catalog';

/** ISO 8601 with an offset, on a whole minute (API.md §1). */
export const Instant = z.iso
  .datetime({ offset: true })
  .refine((s) => {
    const d = new Date(s);
    return d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  }, 'Times are booked to the minute')
  .transform((s) => new Date(s));

const Interval = { startsAt: Instant, endsAt: Instant };
/**
 * Zod 4 still runs object refinements when a field failed, so these see the raw string then.
 * Only judge parsed dates; the field's own issue is already reported.
 */
const bothDates = (v: {
  startsAt: unknown;
  endsAt: unknown;
}): v is { startsAt: Date; endsAt: Date } => v.startsAt instanceof Date && v.endsAt instanceof Date;
const endAfterStart = (v: { startsAt: unknown; endsAt: unknown }) =>
  !bothDates(v) || v.endsAt > v.startsAt;
const MAX_ITEM_MS = 31 * 24 * 3600_000;

// ------------------------------------------------------------ draft
export const BookingDraftItem = z
  .object({ resourceId: z.uuid(), ...Interval, quantity: z.int().min(1).max(10_000).default(1) })
  .refine(endAfterStart, { message: 'End must be after start', path: ['endsAt'] })
  .refine((v) => !bothDates(v) || v.endsAt.getTime() - v.startsAt.getTime() <= MAX_ITEM_MS, {
    message: 'A booking can be at most 31 days',
    path: ['endsAt'],
  });

export const BookingDraft = z.object({
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(2000).default(''),
  /** org_admin only: bump overlapping bookings of exclusive resources (D2). */
  override: z.boolean().default(false),
  /** The group that pays (ADR-0018); defaults to the primary group, then the only group. */
  budgetGroupId: z.uuid().optional(),
  items: z.array(BookingDraftItem).min(1).max(10),
});
export type BookingDraft = z.input<typeof BookingDraft>;
export type BookingDraftParsed = z.output<typeof BookingDraft>;

// ------------------------------------------------------- conflicts
export const Conflict = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('booking'),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    mine: z.boolean(),
    /** Only for org admins (D21), who may bump it (D2). */
    holderName: z.string().optional(),
    itemId: z.uuid().optional(),
  }),
  z.object({ kind: z.literal('external'), startsAt: z.iso.datetime(), endsAt: z.iso.datetime() }),
  z.object({ kind: z.literal('capacity'), requested: z.int(), available: z.int() }),
  /** Another item in the same draft overlaps this one on the same resource. */
  z.object({ kind: z.literal('draft'), otherIndex: z.int() }),
]);
export type Conflict = z.infer<typeof Conflict>;

export const Alternative = z.object({
  resourceId: z.uuid(),
  resourceName: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** same resource at another time, or another resource at the same time */
  kind: z.enum(['other_time', 'other_resource']),
});
export type Alternative = z.infer<typeof Alternative>;

// ---------------------------------------------------------- preview
export const PolicyOutcome = z.enum(['allowed', 'denied', 'needs_approval']);
export type PolicyOutcome = z.infer<typeof PolicyOutcome>;

export const PreviewItem = z.object({
  index: z.int(),
  resourceId: z.uuid(),
  available: z.boolean(),
  conflicts: z.array(Conflict),
  /** Items an org admin's override would cancel (D2). */
  wouldBump: z.int().default(0),
  policy: z.object({ outcome: PolicyOutcome, reasons: z.array(PolicyReason) }),
  price: Money,
  alternatives: z.array(Alternative).default([]),
});
export type PreviewItem = z.infer<typeof PreviewItem>;

export const BookingPreview = z.object({
  items: z.array(PreviewItem),
  total: Money,
  /** null when nothing in the draft has a price */
  budget: BudgetImpact.nullable(),
  /** true when every item is available and allowed, i.e. Confirm would succeed now. */
  canSubmit: z.boolean(),
});
export type BookingPreview = z.infer<typeof BookingPreview>;

// ---------------------------------------------------------- results
export const ApprovalStatus = z.enum(['pending', 'approved', 'rejected', 'expired', 'cancelled']);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

/** The approval an item needed, if any (ADR-0017). `reasons` are the policy's own words. */
export const ApprovalSummary = z.object({
  id: z.uuid(),
  status: ApprovalStatus,
  reasons: z.array(PolicyReason),
  decidedBy: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  decidedAt: z.iso.datetime().nullable(),
  comment: z.string().nullable(),
});
export type ApprovalSummary = z.infer<typeof ApprovalSummary>;

export const BookingItem = z.object({
  id: z.uuid(),
  requestId: z.uuid(),
  resource: z.object({
    id: z.uuid(),
    name: z.string(),
    typeName: z.string(),
    bookingMode: BookingMode,
    locationName: z.string().nullable(),
    priceModel: PriceModel,
  }),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** Display zone of the resource (resource → location → organisation). */
  timezone: z.string(),
  quantity: z.int(),
  status: BookingItemStatus,
  price: Money,
  holdExpiresAt: z.iso.datetime().nullable(),
  cancelReason: z.string().nullable(),
  /** Set on a pending change of another item (D9, ADR-0017). */
  replacesItemId: z.uuid().nullable(),
  approval: ApprovalSummary.nullable(),
  version: z.int(),
});
export type BookingItem = z.infer<typeof BookingItem>;

export const BookingRequest = z.object({
  id: z.uuid(),
  title: z.string(),
  notes: z.string(),
  source: z.enum(['manual', 'assistant']),
  requester: z.object({ id: z.uuid(), displayName: z.string() }),
  /** Who pays for the priced items (ADR-0018). */
  fundingGroup: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
  items: z.array(BookingItem),
  total: Money,
});
export type BookingRequest = z.infer<typeof BookingRequest>;

export const CreateBookingResponse = BookingRequest.extend({ bumpedItemIds: z.array(z.uuid()) });
export type CreateBookingResponse = z.infer<typeof CreateBookingResponse>;

export const BookingScope = z.enum(['upcoming', 'pending', 'past']);
export type BookingScope = z.infer<typeof BookingScope>;
export const BookingRequestList = z.object({
  items: z.array(BookingRequest),
  nextCursor: z.string().nullable(),
});
export type BookingRequestList = z.infer<typeof BookingRequestList>;

export const ModifyItemRequest = z
  .object({
    ifVersion: z.int().min(1),
    startsAt: Instant.optional(),
    endsAt: Instant.optional(),
    quantity: z.int().min(1).max(10_000).optional(),
  })
  .refine((v) => v.startsAt || v.endsAt || v.quantity, 'Nothing to change');
export type ModifyItemRequest = z.input<typeof ModifyItemRequest>;

export const CancelRequest = z.object({ reason: z.string().trim().max(500).optional() });
export type CancelRequest = z.input<typeof CancelRequest>;

// ----------------------------------------------------- availability
export const BusySlot = z.object({
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  kind: z.enum(['booking', 'external']),
  /** pooled: units used by this booking */
  quantity: z.int(),
  mine: z.boolean(),
  holderName: z.string().optional(),
});
export type BusySlot = z.infer<typeof BusySlot>;

export const Availability = z.object({
  resourceId: z.uuid(),
  bookingMode: BookingMode,
  quantity: z.int(),
  timezone: z.string(),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  busy: z.array(BusySlot),
  /** Effective opening hours, if any rule sets them. Outside them the resource is closed. */
  openingHours: OpeningHours.nullable(),
});
export type Availability = z.infer<typeof Availability>;

export const AvailabilitySearchRequest = z
  .object({
    typeId: z.uuid(),
    locationId: z.uuid().optional(),
    ...Interval,
    quantity: z.int().min(1).max(10_000).default(1),
    minCapacity: z.int().min(1).max(100_000).optional(),
    alternatives: z.boolean().default(false),
  })
  .refine(endAfterStart, { message: 'End must be after start', path: ['endsAt'] });
export type AvailabilitySearchRequest = z.input<typeof AvailabilitySearchRequest>;

export const AvailabilitySearchResponse = z.object({
  items: z.array(z.object({ resource: CatalogResource, freeQuantity: z.int() })),
  /** Only when asked and nothing is free: the same request shifted in time. */
  alternatives: z.array(Alternative),
});
export type AvailabilitySearchResponse = z.infer<typeof AvailabilitySearchResponse>;

// ---------------------------------------------------- notifications
export const NotificationItem = z.object({
  id: z.uuid(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  link: z.string().nullable(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});
export type NotificationItem = z.infer<typeof NotificationItem>;
export const NotificationList = z.object({
  items: z.array(NotificationItem),
  unreadCount: z.int(),
  nextCursor: z.string().nullable(),
});
export type NotificationList = z.infer<typeof NotificationList>;

// ---------------------------------------------------- admin: rules
const RuleNumbers = {
  minLeadMinutes: z.int().min(0).max(525_600).nullable(),
  maxLeadDays: z.int().min(0).max(3650).nullable(),
  minDurationMin: z.int().min(0).max(44_640).nullable(),
  maxDurationMin: z.int().min(1).max(44_640).nullable(),
  openingHours: OpeningHours.nullable(),
  maxActivePerUser: z.int().min(1).max(1000).nullable(),
};
export const RuleScope = z.object({
  kind: z.enum(['organization', 'resource_type', 'location', 'resource']),
  id: z.uuid().nullable(),
});
export type RuleScope = z.infer<typeof RuleScope>;

/** hard: a booking that breaks the rule is refused. soft: it needs an org admin's approval (ADR-0017). */
export const RuleEnforcement = z.enum(['hard', 'soft']);
export type RuleEnforcement = z.infer<typeof RuleEnforcement>;

export const BookingRule = z.object({
  id: z.uuid(),
  name: z.string(),
  scope: RuleScope,
  enforcement: RuleEnforcement,
  ...RuleNumbers,
});
export type BookingRule = z.infer<typeof BookingRule>;
export const BookingRuleList = z.object({ items: z.array(BookingRule) });
export type BookingRuleList = z.infer<typeof BookingRuleList>;

const durationsOrdered = (v: { minDurationMin?: number | null; maxDurationMin?: number | null }) =>
  v.minDurationMin == null || v.maxDurationMin == null || v.minDurationMin <= v.maxDurationMin;
const scopeShape = (s: RuleScope) => (s.kind === 'organization') === (s.id === null);

export const CreateBookingRuleRequest = z
  .object({
    name: z.string().trim().min(1).max(120),
    scope: RuleScope.refine(
      scopeShape,
      'An organisation-wide rule has no id; other scopes need one',
    ),
    minLeadMinutes: RuleNumbers.minLeadMinutes.default(null),
    maxLeadDays: RuleNumbers.maxLeadDays.default(null),
    minDurationMin: RuleNumbers.minDurationMin.default(null),
    maxDurationMin: RuleNumbers.maxDurationMin.default(null),
    openingHours: RuleNumbers.openingHours.default(null),
    maxActivePerUser: RuleNumbers.maxActivePerUser.default(null),
    enforcement: RuleEnforcement.default('hard'),
  })
  .refine(durationsOrdered, {
    message: 'Minimum duration is above the maximum',
    path: ['minDurationMin'],
  });
export type CreateBookingRuleRequest = z.input<typeof CreateBookingRuleRequest>;

export const UpdateBookingRuleRequest = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    minLeadMinutes: RuleNumbers.minLeadMinutes.optional(),
    maxLeadDays: RuleNumbers.maxLeadDays.optional(),
    minDurationMin: RuleNumbers.minDurationMin.optional(),
    maxDurationMin: RuleNumbers.maxDurationMin.optional(),
    openingHours: RuleNumbers.openingHours.optional(),
    maxActivePerUser: RuleNumbers.maxActivePerUser.optional(),
    enforcement: RuleEnforcement.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateBookingRuleRequest = z.input<typeof UpdateBookingRuleRequest>;

// ------------------------------------------------ admin: approval rules
/** always: every booking in scope needs approval. cost_over: when the item costs more than the threshold. */
export const ApprovalTrigger = z.enum(['always', 'cost_over']);
export type ApprovalTrigger = z.infer<typeof ApprovalTrigger>;
const Threshold = z.int().min(0).max(1_000_000_000_00);

export const ApprovalRule = z.object({
  id: z.uuid(),
  name: z.string(),
  scope: RuleScope,
  trigger: ApprovalTrigger,
  /** Minor units of the organisation currency; only for cost_over. */
  thresholdMinor: z.int().nullable(),
});
export type ApprovalRule = z.infer<typeof ApprovalRule>;
export const ApprovalRuleList = z.object({ items: z.array(ApprovalRule) });
export type ApprovalRuleList = z.infer<typeof ApprovalRuleList>;

export const CreateApprovalRuleRequest = z
  .object({
    name: z.string().trim().min(1).max(120),
    scope: RuleScope.refine(
      scopeShape,
      'An organisation-wide rule has no id; other scopes need one',
    ),
    trigger: ApprovalTrigger,
    thresholdMinor: Threshold.nullable().default(null),
  })
  .refine((v) => (v.trigger === 'cost_over') === (v.thresholdMinor !== null), {
    message: 'A cost rule needs a threshold; an "always" rule has none',
    path: ['thresholdMinor'],
  });
export type CreateApprovalRuleRequest = z.input<typeof CreateApprovalRuleRequest>;

/** Scope and trigger are fixed once created; delete and recreate to change them. */
export const UpdateApprovalRuleRequest = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    thresholdMinor: Threshold.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateApprovalRuleRequest = z.input<typeof UpdateApprovalRuleRequest>;

// ---------------------------------------------------- approvals (T3.4)
export const ApprovalScope = z.enum(['pending', 'decided']);
export type ApprovalScope = z.infer<typeof ApprovalScope>;

export const ApprovalQueueItem = ApprovalSummary.extend({
  createdAt: z.iso.datetime(),
  requester: z.object({ id: z.uuid(), displayName: z.string() }),
  request: z.object({ id: z.uuid(), title: z.string() }),
  item: BookingItem,
  /** null for a free item */
  budget: ApprovalBudget.nullable(),
});
export type ApprovalQueueItem = z.infer<typeof ApprovalQueueItem>;
export const ApprovalQueue = z.object({
  items: z.array(ApprovalQueueItem),
  nextCursor: z.string().nullable(),
});
export type ApprovalQueue = z.infer<typeof ApprovalQueue>;

export const ApproveRequest = z.object({ comment: z.string().trim().max(500).optional() });
export type ApproveRequest = z.input<typeof ApproveRequest>;
/** A rejection always says why (UX_DESIGN §4.3). */
export const RejectRequest = z.object({ comment: z.string().trim().min(1, 'Say why').max(500) });
export type RejectRequest = z.input<typeof RejectRequest>;

// ---------------------------------------------------- policy simulator (T3.7)
export const SimulateRequest = z.object({ userId: z.uuid(), draft: BookingDraft });
export type SimulateRequest = z.input<typeof SimulateRequest>;
export const SimulationResult = BookingPreview.extend({
  user: z.object({ id: z.uuid(), displayName: z.string() }),
});
export type SimulationResult = z.infer<typeof SimulationResult>;
