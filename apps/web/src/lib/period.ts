import type { BudgetPeriod } from '@wb/shared';

const MONTHS: Record<BudgetPeriod, number> = { monthly: 1, quarterly: 3, annual: 12 };

/** The start (YYYY-MM-01) of the period `n` periods after the one starting on `start`. */
export function shiftPeriod(start: string, kind: BudgetPeriod, n: number): string {
  const y = Number(start.slice(0, 4));
  const m = Number(start.slice(5, 7));
  const total = y * 12 + (m - 1) + n * MONTHS[kind];
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}
