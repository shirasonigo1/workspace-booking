import type { Conflict } from '@wb/shared';

/**
 * Pure availability maths (T2.4). The database is the final guard for exclusive resources
 * (EXCLUDE constraint); pooled capacity is checked here under a row lock on the resource.
 */

export interface Interval {
  startsAt: Date;
  endsAt: Date;
}
export interface Usage extends Interval {
  quantity: number;
}

export const overlaps = (a: Interval, b: Interval) =>
  a.startsAt < b.endsAt && b.startsAt < a.endsAt;

/**
 * Highest number of units in use at any moment inside [from, to). Bookings that don't overlap each
 * other don't add up: 5 units 9–10 and 5 units 11–12 peak at 5 for a 9–12 window, not 10.
 */
export function peakUsage(usages: Usage[], window: Interval): number {
  const events: [number, number][] = [];
  for (const u of usages) {
    if (!overlaps(u, window)) continue;
    const s = Math.max(u.startsAt.getTime(), window.startsAt.getTime());
    const e = Math.min(u.endsAt.getTime(), window.endsAt.getTime());
    events.push([s, u.quantity], [e, -u.quantity]);
  }
  // Ends sort before starts at the same instant: back-to-back bookings don't overlap ([start, end)).
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0;
  let peak = 0;
  for (const [, delta] of events) {
    current += delta;
    peak = Math.max(peak, current);
  }
  return peak;
}

export interface ExistingItem extends Usage {
  id: string;
  requesterId: string;
  holderName: string;
}

export interface CheckInput {
  bookingMode: 'exclusive' | 'pooled' | 'order';
  capacityUnits: number;
  item: Usage;
  existing: ExistingItem[];
  blocks: Interval[];
  /** Earlier items of the same draft on the same resource, with their draft index. */
  draftPrior: (Usage & { index: number })[];
  userId: string;
  isOrgAdmin: boolean;
}

export interface CheckResult {
  conflicts: Conflict[];
  /** Existing items an org admin's override would cancel; only meaningful when `bumpable`. */
  bumpIds: string[];
  /** True when every conflict is an existing booking that an admin may bump (D2). */
  bumpable: boolean;
  freeQuantity: number;
}

export function checkItem(input: CheckInput): CheckResult {
  const { item, isOrgAdmin } = input;
  const iso = (d: Date) => d.toISOString();
  const conflicts: Conflict[] = [];
  const blocks = input.blocks.filter((b) => overlaps(b, item));
  const existing = input.existing.filter((x) => overlaps(x, item));
  const draft = input.draftPrior.filter((x) => overlaps(x, item));

  if (input.bookingMode === 'order') {
    return { conflicts, bumpIds: [], bumpable: false, freeQuantity: Number.MAX_SAFE_INTEGER };
  }
  for (const b of blocks)
    conflicts.push({ kind: 'external', startsAt: iso(b.startsAt), endsAt: iso(b.endsAt) });

  if (input.bookingMode === 'exclusive') {
    for (const x of existing) {
      const mine = x.requesterId === input.userId;
      conflicts.push({
        kind: 'booking',
        startsAt: iso(x.startsAt),
        endsAt: iso(x.endsAt),
        mine,
        ...(isOrgAdmin && { holderName: x.holderName, itemId: x.id }),
        ...(!isOrgAdmin && mine && { itemId: x.id }),
      });
    }
    for (const d of draft) conflicts.push({ kind: 'draft', otherIndex: d.index });
    const onlyBookings = blocks.length === 0 && draft.length === 0 && existing.length > 0;
    return {
      conflicts,
      bumpIds: existing.map((x) => x.id),
      bumpable: onlyBookings,
      freeQuantity: conflicts.length === 0 ? 1 : 0,
    };
  }

  // pooled
  const used = peakUsage([...existing, ...draft], item);
  const free = blocks.length > 0 ? 0 : Math.max(0, input.capacityUnits - used);
  if (item.quantity > free && blocks.length === 0) {
    conflicts.push({ kind: 'capacity', requested: item.quantity, available: free });
  }
  return { conflicts, bumpIds: [], bumpable: false, freeQuantity: free };
}
