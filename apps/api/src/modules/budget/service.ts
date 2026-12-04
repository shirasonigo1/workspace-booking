import {
  AdjustmentRequest,
  AllocateBudgetRequest,
  type ApprovalBudget,
  type BudgetImpact,
  type BudgetList,
  BudgetListQuery,
  type BudgetPeriod,
  type BudgetSummary,
  type LedgerPage,
  type PolicyReason,
  TopUpRequest,
} from '@wb/shared';
import { z } from 'zod';
import type { Clock } from '../../platform/clock';
import type { RequestContext } from '../../platform/context';
import { decodeCursor, encodeCursor } from '../../platform/cursor';
import { type Db, type DbClient, isUniqueViolation, type Tx } from '../../platform/db';
import { alreadyExists, notFound, validationFailed } from '../../platform/errors';
import { type Idempotency, idempotency, keyInProgress } from '../../platform/idempotency';
import { recordAudit } from '../audit/service';
import { type BalanceRow, budgetRepository, type NewEntry, toYmd } from './repository';
import {
  available,
  type Balance,
  EMPTY,
  type HoldingState,
  movement,
  overBudgetReason,
  type Period,
  periodContaining,
  periodLabel,
  periodStartingOn,
  shortfalls,
} from './rules';

export interface BudgetDeps {
  db: Db;
  clock: Clock;
  /** The user's groups and primary group (identity module). */
  groupsOf: (
    orgId: string,
    userId: string,
  ) => Promise<{ groups: { id: string; name: string }[]; primaryGroupId: string | null }>;
}

export interface BudgetOrg {
  timezone: string;
  currency: string;
  budgetPeriod: BudgetPeriod;
}

/** Who writes a ledger entry. */
export interface Actor {
  orgId: string;
  userId: string | null;
  actor: 'user' | 'assistant' | 'system';
}
const by = (a: Actor) => ({
  orgId: a.orgId,
  createdById: a.actor === 'system' ? null : a.userId,
  actorKind: a.actor,
});

/** One booking item's move between holding states (ADR-0018 §5). */
export interface ItemMove {
  itemId: string;
  budgetId: string | null;
  amount: bigint;
  from: HoldingState;
  to: HoldingState;
}

export interface Charge {
  startsAt: Date;
  amount: bigint;
}

/** What the booking service needs to know about a draft's charges (preview and create). */
export interface Evaluation {
  /** per charge: an OVER_BUDGET or NO_BUDGET_GROUP reason, or null when it fits / is free */
  reasons: (PolicyReason | null)[];
  /** per charge: the period it falls in (null for free items) */
  periods: (Period | null)[];
  impact: BudgetImpact | null;
}

const money = (amount: bigint, currency: string) => ({
  amountMinor: Number(amount),
  currency,
});

const periodInfo = (p: Period, kind: BudgetPeriod) => ({
  start: p.start,
  end: p.end,
  label: periodLabel(p.start, kind),
});

