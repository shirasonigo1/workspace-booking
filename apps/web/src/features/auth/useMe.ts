import { useQuery } from '@tanstack/react-query';
import { MeResponse, type Role } from '@wb/shared';
import { ApiError, apiGet } from '@/lib/api';
import { useAuth } from './AuthProvider';

export function useMe() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ['me', session?.userId],
    queryFn: () => apiGet('/me', MeResponse),
    enabled: Boolean(session),
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  });
}

/** For use below AppShell, where /me has already loaded. */
export function useMeData() {
  const me = useMe().data;
  if (!me) throw new Error('useMeData used before /me loaded');
  return me;
}

export const hasRole = (roles: readonly Role[], ...wanted: Role[]) =>
  wanted.some((r) => roles.includes(r));
