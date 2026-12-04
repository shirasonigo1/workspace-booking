import type { BookingScope } from '@wb/shared';
import type { Prisma } from '../../generated/prisma/client';
import { afterCursor } from '../../platform/cursor';
import type { DbClient, Tx } from '../../platform/db';

/** Items that hold their slot at `now`: confirmed, or pending with an unexpired hold (lazy expiry, ADR-0015). */
export const holdingAt = (now: Date): Prisma.BookingItemWhereInput => ({
  OR: [{ status: 'confirmed' }, { status: 'pending_approval', holdExpiresAt: { gt: now } }],
});

export const itemInclude = {
  resource: { include: { type: true, location: true } },
  request: {
    include: {
      requester: { select: { id: true, displayName: true } },
      fundingGroup: { select: { id: true, name: true } },
    },
  },
  approval: { include: { decidedBy: { select: { id: true, displayName: true } } } },
} satisfies Prisma.BookingItemInclude;
export type ItemRow = Prisma.BookingItemGetPayload<{ include: typeof itemInclude }>;

export const requestInclude = {
  requester: { select: { id: true, displayName: true } },
  fundingGroup: { select: { id: true, name: true } },
  items: {
    include: {
      resource: { include: { type: true, location: true } },
      approval: { include: { decidedBy: { select: { id: true, displayName: true } } } },
    },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.BookingRequestInclude;
export type RequestRow = Prisma.BookingRequestGetPayload<{ include: typeof requestInclude }>;

export interface ScopeFilter {
  resourceId?: string | null;
  locationId?: string | null;
  resourceTypeId?: string | null;
}

export function bookingRepository(db: DbClient) {
  return {
    getOrg(orgId: string) {
      return db.organization.findUniqueOrThrow({
        where: { id: orgId },
        select: { timezone: true, currency: true },
      });
    },

    /** Holding items on these resources that overlap [from, to). */
    holdingOverlapping(
      orgId: string,
      resourceIds: string[],
      from: Date,
      to: Date,
      now: Date,
      excludeIds: string[] = [],
    ) {
      return db.bookingItem.findMany({
        where: {
          orgId,
          resourceId: { in: resourceIds },
          startsAt: { lt: to },
          endsAt: { gt: from },
          ...(excludeIds.length > 0 && { id: { notIn: excludeIds } }),
          AND: [holdingAt(now)],
        },
        select: {
          id: true,
          resourceId: true,
          startsAt: true,
          endsAt: true,
          quantity: true,
          request: { select: { requesterId: true, requester: { select: { displayName: true } } } },
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
    },

    busyBlocks(orgId: string, resourceIds: string[], from: Date, to: Date) {
      return db.externalBusyBlock.findMany({
        where: {
          orgId,
          resourceId: { in: resourceIds },
          startsAt: { lt: to },
          endsAt: { gt: from },
        },
        orderBy: { startsAt: 'asc' },
      });
    },

    /** How many holding, not-yet-ended bookings the user has in a rule's scope. */
    countActive(
      orgId: string,
      userId: string,
      scope: ScopeFilter,
      now: Date,
      excludeIds: string[] = [],
    ) {
      return db.bookingItem.count({
        where: {
          orgId,
          endsAt: { gt: now },
          request: { requesterId: userId },
          ...(excludeIds.length > 0 && { id: { notIn: excludeIds } }),
          ...(scope.resourceId && { resourceId: scope.resourceId }),
          ...(scope.locationId && { resource: { locationId: scope.locationId } }),
          ...(scope.resourceTypeId && { resource: { resourceTypeId: scope.resourceTypeId } }),
          AND: [holdingAt(now)],
        },
      });
    },

    // ---------------------------------------------------- writes (in a transaction)
    /** Row locks in id order, so two transactions never wait on each other in a cycle (DATABASE.md §5). */
    async lockResources(tx: Tx, orgId: string, ids: string[]) {
      if (ids.length === 0) return;
      const sorted = [...new Set(ids)].sort();
      await tx.$queryRaw`SELECT id FROM resources WHERE org_id = ${orgId}::uuid AND id = ANY(${sorted}::uuid[]) ORDER BY id FOR UPDATE`;
    },

    async lockItem(tx: Tx, orgId: string, id: string) {
      await tx.$queryRaw`SELECT id FROM booking_items WHERE org_id = ${orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    },

    /**
     * Lazy hold expiry (ADR-0015): overdue pending items stop holding their slot. Limited to some
     * resources (a booking transaction) or the whole organisation (`null`, the daily job).
     * Returns the items it expired, so their tasks can follow and requesters be told.
     */
    async expireOverdue(tx: Tx, orgId: string, resourceIds: string[] | null, now: Date) {
      const where: Prisma.BookingItemWhereInput = {
        orgId,
        ...(resourceIds && { resourceId: { in: resourceIds } }),
        status: 'pending_approval',
        holdExpiresAt: { lte: now },
      };
      const rows = await tx.bookingItem.findMany({ where, include: itemInclude });
      if (rows.length > 0) {
        await tx.bookingItem.updateMany({
          where: { orgId, id: { in: rows.map((r) => r.id) }, status: 'pending_approval' },
          data: { status: 'expired', version: { increment: 1 } },
        });
      }
      return rows;
    },
    /**
     * Budgets a booking transaction on these resources may write to before it knows exactly
     * which (ADR-0018 §7): those of overdue holds it will expire and, for an override, of the
     * holding items it may bump. `null` resources = the whole organisation (daily job).
     */
    async budgetIdsNear(
      orgId: string,
      resourceIds: string[] | null,
      now: Date,
      bumpWindow?: { from: Date; to: Date },
    ) {
      const onResources = resourceIds ? { resourceId: { in: resourceIds } } : {};
      const rows = await db.bookingItem.findMany({
        where: {
          orgId,
          budgetId: { not: null },
          ...onResources,
          OR: [
            { status: 'pending_approval', holdExpiresAt: { lte: now } },
            ...(bumpWindow
              ? [
                  {
                    startsAt: { lt: bumpWindow.to },
                    endsAt: { gt: bumpWindow.from },
                    ...holdingAt(now),
                  },
                ]
              : []),
          ],
        },
        select: { budgetId: true },
        distinct: ['budgetId'],
      });
      return rows.map((r) => r.budgetId!);
    },
    /** Organisations with overdue holds, for the daily job. */
    async orgsWithOverdue(now: Date) {
      const rows = await db.bookingItem.findMany({
        where: { status: 'pending_approval', holdExpiresAt: { lte: now } },
        select: { orgId: true },
        distinct: ['orgId'],
      });
      return rows.map((r) => r.orgId);
    },
    /** Pending changes (D9) of these items that still hold. */
    pendingReplacements(client: DbClient, orgId: string, itemIds: string[], now: Date) {
      if (itemIds.length === 0) return Promise.resolve([]);
      return client.bookingItem.findMany({
        where: {
          orgId,
          replacesItemId: { in: itemIds },
          status: 'pending_approval',
          holdExpiresAt: { gt: now },
        },
        select: { id: true, replacesItemId: true },
      });
    },
    itemsByIds(orgId: string, ids: string[]) {
      return db.bookingItem.findMany({ where: { orgId, id: { in: ids } }, include: itemInclude });
    },

    createRequest(tx: Tx, data: Prisma.BookingRequestUncheckedCreateInput) {
      return tx.bookingRequest.create({ data });
    },
    createItem(tx: Tx, data: Prisma.BookingItemUncheckedCreateInput) {
      return tx.bookingItem.create({ data });
    },
    updateItem(tx: Tx, orgId: string, id: string, data: Prisma.BookingItemUncheckedUpdateInput) {
      return tx.bookingItem.update({
        where: { orgId_id: { orgId, id } },
        data,
        include: itemInclude,
      });
    },

    /** Cancels the given items if they still hold their slot. Returns the ones actually cancelled. */
    async cancelHolding(
      tx: Tx,
      orgId: string,
      ids: string[],
      now: Date,
      reason: string,
      byUserId: string,
    ) {
      if (ids.length === 0) return [];
      const rows = await tx.bookingItem.findMany({
        where: { orgId, id: { in: ids }, AND: [holdingAt(now)] },
        include: itemInclude,
      });
      for (const r of rows) {
        await tx.bookingItem.update({
          where: { orgId_id: { orgId, id: r.id } },
          data: {
            status: 'cancelled',
            cancelledAt: now,
            cancelReason: reason,
            cancelledById: byUserId,
            version: { increment: 1 },
          },
        });
      }
      return rows;
    },

    // ---------------------------------------------------- reads
    findItem(orgId: string, id: string) {
      return db.bookingItem.findUnique({
        where: { orgId_id: { orgId, id } },
        include: itemInclude,
      });
    },
    itemsOfRequest(orgId: string, requestId: string) {
      return db.bookingItem.findMany({ where: { orgId, requestId }, include: itemInclude });
    },
    findRequest(orgId: string, id: string) {
      return db.bookingRequest.findUnique({
        where: { orgId_id: { orgId, id } },
        include: requestInclude,
      });
    },

    listRequests(
      orgId: string,
      requesterId: string,
      scope: BookingScope,
      now: Date,
      cursor: { createdAt: Date; id: string } | undefined,
      limit: number,
    ) {
      const live: Prisma.BookingItemWhereInput = { endsAt: { gt: now }, AND: [holdingAt(now)] };
      const scopeWhere: Prisma.BookingRequestWhereInput =
        scope === 'upcoming'
          ? { items: { some: { status: 'confirmed', endsAt: { gt: now } } } }
          : scope === 'pending'
            ? {
                items: {
                  some: {
                    status: 'pending_approval',
                    holdExpiresAt: { gt: now },
                    endsAt: { gt: now },
                  },
                },
              }
            : { items: { none: live } };
      return db.bookingRequest.findMany({
        where: { orgId, requesterId, ...scopeWhere, ...afterCursor(cursor) },
        include: requestInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
    },
  };
}
export type BookingRepository = ReturnType<typeof bookingRepository>;
