import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BudgetList, BudgetSummary, LedgerPage } from '@wb/shared';
import { apiGet, apiPost } from '@/lib/api';

const q = (periodStart?: string) => (periodStart ? `?periodStart=${periodStart}` : '');

/** The user's groups' budgets for a period (the current one by default). */
export const useMyBudgets = (periodStart?: string) =>
  useQuery({
    queryKey: ['budgets', 'me', periodStart ?? 'current'],
    queryFn: () => apiGet(`/me/budgets${q(periodStart)}`, BudgetList),
  });

export const useAdminBudgets = (periodStart?: string) =>
  useQuery({
    queryKey: ['budgets', 'admin', periodStart ?? 'current'],
    queryFn: () => apiGet(`/admin/budgets${q(periodStart)}`, BudgetList),
  });

export const useLedger = (budgetId: string | null) =>
  useInfiniteQuery({
    queryKey: ['budgets', 'ledger', budgetId],
    enabled: budgetId !== null,
    queryFn: ({ pageParam }) =>
      apiGet(
        `/budgets/${budgetId}/ledger?limit=20${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
        LedgerPage,
      ),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

function useBudgetMutation<V>(fn: (v: V) => Promise<BudgetSummary>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ queryKey: ['budgets'] }),
  });
}

export const useAllocate = () =>
  useBudgetMutation((v: { groupId: string; periodStart: string; amountMinor: number }) =>
    apiPost('/admin/budgets', BudgetSummary, v),
  );

/** One Idempotency-Key per attempt (API.md §1); the caller keeps it across a retry. */
export const useTopUp = () =>
  useBudgetMutation((v: { id: string; amountMinor: number; memo: string; key: string }) =>
    apiPost(
      `/admin/budgets/${v.id}/top-ups`,
      BudgetSummary,
      { amountMinor: v.amountMinor, memo: v.memo },
      { 'idempotency-key': v.key },
    ),
  );

export const useAdjust = () =>
  useBudgetMutation((v: { id: string; amountMinor: number; memo: string }) =>
    apiPost(`/admin/budgets/${v.id}/adjustments`, BudgetSummary, {
      amountMinor: v.amountMinor,
      memo: v.memo,
    }),
  );
