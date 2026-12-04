import type { ApprovalScope, PolicyReason } from '@wb/shared';
import type { Prisma } from '../../generated/prisma/client';
import type { DbClient, Tx } from '../../platform/db';
import { afterCursor } from '../../platform/cursor';

/** Approval tasks (ADR-0017): one per booking item that needs an org admin's decision. */
export function approvalsRepository(db: DbClient) {
  return {
    create(tx: Tx, orgId: string, bookingItemId: string, reasons: PolicyReason[]) {
      return tx.approvalTask.create({
        data: { orgId, bookingItemId, reasons: reasons as unknown as Prisma.InputJsonArray },
      });
    },
    find(orgId: string, id: string) {
      return db.approvalTask.findUnique({ where: { orgId_id: { orgId, id } } });
    },
    /**
     * Moves a pending task to its decision. The `status: 'pending'` condition makes a second,
     * concurrent decision update nothing; the caller checks the count.
     */
    decide(
      tx: Tx,
      orgId: string,
      id: string,
      data: {
        status: 'approved' | 'rejected' | 'expired' | 'cancelled';
        decidedById: string | null;
        comment: string | null;
        at: Date;
      },
    ) {
      return tx.approvalTask.updateMany({
        where: { orgId, id, status: 'pending' },
        data: {
          status: data.status,
          decidedById: data.decidedById,
          comment: data.comment,
          decidedAt: data.at,
        },
      });
    },
    /** For items that stopped holding (expired, cancelled, bumped): their pending task follows. */
    closeForItems(
      tx: Tx,
      orgId: string,
      itemIds: string[],
      status: 'expired' | 'cancelled',
      at: Date,
    ) {
      if (itemIds.length === 0) return Promise.resolve({ count: 0 });
      return tx.approvalTask.updateMany({
        where: { orgId, bookingItemId: { in: itemIds }, status: 'pending' },
        data: { status, decidedAt: at },
      });
    },
    /** Pending = still deciding; a task whose hold ran out shows under decided, as expired. */
    queue(
      orgId: string,
      scope: ApprovalScope,
      now: Date,
      cursor: { createdAt: Date; id: string } | undefined,
      limit: number,
    ) {
      const live: Prisma.ApprovalTaskWhereInput = {
        status: 'pending',
        item: { holdExpiresAt: { gt: now } },
      };
      return db.approvalTask.findMany({
        where: {
          orgId,
          ...(scope === 'pending' ? live : { NOT: live }),
          ...afterCursor(cursor),
        },
        select: { id: true, bookingItemId: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
    },
  };
}
export type ApprovalsRepository = ReturnType<typeof approvalsRepository>;