export function budgetService(deps: BudgetDeps) {
  const { db, clock } = deps;
  const repo = budgetRepository(db);
  const idem: Idempotency = idempotency(db);

  // ------------------------------------------------------------ for booking
  /**
   * The group that pays (ADR-0018 §1): the one asked for, which the user must belong to;
   * otherwise their primary group; otherwise their only group; otherwise nobody.
   */
  async function payer(
    orgId: string,
    userId: string,
    requested?: string | null,
  ): Promise<{ id: string; name: string } | null> {
    const { groups, primaryGroupId } = await deps.groupsOf(orgId, userId);
    if (requested) {
      const g = groups.find((x) => x.id === requested);
      if (!g) {
        throw validationFailed('You can only charge a group you belong to', [
          { path: ['budgetGroupId'], message: 'Not one of your groups' },
        ]);
      }
      return g;
    }
    return groups.find((g) => g.id === primaryGroupId) ?? (groups.length === 1 ? groups[0]! : null);
  }

  const periodOf = (org: BudgetOrg, at: Date) =>
    periodContaining(at, org.timezone, org.budgetPeriod);

  /**
   * Over-budget reasons and the impact of these charges on `group`'s budgets, read through
   * `client`. In a booking transaction the caller has locked the budgets first (ADR-0018 §3).
   * `credit` gives back an amount already charged to a budget (a change replacing its original).
   */
  async function evaluate(
    client: DbClient,
    orgId: string,
    org: BudgetOrg,
    group: { id: string; name: string } | null,
    charges: Charge[],
    credit?: { budgetId: string | null; amount: bigint },
  ): Promise<Evaluation> {
    const periods = charges.map((c) => (c.amount > 0n ? periodOf(org, c.startsAt) : null));
    if (periods.every((p) => p === null)) {
      return { reasons: charges.map(() => null), periods, impact: null };
    }
    if (!group) {
      return {
        periods,
        impact: { group: null, lines: [] },
        reasons: periods.map((p) =>
          p
            ? {
                code: 'NO_BUDGET_GROUP',
                message:
                  'No group is paying for this. Choose one of your groups to pay, or ask an administrator to add you to a group.',
                effect: 'deny',
                params: {},
              }
            : null,
        ),
      };
    }
    const r = budgetRepository(client);
    const starts = [...new Set(periods.filter((p) => p !== null).map((p) => p.start))].sort();
    const rows = await r.budgetsFor(orgId, group.id, starts);
    const byStart = new Map(rows.map((b) => [toYmd(b.periodStart), b]));
    const balances = await r.balances(
      orgId,
      rows.map((b) => b.id),
    );
    const availableByKey = new Map<string, bigint>();
    for (const start of starts) {
      const b = byStart.get(start);
      const bal: Balance = (b && balances.get(b.id)) || EMPTY;
      const back = b && credit && credit.budgetId === b.id ? credit.amount : 0n;
      availableByKey.set(start, available(bal) + back);
    }
    const priced = charges.map((c, i) => ({
      budgetKey: periods[i]?.start ?? '',
      amount: periods[i] ? c.amount : 0n,
    }));
    const short = shortfalls(priced, availableByKey);
    const reasons = short.map((s, i) =>
      s > 0n
        ? overBudgetReason(
            s,
            group.name,
            periodLabel(periods[i]!.start, org.budgetPeriod),
            org.currency,
          )
        : null,
    );
    const lines = starts.map((start) => {
      const before = availableByKey.get(start)!;
      const charge = priced
        .filter((p) => p.budgetKey === start)
        .reduce((sum, p) => sum + p.amount, 0n);
      const period = periods.find((p) => p?.start === start)!;
      return {
        period: periodInfo(period, org.budgetPeriod),
        budgetId: byStart.get(start)?.id ?? null,
        availableBefore: money(before, org.currency),
        charge: money(charge, org.currency),
        availableAfter: money(before - charge, org.currency),
      };
    });
    return { reasons, periods, impact: { group, lines } };
  }

  /**
   * Creates the paying group's missing budgets for these periods (nothing allocated,
   * ADR-0018 §2), then locks them and `alsoLock` in one id-ordered pass (§7). Returns the
   * budget id per period start.
   */
  async function lockForBooking(
    tx: Tx,
    orgId: string,
    groupId: string | null,
    periods: (Period | null)[],
    alsoLock: string[] = [],
  ): Promise<Map<string, string>> {
    const unique = [
      ...new Map(periods.filter((p) => p !== null).map((p) => [p.start, p])).values(),
    ];
    const rows = groupId ? await budgetRepository(tx).ensure(tx, orgId, groupId, unique) : [];
    await budgetRepository(tx).lock(tx, orgId, [...rows.map((b) => b.id), ...alsoLock]);
    return new Map(rows.map((b) => [toYmd(b.periodStart), b.id]));
  }

  const lock = (tx: Tx, orgId: string, ids: string[]) => budgetRepository(tx).lock(tx, orgId, ids);
  const budgetIdsOfItems = (orgId: string, itemIds: string[]) =>
    repo.budgetIdsOfItems(orgId, itemIds);

  /** Ledger entries for items changing state. The caller holds the budget locks. */
  async function move(tx: Tx, actor: Actor, moves: ItemMove[]) {
    const entries: NewEntry[] = [];
    for (const m of moves) {
      if (!m.budgetId || m.amount <= 0n) continue;
      for (const kind of movement(m.from, m.to)) {
        entries.push({
          ...by(actor),
          budgetId: m.budgetId,
          bookingItemId: m.itemId,
          kind,
          amountMinor: m.amount,
        });
      }
    }
    await budgetRepository(tx).insert(tx, entries);
  }

  /** What approving costs: the part that doesn't fit in allocated − committed (ADR-0018 §4). */
  const topUpFor = (b: Balance, amount: bigint) => {
    const room = b.allocated - b.committed;
    const fits = room > 0n ? room : 0n;
    return amount > fits ? amount - fits : 0n;
  };

  /**
   * Pending → confirmed: release the reservation, top up any overspend, commit, in one go.
   * The caller holds the lock on `budgetId`. Returns the top-up (0 when none was needed).
   */
  async function approveCharge(
    tx: Tx,
    actor: Actor,
    item: { id: string; budgetId: string | null; amount: bigint },
  ): Promise<bigint> {
    if (!item.budgetId || item.amount <= 0n) return 0n;
    const r = budgetRepository(tx);
    const bal = (await r.balances(actor.orgId, [item.budgetId])).get(item.budgetId)!;
    const topUp = topUpFor(bal, item.amount);
    const base = { ...by(actor), budgetId: item.budgetId, bookingItemId: item.id };
    await r.insert(tx, [
      { ...base, kind: 'release_reservation', amountMinor: item.amount },
      ...(topUp > 0n
        ? [
            {
              ...base,
              kind: 'top_up' as const,
              amountMinor: topUp,
              memo: 'Extra spend approved with the booking',
            },
          ]
        : []),
      { ...base, kind: 'commit', amountMinor: item.amount },
    ]);
    return topUp;
  }

  /** The approver's view of each item's budget (UX §4.3). */
  async function forApproval(
    client: DbClient,
    orgId: string,
    currency: string,
    kind: BudgetPeriod,
    items: { id: string; budgetId: string | null; amount: bigint; pending: boolean }[],
  ): Promise<Map<string, ApprovalBudget>> {
    const r = budgetRepository(client);
    const ids = [...new Set(items.flatMap((i) => (i.budgetId ? [i.budgetId] : [])))];
    const balances = await r.balances(orgId, ids);
    const groups = new Map(
      (await r.groupsByIds(orgId, [...new Set([...balances.values()].map((b) => b.groupId))])).map(
        (g) => [g.id, g],
      ),
    );
    const out = new Map<string, ApprovalBudget>();
    for (const i of items) {
      const b = i.budgetId ? balances.get(i.budgetId) : undefined;
      if (!b) continue;
      const p = { start: toYmd(b.periodStart), end: toYmd(b.periodEnd) };
      out.set(i.id, {
        group: groups.get(b.groupId)!,
        period: periodInfo(p, kind),
        available: money(available(b), currency),
        topUp: money(i.pending ? topUpFor(b, i.amount) : 0n, currency),
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ reads
  function summary(
    group: { id: string; name: string },
    period: Period,
    kind: BudgetPeriod,
    currency: string,
    b: BalanceRow | undefined,
  ): BudgetSummary {
    const bal = b ?? EMPTY;
    return {
      id: b?.budgetId ?? null,
      group,
      period: periodInfo(period, kind),
      allocated: money(bal.allocated, currency),
      reserved: money(bal.reserved, currency),
      committed: money(bal.committed, currency),
      available: money(available(bal), currency),
      hasAllocation: b?.hasAllocation ?? false,
    };
  }

  function periodFromQuery(org: BudgetOrg, query: unknown): Period {
    const q = BudgetListQuery.parse(query ?? {});
    if (!q.periodStart) return periodOf(org, clock.now());
    const p = periodStartingOn(q.periodStart, org.budgetPeriod);
    if (!p) {
      throw validationFailed('Not the start of a budget period', [
        { path: ['periodStart'], message: `Budgets here are ${org.budgetPeriod}` },
      ]);
    }
    return p;
  }

  async function listFor(
    ctx: RequestContext,
    groups: { id: string; name: string }[],
    query: unknown,
  ): Promise<BudgetList> {
    const org = await repo.getOrg(ctx.orgId);
    const period = periodFromQuery(org, query);
    const ids = await repo.budgetsInPeriod(
      ctx.orgId,
      period.start,
      groups.map((g) => g.id),
    );
    const byGroup = new Map(
      [...(await repo.balances(ctx.orgId, ids)).values()].map((b) => [b.groupId, b]),
    );
    return {
      period: periodInfo(period, org.budgetPeriod),
      periodKind: org.budgetPeriod,
      items: groups.map((g) =>
        summary(g, period, org.budgetPeriod, org.currency, byGroup.get(g.id)),
      ),
    };
  }

  /** GET /me/budgets (US-E6): the user's groups for a period, the current one by default. */
  async function mine(ctx: RequestContext, query: unknown): Promise<BudgetList> {
    const { groups } = await deps.groupsOf(ctx.orgId, ctx.userId);
    return listFor(ctx, groups, query);
  }

  /** GET /admin/budgets: every group of the organisation. */
  async function adminList(ctx: RequestContext, query: unknown): Promise<BudgetList> {
    return listFor(ctx, await repo.allGroups(ctx.orgId), query);
  }

  /** A budget its group's members and org admins may see; anyone else gets 404 (tenancy rule). */
  async function visible(ctx: RequestContext, id: string) {
    const b = await repo.findBudget(ctx.orgId, id);
    if (!b || (!ctx.roles.includes('org_admin') && !ctx.groupIds.includes(b.groupId)))
      throw notFound('Budget');
    return b;
  }

  async function get(ctx: RequestContext, id: string): Promise<BudgetSummary> {
    const b = await visible(ctx, id);
    const org = await repo.getOrg(ctx.orgId);
    const bal = (await repo.balances(ctx.orgId, [id])).get(id);
    return summary(
      b.group,
      { start: toYmd(b.periodStart), end: toYmd(b.periodEnd) },
      org.budgetPeriod,
      org.currency,
      bal,
    );
  }

  const LedgerQuery = z.object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  });

  async function ledger(ctx: RequestContext, id: string, query: unknown): Promise<LedgerPage> {
    const q = LedgerQuery.parse(query ?? {});
    await visible(ctx, id);
    const org = await repo.getOrg(ctx.orgId);
    const rows = await repo.ledger(ctx.orgId, id, decodeCursor(q.cursor), q.limit);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((e) => ({
        id: e.id,
        kind: e.kind,
        amount: money(e.amountMinor, org.currency),
        item: e.item
          ? { id: e.item.id, requestId: e.item.requestId, resourceName: e.item.resource.name }
          : null,
        createdBy: e.createdBy,
        actorKind: e.actorKind,
        memo: e.memo,
        createdAt: e.createdAt.toISOString(),
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  // ----------------------------------------------------------- admin writes
  /** POST /admin/budgets: the one allocation of a group's budget for a period (ADR-0018 §6). */
  async function allocate(ctx: RequestContext, body: unknown): Promise<BudgetSummary> {
    const input = AllocateBudgetRequest.parse(body);
    const org = await repo.getOrg(ctx.orgId);
    const group = await repo.findGroup(ctx.orgId, input.groupId);
    if (!group) throw notFound('Group');
    const period = periodStartingOn(input.periodStart, org.budgetPeriod);
    if (!period) {
      throw validationFailed('Not the start of a budget period', [
        { path: ['periodStart'], message: `Budgets here are ${org.budgetPeriod}` },
      ]);
    }
    try {
      const id = await db.$transaction(async (tx) => {
        const r = budgetRepository(tx);
        const [b] = await r.ensure(tx, ctx.orgId, group.id, [period]);
        await r.lock(tx, ctx.orgId, [b!.id]);
        await r.insert(tx, [
          {
            ...by(ctx),
            budgetId: b!.id,
            kind: 'allocation',
            amountMinor: BigInt(input.amountMinor),
            memo: input.memo,
          },
        ]);
        await recordAudit(tx, ctx, {
          action: 'budget.allocated',
          entityType: 'budget',
          entityId: b!.id,
          data: { groupId: group.id, periodStart: period.start, amountMinor: input.amountMinor },
        });
        return b!.id;
      });
      return get(ctx, id);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw alreadyExists(
          'This budget is already allocated. Add money with a top-up or correct it with an adjustment.',
        );
      }
      throw err;
    }
  }

  /** POST /admin/budgets/:id/top-ups (D12), with an Idempotency-Key (API.md §1). */
  async function topUp(
    ctx: RequestContext,
    id: string,
    body: unknown,
    key: string | undefined,
  ): Promise<BudgetSummary> {
    idem.require(key);
    const input = TopUpRequest.parse(body);
    const hash = idem.hash({ id, ...input });
    const now = clock.now();
    await idem.deleteExpired(ctx, key, now);
    const replay = () => idem.stored(db, ctx, key, hash);
    const earlier = await replay();
    if (earlier) return earlier.body as BudgetSummary;
    await visible(ctx, id);
    try {
      return await db.$transaction(async (tx) => {
        await idem.insert(tx, ctx, key, hash, now);
        await writeMoney(tx, ctx, id, 'top_up', BigInt(input.amountMinor), input.memo);
        const result = await getIn(tx, ctx, id);
        await idem.save(tx, ctx, key, 200, result);
        return result;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        const again = await replay();
        if (again) return again.body as BudgetSummary;
        throw keyInProgress();
      }
      throw err;
    }
  }

  /** POST /admin/budgets/:id/adjustments: a signed correction with a reason. */
  async function adjust(ctx: RequestContext, id: string, body: unknown): Promise<BudgetSummary> {
    const input = AdjustmentRequest.parse(body);
    await visible(ctx, id);
    await db.$transaction((tx) =>
      writeMoney(tx, ctx, id, 'adjustment', BigInt(input.amountMinor), input.memo),
    );
    return get(ctx, id);
  }

  async function writeMoney(
    tx: Tx,
    ctx: RequestContext,
    id: string,
    kind: 'top_up' | 'adjustment',
    amount: bigint,
    memo: string,
  ) {
    const r = budgetRepository(tx);
    await r.lock(tx, ctx.orgId, [id]);
    await r.insert(tx, [{ ...by(ctx), budgetId: id, kind, amountMinor: amount, memo }]);
    await recordAudit(tx, ctx, {
      action: kind === 'top_up' ? 'budget.topped_up' : 'budget.adjusted',
      entityType: 'budget',
      entityId: id,
      data: { amountMinor: Number(amount), memo },
    });
  }

  /** The summary as seen inside a transaction (for the stored idempotent response). */
  async function getIn(tx: Tx, ctx: RequestContext, id: string): Promise<BudgetSummary> {
    const r = budgetRepository(tx);
    const b = (await r.findBudget(ctx.orgId, id))!;
    const org = await r.getOrg(ctx.orgId);
    return summary(
      b.group,
      { start: toYmd(b.periodStart), end: toYmd(b.periodEnd) },
      org.budgetPeriod,
      org.currency,
      (await r.balances(ctx.orgId, [id])).get(id),
    );
  }

  return {
    // for booking
    payer,
    periodOf,
    evaluate,
    lockForBooking,
    lock,
    budgetIdsOfItems,
    move,
    approveCharge,
    forApproval,
    getOrg: (orgId: string) => repo.getOrg(orgId),
    // API
    mine,
    adminList,
    get,
    ledger,
    allocate,
    topUp,
    adjust,
  };
}

export type BudgetService = ReturnType<typeof budgetService>;
