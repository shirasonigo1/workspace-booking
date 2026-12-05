import { z } from 'zod';
import {
  type Alternative,
  type ApprovalQueue,
  type ApprovalQueueItem,
  ApprovalScope,
  ApproveRequest,
  type Availability,
  AvailabilitySearchRequest,
  type AvailabilitySearchResponse,
  BookingDraft,
  type BookingDraftParsed,
  type BookingItem,
  type BookingPreview,
  type BookingRequest,
  type BookingRequestList,
  BookingScope,
  CancelRequest,
  type Conflict,
  type CreateBookingResponse,
  ModifyItemRequest,
  type ApprovalSummary,
  type ApprovalBudget,
  PolicyReason,
  type PreviewItem,
  RejectRequest,
  SimulateRequest,
  type SimulationResult,
} from '@wb/shared';
import type { Clock } from '../../platform/clock';
import type { RequestContext } from '../../platform/context';
import { decodeCursor, encodeCursor } from '../../platform/cursor';
import {
  type Db,
  type DbClient,
  isBookingOverlap,
  isUniqueViolation,
  type Tx,
} from '../../platform/db';
import {
  AppError,
  forbidden,
  invalidState,
  notFound,
  validationFailed,
} from '../../platform/errors';
import { type Idempotency, idempotency, keyInProgress } from '../../platform/idempotency';
import { enqueue } from '../../platform/outbox';
import { recordAudit } from '../audit/service';
import type { BookableResource, CatalogService } from '../catalog';
import type { ApprovalsService } from '../approvals';
import type { Actor, BudgetOrg, BudgetService, Evaluation, ItemMove } from '../budget';
import { NOTIFY_TOPIC, type NotifyPayload } from '../notifications';
import {
  type ApprovalRuleRow,
  effectiveRules,
  itemPolicy,
  maxActiveRules,
  type Outcome,
  outcomeOf,
  type PolicyService,
  type RuleRow,
  specificity,
} from '../policy';
import {
  checkItem,
  type CheckResult,
  type ExistingItem,
  type Interval,
  overlaps,
} from './availability';
import { priceItem } from './pricing';
import { bookingRepository, type ItemRow, type RequestRow } from './repository';

export interface BookingDeps {
  db: Db;
  clock: Clock;
  catalog: CatalogService;
  policy: PolicyService;
  approvals: ApprovalsService;
  budget: BudgetService;
  /** Org admins to tell about new approval requests (D6). */
  adminIds: (orgId: string) => Promise<string[]>;
  /** Acting as another user of the organisation, read-only (policy simulator). */
  contextFor: (
    ctx: RequestContext,
    userId: string,
  ) => Promise<{ ctx: RequestContext; displayName: string }>;
  /** Called after a commit that wrote outbox events (ADR-0015). */
  afterCommit: () => void;
}

const MAX_WINDOW_MS = 31 * 24 * 3600_000;
const SHIFTS_MIN = [30, -30, 60, -60, 90, -90, 120, -120];
const TX = { maxWait: 10_000, timeout: 20_000 } as const;
/** D1: a pending item holds its slot this long, never past its start. */
const HOLD_MS = 48 * 3600_000;
const holdUntil = (now: Date, startsAt: Date) =>
  new Date(Math.min(now.getTime() + HOLD_MS, startsAt.getTime()));

const isOrgAdmin = (ctx: RequestContext) => ctx.roles.includes('org_admin');
const iso = (d: Date) => d.toISOString();

interface DraftItem {
  resourceId: string;
  startsAt: Date;
  endsAt: Date;
  quantity: number;
}

interface Assessment {
  reasons: PolicyReason[];
  outcome: Outcome;
  check: CheckResult;
  priceMinor: bigint;
}

/** Everything the policy needs for a booking, loaded once per call (T3.2). */
interface Policies {
  booking: RuleRow[];
  approval: ApprovalRuleRow[];
  currency: string;
}
const denyReasons = (a: Assessment) => a.reasons.filter((r) => r.effect === 'deny');

/** Adds the budget's reasons (OVER_BUDGET, NO_BUDGET_GROUP) to each item's policy (ADR-0018). */
function withBudget(assessed: Assessment[], ev: Evaluation) {
  ev.reasons.forEach((r, i) => {
    if (!r) return;
    assessed[i]!.reasons.push(r);
    assessed[i]!.outcome = outcomeOf(assessed[i]!.reasons);
  });
}

/** Where an item stands for the ledger (ADR-0018 §5). */
const holdingState = (status: BookingItem['status']) =>
  status === 'confirmed' ? 'confirmed' : status === 'pending_approval' ? 'pending' : 'none';

/** Items that stopped holding: release a reservation or refund a commit. */
const releaseMoves = (
  rows: {
    id: string;
    budgetId: string | null;
    priceMinor: bigint;
    status: BookingItem['status'];
  }[],
): ItemMove[] =>
  rows.map((r) => ({
    itemId: r.id,
    budgetId: r.budgetId,
    amount: r.priceMinor,
    from: holdingState(r.status),
    to: 'none' as const,
  }));

/** Thrown inside a booking transaction; turned into a 409 with alternatives after rollback. */
class ConflictSignal extends Error {
  constructor(readonly items: { index: number; conflicts: Conflict[] }[]) {
    super('conflict');
  }
}

