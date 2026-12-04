import { createHash } from 'node:crypto';
import type { RequestContext } from './context';
import type { DbClient, Tx } from './db';
import { AppError, validationFailed } from './errors';

const TTL_MS = 24 * 3600_000;

/**
 * Idempotency-Key handling (API.md §1): one key per attempt, per user, kept 24 h. Only a
 * successful response is stored, so a failed request can be retried with the same key.
 */
export function idempotency(db: DbClient) {
  return {
    /** 8–200 characters. */
    require(key: string | undefined): asserts key is string {
      if (!key || key.length < 8 || key.length > 200) {
        throw validationFailed('Idempotency-Key header is required', [
          {
            path: ['Idempotency-Key'],
            message: 'Send a unique key of 8–200 characters per attempt',
          },
        ]);
      }
    },

    hash: (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex'),

    deleteExpired(ctx: RequestContext, key: string, now: Date) {
      return db.idempotencyKey.deleteMany({
        where: { orgId: ctx.orgId, userId: ctx.userId, key, expiresAt: { lte: now } },
      });
    },

    /** The stored response for this key, if a request with it already succeeded. */
    async stored(client: DbClient, ctx: RequestContext, key: string, requestHash: string) {
      const k = await client.idempotencyKey.findUnique({
        where: { orgId_userId_key: { orgId: ctx.orgId, userId: ctx.userId, key } },
      });
      if (!k || k.statusCode === 0) return undefined;
      if (k.requestHash !== requestHash) {
        throw new AppError(
          'IDEMPOTENCY_MISMATCH',
          'This Idempotency-Key was used for a different request',
        );
      }
      return { status: k.statusCode, body: k.response };
    },

    /** Claims the key; a concurrent request with the same key fails on the primary key. */
    insert(tx: Tx, ctx: RequestContext, key: string, requestHash: string, now: Date) {
      return tx.idempotencyKey.create({
        data: {
          orgId: ctx.orgId,
          userId: ctx.userId,
          key,
          requestHash,
          expiresAt: new Date(now.getTime() + TTL_MS),
          statusCode: 0,
          response: {},
        },
      });
    },

    save(tx: Tx, ctx: RequestContext, key: string, statusCode: number, response: object) {
      return tx.idempotencyKey.update({
        where: { orgId_userId_key: { orgId: ctx.orgId, userId: ctx.userId, key } },
        data: { statusCode, response },
      });
    },
  };
}

export const keyInProgress = () =>
  new AppError(
    'INVALID_STATE',
    'A request with this Idempotency-Key is still in progress; retry shortly',
  );
export type Idempotency = ReturnType<typeof idempotency>;
