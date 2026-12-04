import { z } from 'zod';
import { notFound } from './errors';

const Uuid = z.uuid();

/** A malformed id can't match anything, so it is reported as not found (API.md §1). */
export function idParam(value: unknown, what = 'Resource'): string {
  const parsed = Uuid.safeParse(value);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}
