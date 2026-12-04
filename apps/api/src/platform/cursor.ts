import { validationFailed } from './errors';

/** Opaque keyset cursor over (createdAt desc, id desc). */
export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(
  cursor: string | undefined,
): { createdAt: Date; id: string } | undefined {
  if (!cursor) return undefined;
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const createdAt = new Date(iso ?? '');
  if (!id || Number.isNaN(createdAt.getTime())) {
    throw validationFailed('Invalid cursor', [
      { path: ['cursor'], message: 'Not a cursor from this API' },
    ]);
  }
  return { createdAt, id };
}

/** Prisma `where` fragment for "after this cursor" in (createdAt desc, id desc) order. */
export const afterCursor = (c: { createdAt: Date; id: string } | undefined) =>
  c
    ? { OR: [{ createdAt: { lt: c.createdAt } }, { createdAt: c.createdAt, id: { lt: c.id } }] }
    : {};
