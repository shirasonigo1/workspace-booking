import type { Prisma } from '../../generated/prisma/client';
import { afterCursor } from '../../platform/cursor';
import type { DbClient } from '../../platform/db';

export function auditRepository(db: DbClient) {
  return {
    list(
      orgId: string,
      f: {
        entityType?: string;
        entityId?: string;
        actorId?: string;
        action?: string;
        from?: Date;
        to?: Date;
      },
      cursor: { createdAt: Date; id: string } | undefined,
      limit: number,
    ) {
      const where: Prisma.AuditLogWhereInput = {
        orgId,
        ...(f.entityType && { entityType: f.entityType }),
        ...(f.entityId && { entityId: f.entityId }),
        ...(f.actorId && { actorUserId: f.actorId }),
        ...(f.action && { action: f.action }),
        ...((f.from || f.to) && {
          createdAt: { ...(f.from && { gte: f.from }), ...(f.to && { lt: f.to }) },
        }),
        ...afterCursor(cursor),
      };
      return db.auditLog.findMany({
        where,
        include: { actor: { select: { id: true, displayName: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
    },
  };
}
