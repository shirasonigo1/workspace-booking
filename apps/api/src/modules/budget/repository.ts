import type { BudgetPeriod } from '@wb/shared';
import type { Prisma } from '../../generated/prisma/client';
import { afterCursor } from '../../platform/cursor';
import type { DbClient, Tx } from '../../platform/db';
import { type Balance, EMPTY, type LedgerKind } from './rules';

export interface BudgetRow {
  id: string;
  groupId: string;
  periodStart: Date;
  periodEnd: Date;
}

export interface BalanceRow extends Balance {
  budgetId: string;
  groupId: string;
  periodStart: Date;
  periodEnd: Date;
  hasAllocation: boolean;
}

/** 'YYYY-MM-DD' ↔ a DATE column (Prisma maps it to UTC midnight). */
export const toDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
export const toYmd = (d: Date) => d.toISOString().slice(0, 10);

export interface NewEntry {
  orgId: string;
  budgetId: string;
  bookingItemId?: string | null;
  kind: LedgerKind;
  amountMinor: bigint;
  createdById: string | null;
  actorKind: 'user' | 'assistant' | 'system';
  memo?: string;
}

const budgetSelect = { id: true, groupId: true, periodStart: true, periodEnd: true } as const;

export function budgetRepository(db: DbClient) {
  return {
    getOrg(
      orgId: string,
    ): Promise<{ timezone: string; currency: string; budgetPeriod: BudgetPeriod }> {
      return db.organization.findUniqueOrThrow({
        where: { id: orgId },
        select: { timezone: true, currency: true, budgetPeriod: true },
      });
    },

    findBudget(orgId: string, id: string) {
      return db.budget.findUnique({
        where: { orgId_id: { orgId, id } },
        select: { ...budgetSelect, group: { select: { id: true, name: true } } },
      });
    },

    findGroup(orgId: string, id: string) {
      return db.group.findUnique({
        where: { orgId_id: { orgId, id } },
        select: { id: true, name: true },
      });
    },
    groupsByIds(orgId: string, ids: string[]) {
      return db.group.findMany({
        where: { orgId, id: { in: ids } },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });
    },
    allGroups(orgId: string) {
      return db.group.findMany({
        where: { orgId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });
    },

    budgetsFor(orgId: string, groupId: string, periodStarts: string[]): Promise<BudgetRow[]> {
      return db.budget.findMany({
        where: { orgId, groupId, periodStart: { in: periodStarts.map(toDate) } },
        select: budgetSelect,
      });
    },

    /** Creates the missing budgets (nothing allocated, ADR-0018 §2) and returns all of them. */
    async ensure(
      tx: Tx,
      orgId: string,
      groupId: string,
      periods: { start: string; end: string }[],
    ): Promise<BudgetRow[]> {
      if (periods.length === 0) return [];
      await tx.budget.createMany({
        data: periods.map((p) => ({
          orgId,
          groupId,
          periodStart: toDate(p.start),
          periodEnd: toDate(p.end),
        })),
        skipDuplicates: true,
      });
      return tx.budget.findMany({
        where: { orgId, groupId, periodStart: { in: periods.map((p) => toDate(p.start)) } },
        select: budgetSelect,
      });
    },

    /** Row locks in id order (ADR-0018 §7). Every ledger write happens under one. */
    async lock(tx: Tx, orgId: string, ids: string[]) {
      const sorted = [...new Set(ids)].sort();
      if (sorted.length === 0) return;
      await tx.$queryRaw`SELECT id FROM budgets WHERE org_id = ${orgId}::uuid AND id = ANY(${sorted}::uuid[]) ORDER BY id FOR UPDATE`;
    },

    async balances(orgId: string, ids: string[]): Promise<Map<string, BalanceRow>> {
      if (ids.length === 0) return new Map();
      const rows = await db.$queryRaw<
        {
          budget_id: string;
          group_id: string;
          period_start: Date;
          period_end: Date;
          allocated_minor: bigint;
          reserved_minor: bigint;
          committed_minor: bigint;
          has_allocation: boolean;
        }[]
      >`SELECT v.*, EXISTS (
            SELECT 1 FROM budget_ledger l
            WHERE l.org_id = v.org_id AND l.budget_id = v.budget_id AND l.kind = 'allocation'
          ) AS has_allocation
        FROM budget_balances v
        WHERE v.org_id = ${orgId}::uuid AND v.budget_id = ANY(${[...new Set(ids)]}::uuid[])`;
      return new Map(
        rows.map((r) => [
          r.budget_id,
          {
            budgetId: r.budget_id,
            groupId: r.group_id,
            periodStart: r.period_start,
            periodEnd: r.period_end,
            allocated: r.allocated_minor,
            reserved: r.reserved_minor,
            committed: r.committed_minor,
            hasAllocation: r.has_allocation,
          },
        ]),
      );
    },

    async budgetsInPeriod(orgId: string, periodStart: string, groupIds?: string[]) {
      const rows = await db.budget.findMany({
        where: {
          orgId,
          periodStart: toDate(periodStart),
          ...(groupIds && { groupId: { in: groupIds } }),
        },
        select: { id: true },
      });
      return rows.map((r) => r.id);
    },

    /** Budgets the given items are charged to. */
    async budgetIdsOfItems(orgId: string, itemIds: string[]) {
      if (itemIds.length === 0) return [];
      const rows = await db.bookingItem.findMany({
        where: { orgId, id: { in: itemIds }, budgetId: { not: null } },
        select: { budgetId: true },
      });
      return [...new Set(rows.map((r) => r.budgetId!))];
    },

    insert(tx: Tx, entries: NewEntry[]) {
      if (entries.length === 0) return Promise.resolve({ count: 0 });
      return tx.budgetLedgerEntry.createMany({
        data: entries.map((e) => ({ ...e, memo: e.memo ?? '' })),
      });
    },

    ledger(
      orgId: string,
      budgetId: string,
      cursor: { createdAt: Date; id: string } | undefined,
      limit: number,
    ) {
      return db.budgetLedgerEntry.findMany({
        where: { orgId, budgetId, ...afterCursor(cursor) },
        include: {
          createdBy: { select: { id: true, displayName: true } },
          item: { select: { id: true, requestId: true, resource: { select: { name: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      } satisfies Prisma.BudgetLedgerEntryFindManyArgs);
    },
  };
}

export { EMPTY };
