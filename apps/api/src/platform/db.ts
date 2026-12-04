import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client';

export type Db = PrismaClient;
/** A client inside `db.$transaction(async (tx) => …)`. */
export type Tx = Prisma.TransactionClient;
/** Repositories accept either, so services decide the transaction boundary. */
export type DbClient = Db | Tx;

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function isForeignKeyViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003';
}

/** The Postgres error behind a driver-adapter failure, e.g. { code: '23P01', message: '…constraint "x"' }. */
function pgCause(err: unknown): { code?: string; message?: string } | undefined {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const meta = err.meta as
    { driverAdapterError?: { cause?: { code?: string; message?: string } } } | undefined;
  return meta?.driverAdapterError?.cause;
}

/** The overlap guard on booking_items fired (ADR-0007). */
export function isBookingOverlap(err: unknown): boolean {
  const cause = pgCause(err);
  return cause?.code === '23P01' && (cause.message ?? '').includes('booking_items_no_overlap');
}

export function createDb(databaseUrl: string): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}

/** True when the database answers and no migration is half-applied. */
export async function isDatabaseReady(db: Db): Promise<boolean> {
  try {
    const rows = await db.$queryRaw<{ total: bigint; unfinished: bigint }[]>`
      SELECT count(*) AS total,
             count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS unfinished
      FROM _prisma_migrations`;
    const row = rows[0];
    return row !== undefined && row.total > 0n && row.unfinished === 0n;
  } catch {
    return false;
  }
}
