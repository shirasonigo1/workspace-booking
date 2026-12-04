import { z } from 'zod';

/** Money is always integer minor units plus an ISO 4217 currency (DATABASE.md §1). */
export const Currency = z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code, e.g. EUR');

export const Money = z.object({
  amountMinor: z.int(),
  currency: Currency,
});
export type Money = z.infer<typeof Money>;

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`Cannot add ${a.currency} to ${b.currency}`);
  }
  const amountMinor = a.amountMinor + b.amountMinor;
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error('Money amount out of safe integer range');
  }
  return { amountMinor, currency: a.currency };
}