export function bookingService(deps: BookingDeps) {
  const { db, clock, catalog, policy, approvals, budget } = deps;
  const repo = bookingRepository(db);
  const idem: Idempotency = idempotency(db);

  async function loadPolicies(orgId: string, currency: string): Promise<Policies> {
    const booking = await policy.rulesForOrg(orgId);
    const approval = await policy.approvalRulesForOrg(orgId);
    return { booking, approval, currency };
  }

  // ------------------------------------------------------------------ helpers
  async function loadResources(ctx: RequestContext, ids: string[]) {
    const { org, items } = await catalog.bookableForBooking(ctx, { ids: [...new Set(ids)] });
    const byId = new Map(items.map((r) => [r.id, r]));
    return { org, byId };
  }

  function requireResource(byId: Map<string, BookableResource>, id: string, index?: number) {
    const r = byId.get(id);
    if (!r) {
      // Not bookable looks the same as missing (D21); another organisation's id is a 404 too.
      throw new AppError(
        'NOT_FOUND',
        'Resource not found',
        index === undefined ? undefined : { index },
      );
    }
    return r;
  }

  function quantityIssues(items: DraftItem[], byId: Map<string, BookableResource>) {
    const issues: { path: (string | number)[]; message: string }[] = [];
    items.forEach((it, i) => {
      const r = byId.get(it.resourceId);
      if (r?.bookingMode === 'exclusive' && it.quantity !== 1) {
        issues.push({
          path: ['items', i, 'quantity'],
          message: `${r.name} is booked one at a time`,
        });
      }
    });
    if (issues.length > 0) throw validationFailed('Invalid quantity', issues);
  }

  /** Policy + availability + price for every item, reading through `client` (a transaction when creating). */
  async function assess(
    client: DbClient,
    ctx: RequestContext,
    items: DraftItem[],
    byId: Map<string, BookableResource>,
    pol: Policies,
    now: Date,
    excludeIds: string[] = [],
  ): Promise<Assessment[]> {
    const r = bookingRepository(client);
    const ids = [...new Set(items.map((i) => i.resourceId))];
    const from = new Date(Math.min(...items.map((i) => i.startsAt.getTime())));
    const to = new Date(Math.max(...items.map((i) => i.endsAt.getTime())));
    // One after the other: `client` may be a transaction, which is a single connection.
    const holding = await r.holdingOverlapping(ctx.orgId, ids, from, to, now, excludeIds);
    const blocks = await r.busyBlocks(ctx.orgId, ids, from, to);
    const existing: (ExistingItem & { resourceId: string })[] = holding.map((h) => ({
      id: h.id,
      resourceId: h.resourceId,
      startsAt: h.startsAt,
      endsAt: h.endsAt,
      quantity: h.quantity,
      requesterId: h.request.requesterId,
      holderName: h.request.requester.displayName,
    }));

    const activeCache = new Map<string, number>();
    const out: Assessment[] = [];
    for (const [index, item] of items.entries()) {
      const res = byId.get(item.resourceId)!;
      // MAX_ACTIVE counts the user's holding bookings in the rule's scope, plus earlier draft items.
      const counts = new Map<string, number>();
      for (const rule of maxActiveRules(pol.booking, res)) {
        if (!activeCache.has(rule.id)) {
          activeCache.set(
            rule.id,
            await r.countActive(ctx.orgId, ctx.userId, rule, now, excludeIds),
          );
        }
        const prior = items
          .slice(0, index)
          .filter((p) => specificity(rule, byId.get(p.resourceId)!) >= 0).length;
        counts.set(rule.id, activeCache.get(rule.id)! + prior);
      }
      const check = checkItem({
        bookingMode: res.bookingMode,
        capacityUnits: res.quantity,
        item,
        existing: existing.filter((x) => x.resourceId === res.id),
        blocks: blocks.filter((b) => b.resourceId === res.id),
        draftPrior: items
          .slice(0, index)
          .map((p, i) => ({ ...p, index: i }))
          .filter((p) => p.resourceId === res.id),
        userId: ctx.userId,
        isOrgAdmin: isOrgAdmin(ctx),
      });
      const priceMinor = priceItem({
        ...res,
        quantity: item.quantity,
        startsAt: item.startsAt,
        endsAt: item.endsAt,
      });
      const reasons = itemPolicy({
        now,
        startsAt: item.startsAt,
        endsAt: item.endsAt,
        timezone: res.timezone,
        target: res,
        rules: pol.booking,
        approvalRules: pol.approval,
        priceMinor,
        currency: pol.currency,
        activeCountFor: (rule) => counts.get(rule.id) ?? 0,
      });
      out.push({ reasons, outcome: outcomeOf(reasons), check, priceMinor });
    }
    return out;
  }

  /** Same resource at nearby times, then similar resources at the same time (T2.4). Rules are applied, capacity too. */
  async function alternatives(
    ctx: RequestContext,
    item: DraftItem,
    res: BookableResource,
    pol: Policies,
    now: Date,
    excludeIds: string[] = [],
  ): Promise<Alternative[]> {
    const out: Alternative[] = [];
    // Times and resources that would need approval are still offered; only denied ones are not.
    const fits = async (candidate: DraftItem, r: BookableResource) => {
      const [a] = await assess(db, ctx, [candidate], new Map([[r.id, r]]), pol, now, excludeIds);
      return a!.outcome !== 'denied' && a!.check.conflicts.length === 0;
    };
    for (const shift of SHIFTS_MIN) {
      if (out.length >= 3) break;
      const ms = shift * 60_000;
      const c = {
        ...item,
        startsAt: new Date(item.startsAt.getTime() + ms),
        endsAt: new Date(item.endsAt.getTime() + ms),
      };
      if (await fits(c, res)) {
        out.push({
          resourceId: res.id,
          resourceName: res.name,
          startsAt: iso(c.startsAt),
          endsAt: iso(c.endsAt),
          kind: 'other_time',
        });
      }
    }
    const { items: similar } = await catalog.bookableForBooking(ctx, {
      resourceTypeId: res.resourceTypeId,
      ...(res.locationId && { locationId: res.locationId }),
      ...(res.capacity && { minCapacity: res.capacity }),
    });
    let others = 0;
    for (const s of similar) {
      if (others >= 3) break;
      if (s.id === res.id) continue;
      if (await fits({ ...item, resourceId: s.id }, s)) {
        out.push({
          resourceId: s.id,
          resourceName: s.name,
          startsAt: iso(item.startsAt),
          endsAt: iso(item.endsAt),
          kind: 'other_resource',
        });
        others++;
      }
    }
    return out;
  }

  function parseDraft(ctx: RequestContext, body: unknown): BookingDraftParsed {
    const draft = BookingDraft.parse(body);
    if (draft.override && !isOrgAdmin(ctx))
      throw forbidden('Only organisation admins can override bookings');
    return draft;
  }

  // ---------------------------------------------------------- availability
  const AvailabilityQuery = z
    .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
    .transform((v) => ({ from: new Date(v.from), to: new Date(v.to) }))
    .refine((v) => v.to > v.from && v.to.getTime() - v.from.getTime() <= MAX_WINDOW_MS, {
      message: '`to` must be after `from`, at most 31 days later',
      path: ['to'],
    });

  async function availability(
    ctx: RequestContext,
    resourceId: string,
    query: unknown,
  ): Promise<Availability> {
    const { from, to } = AvailabilityQuery.parse(query);
    const { byId } = await loadResources(ctx, [resourceId]);
    const res = requireResource(byId, resourceId);
    const now = clock.now();
    const [holding, blocks, rules] = await Promise.all([
      repo.holdingOverlapping(ctx.orgId, [res.id], from, to, now),
      repo.busyBlocks(ctx.orgId, [res.id], from, to),
      policy.rulesForOrg(ctx.orgId),
    ]);
    const admin = isOrgAdmin(ctx);
    const busy = [
      ...holding.map((h) => {
        const mine = h.request.requesterId === ctx.userId;
        return {
          startsAt: iso(h.startsAt),
          endsAt: iso(h.endsAt),
          kind: 'booking' as const,
          quantity: h.quantity,
          mine,
          ...(admin && !mine && { holderName: h.request.requester.displayName }),
        };
      }),
      ...blocks.map((b) => ({
        startsAt: iso(b.startsAt),
        endsAt: iso(b.endsAt),
        kind: 'external' as const,
        quantity: res.quantity,
        mine: false,
      })),
    ].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return {
      resourceId: res.id,
      bookingMode: res.bookingMode,
      quantity: res.quantity,
      timezone: res.timezone,
      from: iso(from),
      to: iso(to),
      busy: res.bookingMode === 'order' ? [] : busy,
      // Closed = a hard rule's hours. Soft hours don't close anything; they need approval.
      openingHours:
        effectiveRules(
          rules.filter((x) => x.enforcement === 'hard'),
          res,
        ).openingHours?.value ?? null,
    };
  }

  async function search(ctx: RequestContext, body: unknown): Promise<AvailabilitySearchResponse> {
    const q = AvailabilitySearchRequest.parse(body);
    const now = clock.now();
    const { org, items: candidates } = await catalog.bookableForBooking(ctx, {
      resourceTypeId: q.typeId,
      ...(q.locationId && { locationId: q.locationId }),
      ...(q.minCapacity && { minCapacity: q.minCapacity }),
    });
    const pol = await loadPolicies(ctx.orgId, org.currency);
    const free = async (startsAt: Date, endsAt: Date) => {
      const found: { resource: BookableResource; freeQuantity: number }[] = [];
      for (const r of candidates) {
        if (r.bookingMode === 'exclusive' && q.quantity !== 1) continue;
        const [a] = await assess(
          db,
          ctx,
          [{ resourceId: r.id, startsAt, endsAt, quantity: q.quantity }],
          new Map([[r.id, r]]),
          pol,
          now,
        );
        if (a!.check.conflicts.length === 0 && a!.outcome !== 'denied')
          found.push({ resource: r, freeQuantity: a!.check.freeQuantity });
      }
      // Best fit first: the smallest room that is big enough, then by name.
      return found.sort(
        (a, b) =>
          (a.resource.capacity ?? Infinity) - (b.resource.capacity ?? Infinity) ||
          a.resource.name.localeCompare(b.resource.name),
      );
    };
    const now_ = await free(q.startsAt, q.endsAt);
    const alts: Alternative[] = [];
    if (q.alternatives && now_.length === 0) {
      for (const shift of SHIFTS_MIN) {
        if (alts.length >= 4) break;
        const ms = shift * 60_000;
        const s = new Date(q.startsAt.getTime() + ms);
        const e = new Date(q.endsAt.getTime() + ms);
        const [best] = await free(s, e);
        if (best)
          alts.push({
            resourceId: best.resource.id,
            resourceName: best.resource.name,
            startsAt: iso(s),
            endsAt: iso(e),
            kind: 'other_time',
          });
      }
    }
    return {
      items: now_.map((f) => ({
        resource: f.resource.catalog,
        freeQuantity: Math.min(f.freeQuantity, 1_000_000),
      })),
      alternatives: alts,
    };
  }

  // --------------------------------------------------------------- preview
  async function preview(ctx: RequestContext, body: unknown): Promise<BookingPreview> {
    const draft = parseDraft(ctx, body);
    const { org, byId } = await loadResources(
      ctx,
      draft.items.map((i) => i.resourceId),
    );
    draft.items.forEach((it, i) => requireResource(byId, it.resourceId, i));
    return previewAs(ctx, draft, org, byId, new Set());
  }

  /**
   * "Why can't Dana book this?" (T3.7): the preview as another user would see it. Resources they
   * have no access to are still assessed, with a NO_ACCESS denial in front. Writes nothing.
   */
  async function simulate(ctx: RequestContext, body: unknown): Promise<SimulationResult> {
    const input = SimulateRequest.parse(body);
    const as = await deps.contextFor(ctx, input.userId);
    const draft = { ...input.draft, override: false };
    const ids = draft.items.map((i) => i.resourceId);
    const { org, byId } = await catalog
      .activeForSimulation(ctx, [...new Set(ids)])
      .then((r) => ({ org: r.org, byId: new Map(r.items.map((x) => [x.id, x])) }));
    draft.items.forEach((it, i) => requireResource(byId, it.resourceId, i));
    const visible = (await loadResources(as.ctx, ids)).byId;
    const noAccess = new Set(ids.filter((id) => !visible.has(id)));
    const result = await previewAs(as.ctx, draft, org, byId, noAccess);
    // Who holds a slot is for org admins only (D21), whoever is being simulated.
    if (!isOrgAdmin(ctx)) {
      for (const it of result.items) {
        it.conflicts = it.conflicts.map((c) =>
          c.kind === 'booking'
            ? { kind: c.kind, startsAt: c.startsAt, endsAt: c.endsAt, mine: c.mine }
            : c,
        );
      }
    }
    return { user: { id: as.ctx.userId, displayName: as.displayName }, ...result };
  }

  async function previewAs(
    ctx: RequestContext,
    draft: BookingDraftParsed,
    org: { timezone: string; currency: string },
    byId: Map<string, BookableResource>,
    noAccess: Set<string>,
  ): Promise<BookingPreview> {
    const now = clock.now();
    quantityIssues(draft.items, byId);
    const pol = await loadPolicies(ctx.orgId, org.currency);
    const assessed = await assess(db, ctx, draft.items, byId, pol, now);
    const ev = await budget.evaluate(
      db,
      ctx.orgId,
      await budget.getOrg(ctx.orgId),
      await budget.payer(ctx.orgId, ctx.userId, draft.budgetGroupId),
      assessed.map((a, i) => ({ startsAt: draft.items[i]!.startsAt, amount: a.priceMinor })),
    );
    withBudget(assessed, ev);
    for (const [index, a] of assessed.entries()) {
      if (!noAccess.has(draft.items[index]!.resourceId)) continue;
      a.reasons.unshift({
        code: 'NO_ACCESS',
        message: "None of this person's groups may book this resource",
        params: {},
        effect: 'deny',
      });
      a.outcome = 'denied';
    }

    const items: PreviewItem[] = [];
    for (const [index, a] of assessed.entries()) {
      const it = draft.items[index]!;
      const bumping = draft.override && a.check.bumpable;
      const available = a.check.conflicts.length === 0 || bumping;
      items.push({
        index,
        resourceId: it.resourceId,
        available,
        conflicts: a.check.conflicts,
        wouldBump: bumping ? a.check.bumpIds.length : 0,
        policy: { outcome: a.outcome, reasons: a.reasons },
        price: { amountMinor: Number(a.priceMinor), currency: org.currency },
        alternatives:
          available || noAccess.has(it.resourceId)
            ? []
            : await alternatives(ctx, it, byId.get(it.resourceId)!, pol, now),
      });
    }
    return {
      items,
      total: {
        amountMinor: Number(assessed.reduce((s, a) => s + a.priceMinor, 0n)),
        currency: org.currency,
      },
      budget: ev.impact,
      // Items that need approval can be submitted; they become pending (D1).
      canSubmit: items.every((i) => i.available && i.policy.outcome !== 'denied'),
    };
  }

  type Org = { timezone: string; currency: string };
  type Describable = Pick<ItemRow, 'resource' | 'startsAt' | 'endsAt'>;
  const describe = (i: Describable, org: Org) =>
    `${i.resource.name} ${formatRange(i.startsAt, i.endsAt, itemZone(i, org))}`;

  /** The requester hears what was confirmed and what waits; org admins hear what to decide (D6). */
  async function notifyCreated(
    tx: Tx,
    ctx: RequestContext,
    org: Org,
    row: RequestRow,
    adminIds: string[],
  ) {
    const confirmed = row.items.filter((i) => i.status === 'confirmed');
    const pending = row.items.filter((i) => i.status === 'pending_approval');
    const link = `/bookings/${row.id}`;
    if (pending.length === 0) {
      await notify(tx, ctx.orgId, {
        userId: ctx.userId,
        kind: 'booking.confirmed',
        title: 'Booking confirmed',
        body: `${row.title}: ${confirmed.map((i) => describe(i, org)).join('; ')}`,
        link,
      });
      return;
    }
    const parts = [
      confirmed.length > 0 && `Confirmed: ${confirmed.map((i) => describe(i, org)).join('; ')}.`,
      `Waiting for an administrator's approval: ${pending.map((i) => describe(i, org)).join('; ')}.`,
    ].filter(Boolean);
    await notify(tx, ctx.orgId, {
      userId: ctx.userId,
      kind: 'booking.pending',
      title: 'Booking request sent',
      body: `${row.title}: ${parts.join(' ')}`,
      link,
    });
    await notifyAdmins(tx, ctx, adminIds, row.requester.displayName, pending, org);
  }

  async function notifyAdmins(
    tx: Tx,
    ctx: RequestContext,
    adminIds: string[],
    requesterName: string,
    pending: Describable[],
    org: Org,
  ) {
    for (const adminId of adminIds) {
      if (adminId === ctx.userId) continue; // nobody approves their own request (D6)
      await notify(tx, ctx.orgId, {
        userId: adminId,
        kind: 'approval.requested',
        title: pending.length === 1 ? 'Approval needed' : `${pending.length} approvals needed`,
        body: `${requesterName}: ${pending.map((i) => describe(i, org)).join('; ')}`,
        link: '/approvals',
      });
    }
  }

  /**
   * Lazy hold expiry (ADR-0015): overdue pending items on these resources (or the whole
   * organisation for `null`) expire, their approval tasks too, and requesters are told.
   */
  async function expireIn(tx: Tx, ctx: Actor, org: Org, resourceIds: string[] | null, now: Date) {
    const expired = await bookingRepository(tx).expireOverdue(tx, ctx.orgId, resourceIds, now);
    await budget.move(tx, ctx, releaseMoves(expired));
    await approvals.closeForItems(
      tx,
      ctx.orgId,
      expired.map((e) => e.id),
      'expired',
      now,
    );
    for (const e of expired) {
      await notify(tx, ctx.orgId, {
        userId: e.request.requesterId,
        kind: 'booking.expired',
        title: e.replacesItemId ? 'Your change expired' : 'Your request expired',
        body: `${describe(e, org)} was not approved in time${e.replacesItemId ? '; your booking stays as it was.' : ', so the slot was released.'}`,
        link: `/bookings/${e.requestId}`,
      });
    }
    return expired;
  }

  // ---------------------------------------------------------------- create
  async function create(
    ctx: RequestContext,
    body: unknown,
    idempotencyKey: string | undefined,
  ): Promise<{ status: number; body: unknown }> {
    idem.require(idempotencyKey);
    const draft = parseDraft(ctx, body);
    const requestHash = idem.hash(draft);
    const now = clock.now();

    const replay = () => idem.stored(db, ctx, idempotencyKey, requestHash);
    await idem.deleteExpired(ctx, idempotencyKey, now);
    const earlier = await replay();
    if (earlier) return earlier;

    const { org, byId } = await loadResources(
      ctx,
      draft.items.map((i) => i.resourceId),
    );
    draft.items.forEach((it, i) => requireResource(byId, it.resourceId, i));
    quantityIssues(draft.items, byId);
    const pol = await loadPolicies(ctx.orgId, org.currency);
    const adminIds = await deps.adminIds(ctx.orgId);
    const resourceIds = [...byId.keys()];
    const bOrg = await budget.getOrg(ctx.orgId);
    const payer = await budget.payer(ctx.orgId, ctx.userId, draft.budgetGroupId);
    // Known before any lock, so the budgets can be locked first (ADR-0018 §7).
    const periods = draft.items.map((it) =>
      priceItem({ ...byId.get(it.resourceId)!, ...it }) > 0n
        ? budget.periodOf(bOrg, it.startsAt)
        : null,
    );
    const window = {
      from: new Date(Math.min(...draft.items.map((i) => i.startsAt.getTime()))),
      to: new Date(Math.max(...draft.items.map((i) => i.endsAt.getTime()))),
    };
    let insertingIndex = -1;

    try {
      const result = await db.$transaction(async (tx) => {
        const r = bookingRepository(tx);
        // A concurrent request with the same key waits here, then fails on the unique key → replay.
        await idem.insert(tx, ctx, idempotencyKey, requestHash, now);
        const budgetIds = await budget.lockForBooking(
          tx,
          ctx.orgId,
          payer?.id ?? null,
          periods,
          await r.budgetIdsNear(ctx.orgId, resourceIds, now, draft.override ? window : undefined),
        );
        // Pooled capacity is a locked sum; exclusive stays optimistic (ADR-0007, owner's choice).
        await r.lockResources(
          tx,
          ctx.orgId,
          resourceIds.filter((id) => byId.get(id)!.bookingMode === 'pooled'),
        );
        await expireIn(tx, ctx, org, resourceIds, now);

        const assessed = await assess(tx, ctx, draft.items, byId, pol, now);
        const charges = assessed.map((a, i) => ({
          startsAt: draft.items[i]!.startsAt,
          amount: a.priceMinor,
        }));
        // Nobody to pay is a denial, decided with the rest of the policy.
        if (!payer) withBudget(assessed, await budget.evaluate(tx, ctx.orgId, bOrg, null, charges));
        const denied = assessed.flatMap((a, index) =>
          a.outcome === 'denied' ? [{ index, reasons: denyReasons(a) }] : [],
        );
        if (denied.length > 0) {
          throw new AppError('POLICY_DENIED', 'Some items are not allowed by policy', {
            items: denied,
          });
        }
        const conflicted = assessed.flatMap((a, index) =>
          a.check.conflicts.length > 0 && !(draft.override && a.check.bumpable)
            ? [{ index, conflicts: a.check.conflicts }]
            : [],
        );
        if (conflicted.length > 0) throw new ConflictSignal(conflicted);

        // D2: an org admin's override cancels what is in the way, in this same transaction.
        const bumped = draft.override
          ? await r.cancelHolding(
              tx,
              ctx.orgId,
              [...new Set(assessed.flatMap((a) => (a.check.bumpable ? a.check.bumpIds : [])))],
              now,
              'bumped',
              ctx.userId,
            )
          : [];
        await approvals.closeForItems(
          tx,
          ctx.orgId,
          bumped.map((b) => b.id),
          'cancelled',
          now,
        );
        await budget.move(tx, ctx, releaseMoves(bumped));
        // Over budget is decided here, under the budget locks and after any bump (ADR-0018 §3).
        if (payer) withBudget(assessed, await budget.evaluate(tx, ctx.orgId, bOrg, payer, charges));
        const priced = assessed.some((a) => a.priceMinor > 0n);

        const request = await r.createRequest(tx, {
          orgId: ctx.orgId,
          requesterId: ctx.userId,
          fundingGroupId: priced ? payer!.id : null,
          title: draft.title,
          notes: draft.notes,
          source: ctx.actor === 'assistant' ? 'assistant' : 'manual',
        });
        for (const [index, it] of draft.items.entries()) {
          insertingIndex = index;
          const a = assessed[index]!;
          const pending = a.outcome === 'needs_approval';
          const created = await r.createItem(tx, {
            orgId: ctx.orgId,
            requestId: request.id,
            resourceId: it.resourceId,
            bookingMode: byId.get(it.resourceId)!.bookingMode,
            startsAt: it.startsAt,
            endsAt: it.endsAt,
            quantity: it.quantity,
            // D1: allowed confirms now; needs approval holds the slot until decided or expired.
            status: pending ? 'pending_approval' : 'confirmed',
            holdExpiresAt: pending ? holdUntil(now, it.startsAt) : null,
            priceMinor: a.priceMinor,
            budgetId: periods[index] ? budgetIds.get(periods[index].start)! : null,
          });
          if (pending) await approvals.create(tx, ctx.orgId, created.id, a.reasons);
          await budget.move(tx, ctx, [
            {
              itemId: created.id,
              budgetId: created.budgetId,
              amount: created.priceMinor,
              from: 'none',
              to: pending ? 'pending' : 'confirmed',
            },
          ]);
        }
        insertingIndex = -1;

        await recordAudit(tx, ctx, {
          action: 'booking_request.created',
          entityType: 'booking_request',
          entityId: request.id,
          data: {
            items: draft.items.length,
            override: draft.override,
            bumped: bumped.map((b) => b.id),
          },
        });
        for (const b of bumped) {
          await recordAudit(tx, ctx, {
            action: 'booking_item.bumped',
            entityType: 'booking_item',
            entityId: b.id,
            data: { byRequest: request.id },
          });
          await notify(tx, ctx.orgId, {
            userId: b.request.requesterId,
            kind: 'booking.bumped',
            title: 'Your booking was cancelled',
            body: `${b.resource.name}, ${formatRange(b.startsAt, b.endsAt, itemZone(b, org))}, was overridden by an administrator.`,
            link: `/bookings/${b.requestId}`,
          });
        }

        const row = (await r_findRequest(tx, ctx.orgId, request.id))!;
        await notifyCreated(tx, ctx, org, row, adminIds);
        const response: CreateBookingResponse = {
          ...toRequest(row, org, now),
          bumpedItemIds: bumped.map((b) => b.id),
        };
        await idem.save(tx, ctx, idempotencyKey, 201, response);
        return response;
      }, TX);
      deps.afterCommit();
      return { status: 201, body: result };
    } catch (err) {
      if (isUniqueViolation(err)) {
        const again = await replay();
        if (again) return again;
        throw keyInProgress();
      }
      if (err instanceof ConflictSignal)
        throw await conflictError(ctx, draft.items, byId, pol, err.items);
      if (isBookingOverlap(err)) {
        // Lost the race on the database constraint: say which item, with what is in the way now.
        const index = Math.max(insertingIndex, 0);
        const [a] = await assess(db, ctx, [draft.items[index]!], byId, pol, clock.now());
        throw await conflictError(ctx, draft.items, byId, pol, [
          { index, conflicts: a!.check.conflicts },
        ]);
      }
      throw err;
    }
  }

  const r_findRequest = (client: DbClient, orgId: string, id: string) =>
    bookingRepository(client).findRequest(orgId, id);

  async function conflictError(
    ctx: RequestContext,
    items: DraftItem[],
    byId: Map<string, BookableResource>,
    pol: Policies,
    conflicted: { index: number; conflicts: Conflict[] }[],
  ) {
    const now = clock.now();
    const withAlts = [];
    for (const c of conflicted) {
      const it = items[c.index]!;
      withAlts.push({
        ...c,
        alternatives: await alternatives(ctx, it, byId.get(it.resourceId)!, pol, now),
      });
    }
    return new AppError('BOOKING_CONFLICT', 'Some items are no longer available', {
      items: withAlts,
    });
  }

  // ------------------------------------------------------------ list / get
  const ListQuery = z.object({
    scope: BookingScope.default('upcoming'),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  });

  async function list(ctx: RequestContext, query: unknown): Promise<BookingRequestList> {
    const q = ListQuery.parse(query);
    const now = clock.now();
    const [org, rows] = await Promise.all([
      repo.getOrg(ctx.orgId),
      repo.listRequests(ctx.orgId, ctx.userId, q.scope, now, decodeCursor(q.cursor), q.limit),
    ]);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => toRequest(r, org, now)),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async function get(ctx: RequestContext, id: string): Promise<BookingRequest> {
    const row = await repo.findRequest(ctx.orgId, id);
    if (!row || (row.requesterId !== ctx.userId && !isOrgAdmin(ctx))) throw notFound('Booking');
    return toRequest(row, await repo.getOrg(ctx.orgId), clock.now());
  }

  /** One of the user's own items (assistant change proposals, T5.2). Anyone else's → 404. */
  async function getItem(ctx: RequestContext, itemId: string): Promise<BookingItem> {
    const row = await repo.findItem(ctx.orgId, itemId);
    if (!row || row.request.requesterId !== ctx.userId) throw notFound('Booking item');
    return toItem(row, await repo.getOrg(ctx.orgId), clock.now());
  }

  // ---------------------------------------------------------------- modify
  async function modify(ctx: RequestContext, itemId: string, body: unknown): Promise<BookingItem> {
    const input = ModifyItemRequest.parse(body);
    const now = clock.now();
    const current = await repo.findItem(ctx.orgId, itemId);
    if (!current || current.request.requesterId !== ctx.userId) throw notFound('Booking item');
    const next: DraftItem = {
      resourceId: current.resourceId,
      startsAt: input.startsAt ?? current.startsAt,
      endsAt: input.endsAt ?? current.endsAt,
      quantity: input.quantity ?? current.quantity,
    };
    if (next.endsAt <= next.startsAt) {
      throw validationFailed('End must be after start', [
        { path: ['endsAt'], message: 'End must be after start' },
      ]);
    }
    const { org, byId } = await loadResources(ctx, [current.resourceId]);
    requireResource(byId, current.resourceId);
    quantityIssues([next], byId);
    const pol = await loadPolicies(ctx.orgId, org.currency);
    const adminIds = await deps.adminIds(ctx.orgId);
    const bOrg = await budget.getOrg(ctx.orgId);
    // The request's paying group stays; an older unpriced request falls back to the default.
    const payer = current.request.fundingGroup ?? (await budget.payer(ctx.orgId, ctx.userId));
    const nextPeriod =
      priceItem({ ...byId.get(next.resourceId)!, ...next }) > 0n
        ? budget.periodOf(bOrg, next.startsAt)
        : null;

    try {
      const updated = await db.$transaction(async (tx) => {
        const r = bookingRepository(tx);
        // Budgets first, then the item (ADR-0018 §7). A concurrent change bumps the version below.
        const budgetIds = await budget.lockForBooking(
          tx,
          ctx.orgId,
          payer?.id ?? null,
          [nextPeriod],
          current.budgetId ? [current.budgetId] : [],
        );
        await r.lockItem(tx, ctx.orgId, itemId);
        const locked = (await r_findItem(tx, ctx.orgId, itemId))!;
        if (locked.version !== input.ifVersion) {
          throw new AppError('VERSION_CONFLICT', 'This booking changed since you loaded it', {
            currentVersion: locked.version,
          });
        }
        if (displayStatus(locked, now) !== 'confirmed') {
          throw invalidState(
            `Only confirmed bookings can be changed (this one is ${displayStatus(locked, now)})`,
          );
        }
        if (locked.startsAt <= now) throw invalidState('This booking has already started');
        if ((await r.pendingReplacements(tx, ctx.orgId, [itemId], now)).length > 0) {
          throw invalidState(
            'A change to this booking is already waiting for approval. Cancel that change first.',
          );
        }
        if (byId.get(next.resourceId)!.bookingMode === 'pooled')
          await r.lockResources(tx, ctx.orgId, [next.resourceId]);
        await expireIn(tx, ctx, org, [next.resourceId], now);

        const [a] = await assess(tx, ctx, [next], byId, pol, now, [itemId]);
        // The original's charge is given back first: only the difference has to fit.
        withBudget(
          [a!],
          await budget.evaluate(
            tx,
            ctx.orgId,
            bOrg,
            payer,
            [{ startsAt: next.startsAt, amount: a!.priceMinor }],
            { budgetId: locked.budgetId, amount: locked.priceMinor },
          ),
        );
        const nextBudgetId = nextPeriod ? (budgetIds.get(nextPeriod.start) ?? null) : null;
        if (a!.outcome === 'denied')
          throw new AppError('POLICY_DENIED', 'The change is not allowed by policy', {
            items: [{ index: 0, reasons: denyReasons(a!) }],
          });
        if (a!.check.conflicts.length > 0)
          throw new ConflictSignal([{ index: 0, conflicts: a!.check.conflicts }]);

        if (a!.outcome === 'needs_approval') {
          // D9 / ADR-0017: the change waits beside the original, which stays confirmed until approval.
          const change = await r.createItem(tx, {
            orgId: ctx.orgId,
            requestId: locked.requestId,
            resourceId: next.resourceId,
            bookingMode: locked.bookingMode,
            startsAt: next.startsAt,
            endsAt: next.endsAt,
            quantity: next.quantity,
            status: 'pending_approval',
            holdExpiresAt: holdUntil(now, next.startsAt),
            priceMinor: a!.priceMinor,
            budgetId: nextBudgetId,
            replacesItemId: itemId,
            slotKey: locked.slotKey,
          });
          await approvals.create(tx, ctx.orgId, change.id, a!.reasons);
          await budget.move(tx, ctx, [
            {
              itemId: change.id,
              budgetId: nextBudgetId,
              amount: change.priceMinor,
              from: 'none',
              to: 'pending',
            },
          ]);
          await recordAudit(tx, ctx, {
            action: 'booking_item.change_requested',
            entityType: 'booking_item',
            entityId: change.id,
            data: { replaces: itemId },
          });
          const row = (await r_findItem(tx, ctx.orgId, change.id))!;
          await notify(tx, ctx.orgId, {
            userId: ctx.userId,
            kind: 'booking.change_pending',
            title: 'Change waiting for approval',
            body: `${describe(row, org)}. Your booking stays as it is until an administrator approves the change.`,
            link: `/bookings/${row.requestId}`,
          });
          await notifyAdmins(tx, ctx, adminIds, locked.request.requester.displayName, [row], org);
          return row;
        }

        const row = await r.updateItem(tx, ctx.orgId, itemId, {
          startsAt: next.startsAt,
          endsAt: next.endsAt,
          quantity: next.quantity,
          priceMinor: a!.priceMinor,
          budgetId: nextBudgetId,
          version: { increment: 1 },
        });
        if (locked.budgetId !== nextBudgetId || locked.priceMinor !== a!.priceMinor) {
          // Refund the old charge, commit the new one (ADR-0018 §5).
          await budget.move(tx, ctx, [
            {
              itemId,
              budgetId: locked.budgetId,
              amount: locked.priceMinor,
              from: 'confirmed',
              to: 'none',
            },
            {
              itemId,
              budgetId: nextBudgetId,
              amount: a!.priceMinor,
              from: 'none',
              to: 'confirmed',
            },
          ]);
        }
        await recordAudit(tx, ctx, {
          action: 'booking_item.modified',
          entityType: 'booking_item',
          entityId: itemId,
          data: {
            from: {
              startsAt: iso(locked.startsAt),
              endsAt: iso(locked.endsAt),
              quantity: locked.quantity,
            },
            to: { startsAt: iso(next.startsAt), endsAt: iso(next.endsAt), quantity: next.quantity },
          },
        });
        await notify(tx, ctx.orgId, {
          userId: ctx.userId,
          kind: 'booking.modified',
          title: 'Booking changed',
          body: `${row.resource.name} is now ${formatRange(row.startsAt, row.endsAt, itemZone(row, org))}.`,
          link: `/bookings/${row.requestId}`,
        });
        return row;
      }, TX);
      deps.afterCommit();
      return toItem(updated, org, now);
    } catch (err) {
      if (err instanceof ConflictSignal)
        throw await conflictError(ctx, [next], byId, pol, err.items);
      if (isBookingOverlap(err)) {
        const [a] = await assess(db, ctx, [next], byId, pol, clock.now(), [itemId]);
        throw await conflictError(ctx, [next], byId, pol, [
          { index: 0, conflicts: a!.check.conflicts },
        ]);
      }
      throw err;
    }
  }

  const r_findItem = (client: DbClient, orgId: string, id: string) =>
    bookingRepository(client).findItem(orgId, id);

  // ---------------------------------------------------------------- cancel
  async function cancelItems(
    ctx: RequestContext,
    tx: Tx,
    items: ItemRow[],
    reason: string,
    org: { timezone: string; currency: string },
    now: Date,
  ) {
    const r = bookingRepository(tx);
    const ids = items.filter((i) => i.endsAt > now).map((i) => i.id);
    // A pending change goes with its original (ADR-0017).
    const changes = await r.pendingReplacements(tx, ctx.orgId, ids, now);
    const cancelled = await r.cancelHolding(
      tx,
      ctx.orgId,
      [...new Set([...ids, ...changes.map((c) => c.id)])],
      now,
      reason,
      ctx.userId,
    );
    await approvals.closeForItems(
      tx,
      ctx.orgId,
      cancelled.map((c) => c.id),
      'cancelled',
      now,
    );
    await budget.move(tx, ctx, releaseMoves(cancelled));
    for (const c of cancelled) {
      await recordAudit(tx, ctx, {
        action: 'booking_item.cancelled',
        entityType: 'booking_item',
        entityId: c.id,
        data: { reason },
      });
      if (c.request.requesterId !== ctx.userId) {
        await notify(tx, ctx.orgId, {
          userId: c.request.requesterId,
          kind: 'booking.cancelled',
          title: 'Your booking was cancelled',
          body: `${c.resource.name}, ${formatRange(c.startsAt, c.endsAt, itemZone(c, org))}, was cancelled by an administrator${reason ? `: ${reason}` : '.'}`,
          link: `/bookings/${c.requestId}`,
        });
      }
    }
    return cancelled;
  }

  async function cancelItem(
    ctx: RequestContext,
    itemId: string,
    body: unknown,
    asAdmin = false,
  ): Promise<BookingItem> {
    const { reason } = CancelRequest.parse(body ?? {});
    const now = clock.now();
    const org = await repo.getOrg(ctx.orgId);
    const budgetIds = await budget.budgetIdsOfItems(ctx.orgId, [
      itemId,
      ...(await repo.pendingReplacements(db, ctx.orgId, [itemId], now)).map((c) => c.id),
    ]);
    const row = await db.$transaction(async (tx) => {
      const r = bookingRepository(tx);
      await budget.lock(tx, ctx.orgId, budgetIds);
      await r.lockItem(tx, ctx.orgId, itemId);
      const item = await r_findItem(tx, ctx.orgId, itemId);
      if (!item || (!asAdmin && item.request.requesterId !== ctx.userId))
        throw notFound('Booking item');
      const done = await cancelItems(
        ctx,
        tx,
        [item],
        reason ?? (asAdmin ? 'cancelled by admin' : 'cancelled by requester'),
        org,
        now,
      );
      if (!done.some((d) => d.id === itemId))
        throw invalidState(
          `This booking can't be cancelled (it is ${displayStatus(item, now)}${item.endsAt <= now ? ' and over' : ''})`,
        );
      return (await r_findItem(tx, ctx.orgId, itemId))!;
    }, TX);
    deps.afterCommit();
    return toItem(row, org, now);
  }

  async function cancelRequest(
    ctx: RequestContext,
    requestId: string,
    body: unknown,
  ): Promise<BookingRequest> {
    const { reason } = CancelRequest.parse(body ?? {});
    const now = clock.now();
    const org = await repo.getOrg(ctx.orgId);
    const ofRequest = await repo.itemsOfRequest(ctx.orgId, requestId);
    const budgetIds = await budget.budgetIdsOfItems(
      ctx.orgId,
      ofRequest.map((i) => i.id),
    );
    const row = await db.$transaction(async (tx) => {
      const found = await r_findRequest(tx, ctx.orgId, requestId);
      if (!found || found.requesterId !== ctx.userId) throw notFound('Booking');
      await budget.lock(tx, ctx.orgId, budgetIds);
      const items = await bookingRepository(tx).itemsOfRequest(ctx.orgId, requestId);
      const done = await cancelItems(ctx, tx, items, reason ?? 'cancelled by requester', org, now);
      if (done.length === 0) throw invalidState('Nothing in this booking can be cancelled');
      return (await r_findRequest(tx, ctx.orgId, requestId))!;
    }, TX);
    deps.afterCommit();
    return toRequest(row, org, now);
  }

  // ------------------------------------------------------- approvals (T3.4)
  /**
   * Approve or reject (D6). The item row is locked first and the task moves only from `pending`,
   * so a parallel approve and reject can't both win. An overdue item expires instead (ADR-0015).
   */
  async function decide(
    ctx: RequestContext,
    taskId: string,
    decision: 'approve' | 'reject',
    body: unknown,
    idempotencyKey: string | undefined,
  ): Promise<unknown> {
    idem.require(idempotencyKey);
    const comment =
      (decision === 'approve'
        ? ApproveRequest.parse(body ?? {}).comment
        : RejectRequest.parse(body ?? {}).comment) || null;
    const requestHash = idem.hash({ taskId, decision, comment });
    const now = clock.now();
    const replay = () => idem.stored(db, ctx, idempotencyKey, requestHash);
    await idem.deleteExpired(ctx, idempotencyKey, now);
    const earlier = await replay();
    if (earlier) return earlier.body;

    const task = await approvals.find(ctx.orgId, taskId);
    if (!task) throw notFound('Approval');
    const org = await repo.getOrg(ctx.orgId);
    const bOrg = await budget.getOrg(ctx.orgId);
    const before = await repo.findItem(ctx.orgId, task.bookingItemId);
    // A pending item's budget never changes, nor does its original's while it waits (D9).
    const budgetIds = await budget.budgetIdsOfItems(
      ctx.orgId,
      [before?.id, before?.replacesItemId].filter((x): x is string => !!x),
    );
    let topUp = 0n;
    let expired = false;
    let replayed: { body: unknown } | undefined;

    const row = await db
      .$transaction(async (tx) => {
        const r = bookingRepository(tx);
        await budget.lock(tx, ctx.orgId, budgetIds);
        await r.lockItem(tx, ctx.orgId, task.bookingItemId);
        // A retry of the same decision waited on the lock above: give it the first one's answer.
        replayed = await replay();
        if (replayed) return null;
        const item = (await r_findItem(tx, ctx.orgId, task.bookingItemId))!;
        if (item.request.requesterId === ctx.userId) {
          throw forbidden("You can't decide your own request; another administrator has to");
        }
        if (item.approval?.status !== 'pending' || item.status !== 'pending_approval') {
          throw invalidState(`This request was already ${item.approval?.status ?? item.status}`);
        }
        if (item.holdExpiresAt && item.holdExpiresAt <= now) {
          await expireIn(tx, ctx, org, [item.resourceId], now);
          expired = true; // committed below, then reported as 409
          return null;
        }
        const moved = await approvals.decide(tx, ctx.orgId, taskId, {
          status: decision === 'approve' ? 'approved' : 'rejected',
          decidedById: ctx.userId,
          comment,
          at: now,
        });
        if (moved.count !== 1) throw invalidState('This request was already decided');

        const isChange = item.replacesItemId !== null;
        if (decision === 'approve') {
          await r.updateItem(tx, ctx.orgId, item.id, {
            status: 'confirmed',
            holdExpiresAt: null,
            version: { increment: 1 },
          });
          if (item.replacesItemId) {
            const replaced = await r.cancelHolding(
              tx,
              ctx.orgId,
              [item.replacesItemId],
              now,
              'replaced by an approved change',
              ctx.userId,
            );
            // The original's money comes back before the change is charged (ADR-0018 §5).
            await budget.move(tx, ctx, releaseMoves(replaced));
          }
          // Release, top up any overspend, commit: the approver accepted the spend (D12).
          topUp = await budget.approveCharge(tx, ctx, {
            id: item.id,
            budgetId: item.budgetId,
            amount: item.priceMinor,
          });
        } else {
          await r.updateItem(tx, ctx.orgId, item.id, {
            status: 'rejected',
            version: { increment: 1 },
          });
          await budget.move(tx, ctx, releaseMoves([item]));
        }
        await recordAudit(tx, ctx, {
          action: decision === 'approve' ? 'approval.approved' : 'approval.rejected',
          entityType: 'approval_task',
          entityId: taskId,
          data: {
            itemId: item.id,
            ...(comment && { comment }),
            ...(isChange && { replaces: item.replacesItemId }),
            ...(topUp > 0n && { topUpMinor: Number(topUp) }),
          },
        });
        await notify(tx, ctx.orgId, {
          userId: item.request.requesterId,
          kind: decision === 'approve' ? 'approval.approved' : 'approval.rejected',
          title:
            decision === 'approve'
              ? isChange
                ? 'Change approved'
                : 'Booking approved'
              : isChange
                ? 'Change not approved'
                : 'Booking not approved',
          body:
            decision === 'approve'
              ? `${describe(item, org)}${comment ? `. ${comment}` : '.'}`
              : `${describe(item, org)}: ${comment}${isChange ? '. Your booking stays as it was.' : ''}`,
          link: `/bookings/${item.requestId}`,
        });
        const decided = (await r_findItem(tx, ctx.orgId, item.id))!;
        // Only a successful decision is stored (API.md §1), so a failed one can be retried.
        await idem.insert(tx, ctx, idempotencyKey, requestHash, now);
        const response = toQueueItem(
          decided,
          org,
          now,
          await budgetView(tx, ctx.orgId, bOrg, [decided]),
        );
        await idem.save(tx, ctx, idempotencyKey, 200, response);
        return response;
      }, TX)
      .catch(async (err: unknown) => {
        // The same key used for another task at the same moment: whichever committed first wins.
        if (isUniqueViolation(err)) {
          replayed = await replay();
          if (replayed) return null;
          throw keyInProgress();
        }
        throw err;
      });
    if (replayed) return replayed.body;
    deps.afterCommit();
    if (expired) {
      throw invalidState('This request expired before it was decided, so its slot was released');
    }
    return row;
  }

  const QueueQuery = z.object({
    status: ApprovalScope.default('pending'),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  });

  async function approvalQueue(ctx: RequestContext, query: unknown): Promise<ApprovalQueue> {
    const q = QueueQuery.parse(query);
    const now = clock.now();
    const org = await repo.getOrg(ctx.orgId);
    const rows = await approvals.queue(ctx.orgId, q.status, now, decodeCursor(q.cursor), q.limit);
    const page = rows.slice(0, q.limit);
    const byId = new Map(
      (
        await repo.itemsByIds(
          ctx.orgId,
          page.map((p) => p.bookingItemId),
        )
      ).map((i) => [i.id, i]),
    );
    const last = page.at(-1);
    const view = await budgetView(db, ctx.orgId, await budget.getOrg(ctx.orgId), [
      ...byId.values(),
    ]);
    return {
      items: page.map((p) => toQueueItem(byId.get(p.bookingItemId)!, org, now, view)),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  /** Each item's budget as the approver sees it, read through `client`. */
  async function budgetView(client: DbClient, orgId: string, bOrg: BudgetOrg, items: ItemRow[]) {
    return budget.forApproval(
      client,
      orgId,
      bOrg.currency,
      bOrg.budgetPeriod,
      items.map((i) => ({
        id: i.id,
        budgetId: i.budgetId,
        amount: i.priceMinor,
        pending: i.status === 'pending_approval',
      })),
    );
  }

  /** Daily job (T3.5, ADR-0015): expire every overdue hold, in every organisation. */
  async function tidyExpiredHolds(): Promise<{ expired: number }> {
    const now = clock.now();
    let expired = 0;
    for (const orgId of await repo.orgsWithOverdue(now)) {
      const org = await repo.getOrg(orgId);
      const budgetIds = await repo.budgetIdsNear(orgId, null, now);
      const done = await db.$transaction(async (tx) => {
        await budget.lock(tx, orgId, budgetIds);
        return expireIn(tx, { orgId, userId: null, actor: 'system' }, org, null, now);
      }, TX);
      expired += done.length;
    }
    return { expired }; // the caller drains the outbox (T3.5)
  }

  return {
    availability,
    search,
    preview,
    simulate,
    create,
    list,
    get,
    getItem,
    modify,
    cancelItem,
    cancelRequest,
    approve: (ctx: RequestContext, id: string, body: unknown, key: string | undefined) =>
      decide(ctx, id, 'approve', body, key),
    reject: (ctx: RequestContext, id: string, body: unknown, key: string | undefined) =>
      decide(ctx, id, 'reject', body, key),
    approvalQueue,
    tidyExpiredHolds,
  };
}

// -------------------------------------------------------------------- mapping
type ResourceForZone = { timezone: string | null; location: { timezone: string } | null };
const zoneOf = (r: ResourceForZone, org: { timezone: string }) =>
  r.timezone ?? r.location?.timezone ?? org.timezone;
const itemZone = (i: { resource: ResourceForZone }, org: { timezone: string }) =>
  zoneOf(i.resource, org);

/** Reads treat an overdue pending hold as expired (ADR-0015). */
function displayStatus(
  i: { status: BookingItem['status']; holdExpiresAt: Date | null },
  now: Date,
): BookingItem['status'] {
  return i.status === 'pending_approval' && i.holdExpiresAt && i.holdExpiresAt <= now
    ? 'expired'
    : i.status;
}

type ItemLike = Omit<ItemRow, 'request'>;
function toItem(i: ItemLike, org: { timezone: string; currency: string }, now: Date): BookingItem {
  return {
    id: i.id,
    requestId: i.requestId,
    resource: {
      id: i.resource.id,
      name: i.resource.name,
      typeName: i.resource.type.name,
      bookingMode: i.resource.type.bookingMode,
      locationName: i.resource.location?.name ?? null,
      priceModel: i.resource.priceModel,
    },
    startsAt: iso(i.startsAt),
    endsAt: iso(i.endsAt),
    timezone: zoneOf(i.resource, org),
    quantity: i.quantity,
    status: displayStatus(i, now),
    price: { amountMinor: Number(i.priceMinor), currency: org.currency },
    holdExpiresAt: i.holdExpiresAt ? iso(i.holdExpiresAt) : null,
    cancelReason: i.cancelReason,
    replacesItemId: i.replacesItemId,
    approval: i.approval ? approvalSummary(i, now) : null,
    version: i.version,
  };
}

/** A pending task whose hold ran out reads as expired, like its item (ADR-0015). */
function approvalSummary(i: ItemLike, now: Date): ApprovalSummary {
  const a = i.approval!;
  return {
    id: a.id,
    status: a.status === 'pending' && displayStatus(i, now) === 'expired' ? 'expired' : a.status,
    reasons: PolicyReason.array().parse(a.reasons),
    decidedBy: a.decidedBy,
    decidedAt: a.decidedAt ? iso(a.decidedAt) : null,
    comment: a.comment,
  };
}

function toQueueItem(
  i: ItemRow,
  org: { timezone: string; currency: string },
  now: Date,
  budgets: Map<string, ApprovalBudget>,
): ApprovalQueueItem {
  return {
    ...approvalSummary(i, now),
    createdAt: iso(i.approval!.createdAt),
    requester: i.request.requester,
    request: { id: i.requestId, title: i.request.title },
    item: toItem(i, org, now),
    budget: budgets.get(i.id) ?? null,
  };
}

function toRequest(
  r: RequestRow,
  org: { timezone: string; currency: string },
  now: Date,
): BookingRequest {
  const items = r.items.map((i) => toItem(i, org, now));
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    source: r.source,
    requester: r.requester,
    fundingGroup: r.fundingGroup,
    createdAt: iso(r.createdAt),
    items,
    total: {
      // A pending change isn't counted twice: its original is still in the total.
      amountMinor: items
        .filter(
          (i) =>
            i.status !== 'cancelled' &&
            i.status !== 'rejected' &&
            i.status !== 'expired' &&
            !(i.replacesItemId && i.status === 'pending_approval'),
        )
        .reduce((s, i) => s + i.price.amountMinor, 0),
      currency: org.currency,
    },
  };
}

function formatRange(s: Date, e: Date, tz: string): string {
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const sameDay = day.format(s) === day.format(new Date(e.getTime() - 1));
  return sameDay
    ? `${day.format(s)} ${time.format(s)}–${time.format(e)}`
    : `${day.format(s)} ${time.format(s)} – ${day.format(e)} ${time.format(e)}`;
}

async function notify(tx: Tx, orgId: string, payload: NotifyPayload) {
  await enqueue(tx, orgId, NOTIFY_TOPIC, payload);
}

export type BookingService = ReturnType<typeof bookingService>;
export { overlaps, type Interval };
