import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  BookingItem,
  BookingRequest,
  BookingRequestList,
  NotificationList,
  type BookingScope,
} from '@wb/shared';
import { apiGet, apiPatch, apiPost } from '@/lib/api';

export const useBookingList = (scope: BookingScope) =>
  useInfiniteQuery({
    queryKey: ['bookings', 'list', scope],
    queryFn: ({ pageParam }) =>
      apiGet(
        `/booking-requests?scope=${scope}&limit=20${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
        BookingRequestList,
      ),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

export const useBooking = (id: string) =>
  useQuery({
    queryKey: ['bookings', 'one', id],
    queryFn: () => apiGet(`/booking-requests/${id}`, BookingRequest),
  });

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['bookings'] }),
      qc.invalidateQueries({ queryKey: ['catalog'] }),
      qc.invalidateQueries({ queryKey: ['notifications'] }),
    ]);
}

export function useModifyItem() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: { ifVersion: number; startsAt?: string; endsAt?: string; quantity?: number };
    }) => apiPatch(`/booking-items/${id}`, BookingItem, body),
    onSettled: invalidate,
  });
}

export function useCancelItem() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      apiPost(`/booking-items/${id}/cancel`, BookingItem, reason ? { reason } : {}),
    onSettled: invalidate,
  });
}

export function useCancelRequest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id }: { id: string }) =>
      apiPost(`/booking-requests/${id}/cancel`, BookingRequest, {}),
    onSettled: invalidate,
  });
}

export const useNotifications = () =>
  useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiGet('/notifications?limit=20', NotificationList),
    refetchInterval: 30_000,
  });

/** Read-state is the one place optimistic UI is allowed (UX_DESIGN §5). */
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') =>
      apiPost(id === 'all' ? '/notifications/read-all' : `/notifications/${id}/read`, null, {}),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const prev = qc.getQueryData<NotificationList>(['notifications']);
      if (prev) {
        const now = new Date().toISOString();
        const items = prev.items.map((n) =>
          id === 'all' || n.id === id ? { ...n, readAt: n.readAt ?? now } : n,
        );
        qc.setQueryData<NotificationList>(['notifications'], {
          ...prev,
          items,
          unreadCount:
            id === 'all'
              ? 0
              : Math.max(
                  0,
                  prev.unreadCount - (prev.items.some((n) => n.id === id && !n.readAt) ? 1 : 0),
                ),
        });
      }
      return { prev };
    },
    onError: (_e, _id, c) => c?.prev && qc.setQueryData(['notifications'], c.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}
