import { z } from 'zod';
import { BudgetPeriod, LedgerKind } from '../domain/enums';
import { Money } from '../domain/money';

/** YYYY-MM-DD, the first day of a budget period. */
export const PeriodStart = z
  .string()
  .regex(/^\d{4}-\d{2}-01$/, 'The first day of a period, e.g. 2026-12-01');

export const PeriodInfo = z.object({
  start: z.iso.date(),
  /** exclusive */
  end: z.iso.date(),
  label: z.string(),
});
export type PeriodInfo = z.infer<typeof PeriodInfo>;

const GroupRef = z.object({ id: z.uuid(), name: z.string() });

/**
 * One group's budget for one period (ADR-0008). `id` is null while nothing has been charged or
 * allocated yet; such a budget has 0 available (ADR-0018).
 */
export const BudgetSummary = z.object({
  id: z.uuid().nullable(),
  group: GroupRef,
  period: PeriodInfo,
  allocated: Money,
  reserved: Money,
  committed: Money,
  /** allocated − reserved − committed; below zero while over-budget items wait for approval */
  available: Money,
  /** false until an admin allocates it (POST /admin/budgets); allocation happens once */
  hasAllocation: z.boolean(),
});
export type BudgetSummary = z.infer<typeof BudgetSummary>;

export const BudgetList = z.object({
  period: PeriodInfo,
  periodKind: BudgetPeriod,
  items: z.array(BudgetSummary),
});
export type BudgetList = z.infer<typeof BudgetList>;

export const BudgetListQuery = z.object({ periodStart: PeriodStart.optional() });

export const LedgerEntry = z.object({
  id: z.uuid(),
  kind: LedgerKind,
  /** signed only for adjustments */
  amount: Money,
  item: z.object({ id: z.uuid(), requestId: z.uuid(), resourceName: z.string() }).nullable(),
  createdBy: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  actorKind: z.enum(['user', 'assistant', 'system']),
  memo: z.string(),
  createdAt: z.iso.datetime(),
});
export type LedgerEntry = z.infer<typeof LedgerEntry>;

export const LedgerPage = z.object({
  items: z.array(LedgerEntry),
  nextCursor: z.string().nullable(),
});
export type LedgerPage = z.infer<typeof LedgerPage>;

const Memo = z.string().trim().max(500);
const Amount = z.int().min(1).max(Number.MAX_SAFE_INTEGER);

export const AllocateBudgetRequest = z.object({
  groupId: z.uuid(),
  periodStart: PeriodStart,
  amountMinor: Amount,
  memo: Memo.default(''),
});
export type AllocateBudgetRequest = z.input<typeof AllocateBudgetRequest>;

/** Approved extra expenditure (D12). */
export const TopUpRequest = z.object({ amountMinor: Amount, memo: Memo.min(1) });
export type TopUpRequest = z.input<typeof TopUpRequest>;

/** An admin correction, either direction. */
export const AdjustmentRequest = z.object({
  amountMinor: z
    .int()
    .min(-Number.MAX_SAFE_INTEGER)
    .max(Number.MAX_SAFE_INTEGER)
    .refine((n) => n !== 0, 'An adjustment is not zero'),
  memo: Memo.min(1),
});
export type AdjustmentRequest = z.input<typeof AdjustmentRequest>;

/** What a draft would do to the paying group's budgets (preview, UX §4.4). */
export const BudgetImpact = z.object({
  /** null: nobody can pay (NO_BUDGET_GROUP) */
  group: GroupRef.nullable(),
  lines: z.array(
    z.object({
      period: PeriodInfo,
      budgetId: z.uuid().nullable(),
      availableBefore: Money,
      charge: Money,
      availableAfter: Money,
    }),
  ),
});
export type BudgetImpact = z.infer<typeof BudgetImpact>;

/** For the approver: the item's budget now and the top-up approving it would record (ADR-0018 §4). */
export const ApprovalBudget = z.object({
  group: GroupRef,
  period: PeriodInfo,
  /** available now, with this item's reservation counted */
  available: Money,
  topUp: Money,
});
export type ApprovalBudget = z.infer<typeof ApprovalBudget>;
