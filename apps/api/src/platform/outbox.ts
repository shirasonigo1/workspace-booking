import type { Logger } from 'pino';
import type { Clock } from './clock';
import type { Db, Tx } from './db';

/**
 * Transactional outbox (ADR-0009, ADR-0015). Business code writes events in its own transaction;
 * `drain` delivers them after commit, at least once. Handlers must be idempotent.
 */
export interface OutboxEventRow {
  id: string;
  orgId: string;
  topic: string;
  payload: unknown;
  attempts: number;
}

export type OutboxHandler = (tx: Tx, event: OutboxEventRow) => Promise<void>;

export const MAX_ATTEMPTS = 10;

export async function enqueue(
  tx: Tx,
  orgId: string,
  topic: string,
  payload: Record<string, unknown>,
  dedupeKey?: string,
): Promise<void> {
  await tx.outboxEvent.createMany({
    data: [{ orgId, topic, payload: payload as object, dedupeKey: dedupeKey ?? null }],
    skipDuplicates: true,
  });
}

/** Runs work after the HTTP response. Locally: detached promise. On Vercel: waitUntil (T2.11). */
export type Background = (task: () => Promise<void>) => void;

export function detachedBackground(logger: Logger): Background {
  return (task) => {
    setImmediate(() => {
      task().catch((err: unknown) => logger.error({ err }, 'background task failed'));
    });
  };
}

export function createOutbox(
  db: Db,
  handlers: Record<string, OutboxHandler>,
  clock: Clock,
  logger: Logger,
) {
  /** Delivers one due event. Returns false when none is due. Each event gets its own transaction. */
  async function deliverOne(): Promise<boolean> {
    return db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<OutboxEventRow[]>`
        SELECT id, org_id AS "orgId", topic, payload, attempts
        FROM outbox_events
        WHERE status = 'pending' AND next_attempt_at <= ${clock.now()}
        ORDER BY next_attempt_at, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      const event = rows[0];
      if (!event) return false;
      const handler = handlers[event.topic];
      try {
        if (!handler) throw new Error(`No handler for topic ${event.topic}`);
        // A savepoint keeps a failed handler's partial writes out while still recording the attempt.
        await tx.$executeRaw`SAVEPOINT outbox_handler`;
        await handler(tx, event);
        await tx.$executeRaw`RELEASE SAVEPOINT outbox_handler`;
        await tx.outboxEvent.update({
          where: { id: event.id },
          data: { status: 'done', attempts: event.attempts + 1, lastError: null },
        });
      } catch (err) {
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT outbox_handler`.catch(() => undefined);
        const attempts = event.attempts + 1;
        const dead = attempts >= MAX_ATTEMPTS;
        const delayMs = Math.min(2 ** attempts * 1000, 3600_000);
        logger.warn(
          { eventId: event.id, topic: event.topic, attempts, dead, err },
          'outbox delivery failed',
        );
        await tx.outboxEvent.update({
          where: { id: event.id },
          data: {
            attempts,
            status: dead ? 'dead' : 'pending',
            nextAttemptAt: new Date(clock.now().getTime() + delayMs),
            lastError: String(err instanceof Error ? err.message : err).slice(0, 1000),
          },
        });
      }
      return true;
    });
  }

  /** Delivers due events until none is left or `limit` is reached. */
  async function drain(limit = 100): Promise<number> {
    let n = 0;
    while (n < limit && (await deliverOne())) n++;
    return n;
  }

  return { drain };
}
export type Outbox = ReturnType<typeof createOutbox>;
