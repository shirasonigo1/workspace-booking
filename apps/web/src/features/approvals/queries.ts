import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApprovalQueue, ApprovalQueueItem, type ApprovalScope } from '@wb/shared';
import { apiGet, apiPost } from '@/lib/api';

export const useApprovalQueue = (status: ApprovalScope) =>
  useInfiniteQuery({
    queryKey: ['approvals', status],
    queryFn: ({ pageParam }) =>
      apiGet(
        `/approvals?status=${status}&limit=20${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
        ApprovalQueue,
      ),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export function useDecide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      decision,
      comment,
    }: {
      id: string;
      decision: 'approve' | 'reject';
      comment?: string;
    }) =>
      // One key per click (API.md §1); the server answers a repeat with the first result.
      apiPost(`/approvals/${id}/${decision}`, ApprovalQueueItem, comment ? { comment } : {}, {
        'idempotency-key': crypto.randomUUID(),
      }),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['approvals'] }),
        qc.invalidateQueries({ queryKey: ['bookings'] }),
        qc.invalidateQueries({ queryKey: ['notifications'] }),
      ]),
  });
}
