import type { BudgetPeriod, PolicyReason } from '@wb/shared';
import { formatMinor } from '../policy';
import { localParts } from '../policy/localTime';

/**
 * Pure budget maths (ADR-0008, ADR-0018): periods, ledger effects, over-budget detection.
 * No I/O and no clock.
 */

export interface Period {
  /** YYYY-MM-DD, first day of the period (inclusive) */
  start: string;
  /** YYYY-MM-DD, first day after the period (exclusive) */
  end: string;
}

const MONTHS: Record<BudgetPeriod, number> = { monthly: 1, quarterly: 3, annual: 12 };
const ymd = (y: number, m: number) =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;

function addMonths(y: number, m: number, n: number): [number, number] {
  const total = y * 12 + (m - 1) + n;
  return [Math.floor(total / 12), (total % 12) + 1];
}

/** The organisation's period containing `instant`, by its local date in `tz` (D11). */
export function periodContaining(instant: Date, tz: string, period: BudgetPeriod): Period {
  const [y, m] = localParts(instant, tz).date.split('-').map(Number) as [number, number];
  const len = MONTHS[period];
  const firstMonth = Math.floor((m - 1) / len) * len + 1;
  const [ey, em] = addMonths(y, firstMonth, len);
  return { start: ymd(y, firstMonth), end: ymd(ey, em) };
}

/** The period that starts on `start`, or null if no period of this kind starts that day. */
export function periodStartingOn(start: string, period: BudgetPeriod): Period | null {
  const match = /^(\d{4})-(\d{2})-01$/.exec(start);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12 || (m - 1) % MONTHS[period] !== 0) return null;
  const [ey, em] = addMonths(y, m, MONTHS[period]);
  return { start, end: ymd(ey, em) };
}

/** "Dec 2026", "Q1 2027", "2027" */
export function periodLabel(start: string, period: BudgetPeriod): string {
  const y = start.slice(0, 4);
  const m = Number(start.slice(5, 7));
  if (period === 'annual') return y;
  if (period === 'quarterly') return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
  const name = new Date(Date.UTC(2000, m - 1, 1)).toLocaleString('en-GB', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${name} ${y}`;
}

// ------------------------------------------------------------------ ledger
export type LedgerKind =
  'allocation' | 'top_up' | 'reserve' | 'release_reservation' | 'commit' | 'refund' | 'adjustment';

export interface Balance {
  allocated: bigint;
  reserved: bigint;
  committed: bigint;
}
export const available = (b: Balance) => b.allocated - b.reserved - b.committed;
export const EMPTY: Balance = { allocated: 0n, reserved: 0n, committed: 0n };

/** What one ledger entry does to a balance (DATABASE.md §3.6). */
export function apply(b: Balance, kind: LedgerKind, amount: bigint): Balance {
  switch (kind) {
    case 'allocation':
    case 'top_up':
    case 'adjustment':
      return { ...b, allocated: b.allocated + amount };
    case 'reserve':
      return { ...b, reserved: b.reserved + amount };
    case 'release_reservation':
      return { ...b, reserved: b.reserved - amount };
    case 'commit':
      return { ...b, committed: b.committed + amount };
    case 'refund':
      return { ...b, committed: b.committed - amount };
  }
}

export type HoldingState = 'none' | 'pending' | 'confirmed';

/**
 * The ledger kinds an item's move writes, in order (ADR-0018 §5). A top-up on approval is
 * decided separately, under the lock, because it depends on the balance.
 */
export function movement(from: HoldingState, to: HoldingState): LedgerKind[] {
  if (from === to) return [];
  if (from === 'none') return [to === 'pending' ? 'reserve' : 'commit'];
  if (from === 'pending')
    return to === 'confirmed' ? ['release_reservation', 'commit'] : ['release_reservation'];
  return to === 'none' ? ['refund'] : []; // confirmed never goes back to pending
}

// ------------------------------------------------------------ over budget
export interface Charge {
  /** Key of the budget it falls in, e.g. the period start. */
  budgetKey: string;
  amount: bigint;
}

/**
 * Walks the charges in order against what each budget has available (a budget missing from
 * `availableByKey` has 0, ADR-0018 §2) and returns each charge's shortfall (0 when it fits).
 * Every charge uses up its amount, fitting or not, because a pending item reserves it too.
 */
export function shortfalls(charges: Charge[], availableByKey: Map<string, bigint>): bigint[] {
  const left = new Map(availableByKey);
  return charges.map((c) => {
    if (c.amount <= 0n) return 0n;
    const have = left.get(c.budgetKey) ?? 0n;
    left.set(c.budgetKey, have - c.amount);
    const positive = have > 0n ? have : 0n;
    return c.amount > positive ? c.amount - positive : 0n;
  });
}

export function overBudgetReason(
  shortfall: bigint,
  groupName: string,
  periodName: string,
  currency: string,
): PolicyReason {
  return {
    code: 'OVER_BUDGET',
    message: `Exceeds the ${groupName} budget for ${periodName} by ${formatMinor(shortfall, currency)}`,
    effect: 'needs_approval',
    params: {
      shortfallMinor: Number(shortfall),
      group: groupName,
      period: periodName,
    },
  };
}
