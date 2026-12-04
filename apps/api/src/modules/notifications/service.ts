import { z } from 'zod';
import type { NotificationItem, NotificationList } from '@wb/shared';
import type { Clock } from '../../platform/clock';
import type { RequestContext } from '../../platform/context';
import { decodeCursor, encodeCursor } from '../../platform/cursor';
import type { Db } from '../../platform/db';
import { notFound } from '../../platform/errors';
import type { OutboxHandler } from '../../platform/outbox';
import { notificationsRepository } from './repository';

/** Outbox topic other modules enqueue to notify a user in the app (T2.8). */
export const NOTIFY_TOPIC = 'notify.in_app';

export const NotifyPayload = z.object({
  userId: z.uuid(),
  kind: z.string().min(1),
  title: z.string(),
  body: z.string(),
  link: z.string().nullable(),
});
export type NotifyPayload = z.infer<typeof NotifyPayload>;

const Payload = z.object({ title: z.string(), body: z.string(), link: z.string().nullable() });

const ListQuery = z.object({
  unread: z.enum(['true', 'false']).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function notificationsService(db: Db, clock: Clock) {
  const repo = notificationsRepository(db);

  async function list(ctx: RequestContext, query: unknown): Promise<NotificationList> {
    const q = ListQuery.parse(query);
    const rows = await repo.list(ctx.orgId, ctx.userId, {
      unread: q.unread === 'true',
      cursor: decodeCursor(q.cursor),
      limit: q.limit,
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toItem),
      unreadCount: await repo.unreadCount(ctx.orgId, ctx.userId),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async function markRead(ctx: RequestContext, id: string): Promise<void> {
    if (!(await repo.find(ctx.orgId, ctx.userId, id))) throw notFound('Notification');
    await repo.markRead(ctx.orgId, ctx.userId, [id], clock.now());
  }

  async function readAll(ctx: RequestContext): Promise<void> {
    await repo.markRead(ctx.orgId, ctx.userId, 'all', clock.now());
  }

  const handleNotify: OutboxHandler = async (tx, event) => {
    const p = NotifyPayload.parse(event.payload);
    await notificationsRepository(tx).insert({
      id: event.id,
      orgId: event.orgId,
      userId: p.userId,
      kind: p.kind,
      payload: { title: p.title, body: p.body, link: p.link },
    });
  };

  return { list, markRead, readAll, handlers: { [NOTIFY_TOPIC]: handleNotify } };
}

function toItem(n: {
  id: string;
  kind: string;
  payload: unknown;
  createdAt: Date;
  readAt: Date | null;
}): NotificationItem {
  const p = Payload.safeParse(n.payload);
  return {
    id: n.id,
    kind: n.kind,
    title: p.success ? p.data.title : n.kind,
    body: p.success ? p.data.body : '',
    link: p.success ? p.data.link : null,
    createdAt: n.createdAt.toISOString(),
    readAt: n.readAt?.toISOString() ?? null,
  };
}

export type NotificationsService = ReturnType<typeof notificationsService>;
