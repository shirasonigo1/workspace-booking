import { AuditLogQuery, type AuditLogPage } from '@wb/shared';
import type { RequestContext } from '../../platform/context';
import { decodeCursor, encodeCursor } from '../../platform/cursor';
import type { Db } from '../../platform/db';
import { auditRepository } from './repository';
import type { DbClient } from '../../platform/db';
import type { Prisma } from '../../generated/prisma/client';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  data?: Prisma.InputJsonObject;
}

/** Append one audit row. Call it with the same transaction client as the change it records. */
export async function recordAudit(client: DbClient, ctx: RequestContext, entry: AuditEntry) {
  await client.auditLog.create({
    data: {
      orgId: ctx.orgId,
      actorUserId: ctx.actor === 'system' ? null : ctx.userId,
      actorKind: ctx.actor,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      data: entry.data ?? {},
      requestId: ctx.requestId,
    },
  });
}

/** The organisation's audit log for org admins (T3.9), newest first. */
export function auditService(db: Db) {
  const repo = auditRepository(db);
  async function list(ctx: RequestContext, query: unknown): Promise<AuditLogPage> {
    const q = AuditLogQuery.parse(query);
    const rows = await repo.list(
      ctx.orgId,
      {
        ...(q.entityType && { entityType: q.entityType }),
        ...(q.entityId && { entityId: q.entityId }),
        ...(q.actorId && { actorId: q.actorId }),
        ...(q.action && { action: q.action }),
        ...(q.from && { from: new Date(q.from) }),
        ...(q.to && { to: new Date(q.to) }),
      },
      decodeCursor(q.cursor),
      q.limit,
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        actor: r.actor,
        actorKind: r.actorKind,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        data: (r.data ?? {}) as Record<string, unknown>,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }
  /** For callers with no transaction of their own, e.g. the assistant's tool calls (AI_DESIGN §1). */
  const record = (ctx: RequestContext, entry: AuditEntry) => recordAudit(db, ctx, entry);

  return { list, record };
}
export type AuditService = ReturnType<typeof auditService>;
