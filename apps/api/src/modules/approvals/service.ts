import type { ApprovalScope, PolicyReason } from '@wb/shared';
import type { Db, Tx } from '../../platform/db';
import { approvalsRepository } from './repository';

export interface Decision {
  status: 'approved' | 'rejected' | 'expired' | 'cancelled';
  decidedById: string | null;
  comment: string | null;
  at: Date;
}

/**
 * Approval tasks. The booking service drives decisions (it owns the item and its lock) and calls
 * these inside its own transaction (ARCHITECTURE §5.2).
 */
export function approvalsService(db: Db) {
  const repo = approvalsRepository(db);
  return {
    create: (tx: Tx, orgId: string, itemId: string, reasons: PolicyReason[]) =>
      approvalsRepository(tx).create(tx, orgId, itemId, reasons),
    find: (orgId: string, id: string) => repo.find(orgId, id),
    decide: (tx: Tx, orgId: string, id: string, data: Decision) =>
      approvalsRepository(tx).decide(tx, orgId, id, data),
    closeForItems: (
      tx: Tx,
      orgId: string,
      itemIds: string[],
      status: 'expired' | 'cancelled',
      at: Date,
    ) => approvalsRepository(tx).closeForItems(tx, orgId, itemIds, status, at),
    queue: (
      orgId: string,
      scope: ApprovalScope,
      now: Date,
      cursor: { createdAt: Date; id: string } | undefined,
      limit: number,
    ) => repo.queue(orgId, scope, now, cursor, limit),
  };
}
export type ApprovalsService = ReturnType<typeof approvalsService>;
