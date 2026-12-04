import type { DbClient } from '../../platform/db';
import { afterCursor } from '../../platform/cursor';

export function notificationsRepository(db: DbClient) {
  return {
    list(
      orgId: string,
      userId: string,
      opts: { unread: boolean; cursor?: { createdAt: Date; id: string }; limit: number },
    ) {
      return db.notification.findMany({
        where: { orgId, userId, ...(opts.unread && { readAt: null }), ...afterCursor(opts.cursor) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: opts.limit + 1,
      });
    },
    unreadCount(orgId: string, userId: string) {
      return db.notification.count({ where: { orgId, userId, readAt: null } });
    },
    find(orgId: string, userId: string, id: string) {
      return db.notification.findFirst({ where: { orgId, userId, id } });
    },
    markRead(orgId: string, userId: string, ids: string[] | 'all', at: Date) {
      return db.notification.updateMany({
        where: { orgId, userId, readAt: null, ...(ids !== 'all' && { id: { in: ids } }) },
        data: { readAt: at },
      });
    },
    /** Idempotent: the id is the outbox event id, so a redelivery inserts nothing. */
    insert(row: { id: string; orgId: string; userId: string; kind: string; payload: object }) {
      return db.notification.createMany({ data: [row], skipDuplicates: true });
    },
  };
}
