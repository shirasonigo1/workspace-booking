import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AccessGrant,
  AccessGrantList,
  ApprovalRule,
  ApprovalRuleList,
  AuditLogPage,
  BookingRule,
  BookingRuleList,
  SimulationResult,
  AdminGroup,
  AdminGroupList,
  AdminResource,
  AdminResourceList,
  AdminUser,
  AdminUserList,
  Location,
  LocationList,
  ResourceType,
  ResourceTypeList,
} from '@wb/shared';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';

export const adminKeys = {
  users: ['admin', 'users'] as const,
  groups: ['admin', 'groups'] as const,
  locations: ['admin', 'locations'] as const,
  types: ['admin', 'types'] as const,
  resources: ['admin', 'resources'] as const,
  grants: ['admin', 'grants'] as const,
  bookingRules: ['admin', 'booking-rules'] as const,
  approvalRules: ['admin', 'approval-rules'] as const,
};

export const useUsers = (enabled = true) =>
  useQuery({
    queryKey: adminKeys.users,
    queryFn: () => apiGet('/admin/users', AdminUserList),
    enabled,
  });
export const useGroups = () =>
  useQuery({ queryKey: adminKeys.groups, queryFn: () => apiGet('/admin/groups', AdminGroupList) });
export const useLocations = () =>
  useQuery({
    queryKey: adminKeys.locations,
    queryFn: () => apiGet('/admin/locations', LocationList),
  });
export const useTypes = () =>
  useQuery({
    queryKey: adminKeys.types,
    queryFn: () => apiGet('/admin/resource-types', ResourceTypeList),
  });
export const useResources = () =>
  useQuery({
    queryKey: adminKeys.resources,
    queryFn: () => apiGet('/admin/resources', AdminResourceList),
  });
export const useGrants = () =>
  useQuery({
    queryKey: adminKeys.grants,
    queryFn: () => apiGet('/admin/access-grants', AccessGrantList),
  });

/**
 * A mutation that refreshes the given admin lists and the employee catalog when it succeeds,
 * because any admin change can alter what employees may book.
 */
function useAdminMutation<A, R>(fn: (a: A) => Promise<R>, invalidate: (readonly string[])[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        ...invalidate.map((queryKey) => qc.invalidateQueries({ queryKey })),
        qc.invalidateQueries({ queryKey: ['catalog'] }),
        qc.invalidateQueries({ queryKey: ['me'] }),
      ]);
    },
  });
}

const { users, groups, locations, types, resources, grants, bookingRules, approvalRules } =
  adminKeys;

export const useInviteUser = () =>
  useAdminMutation((b: unknown) => apiPost('/admin/users', AdminUser, b), [users, groups]);
export const useUpdateUser = () =>
  useAdminMutation(
    ({ id, body }: { id: string; body: unknown }) =>
      apiPatch(`/admin/users/${id}`, AdminUser, body),
    [users, groups],
  );

export const useCreateGroup = () =>
  useAdminMutation((b: unknown) => apiPost('/admin/groups', AdminGroup, b), [groups]);
export const useUpdateGroup = () =>
  useAdminMutation(
    ({ id, body }: { id: string; body: unknown }) =>
      apiPatch(`/admin/groups/${id}`, AdminGroup, body),
    [groups],
  );
export const useDeleteGroup = () =>
  useAdminMutation((id: string) => apiDelete(`/admin/groups/${id}`), [groups, users, grants]);
export const useSetMembers = () =>
  useAdminMutation(
    ({ id, userIds }: { id: string; userIds: string[] }) =>
      apiPut(`/admin/groups/${id}/members`, AdminGroup, { userIds }),
    [groups, users],
  );

export const useCreateLocation = () =>
  useAdminMutation((b: unknown) => apiPost('/admin/locations', Location, b), [locations]);
export const useUpdateLocation = () =>
  useAdminMutation(
    ({ id, body }: { id: string; body: unknown }) =>
      apiPatch(`/admin/locations/${id}`, Location, body),
    [locations],
  );

export const useCreateType = () =>
  useAdminMutation((b: unknown) => apiPost('/admin/resource-types', ResourceType, b), [types]);
export const useUpdateType = () =>
  useAdminMutation(
    ({ id, body }: { id: string; body: unknown }) =>
      apiPatch(`/admin/resource-types/${id}`, ResourceType, body),
    [types],
  );

export const useCreateResource = () =>
  useAdminMutation(
    (b: unknown) => apiPost('/admin/resources', AdminResource, b),
    [resources, types],
  );
export const useUpdateResource = () =>
  useAdminMutation(
    ({ id, body }: { id: string; body: unknown }) =>
      apiPatch(`/admin/resources/${id}`, AdminResource, body),
    [resources],
  );

export const useCreateGrant = () =>
  useAdminMutation((b: unknown) => apiPost('/admin/access-grants', AccessGrant, b), [grants]);
export const useDeleteGrant = () =>
  useAdminMutation((id: string) => apiDelete(`/admin/access-grants/${id}`), [grants]);

// ---- rules (T3.7)
export const useBookingRules = () =>
  useQuery({
    queryKey: bookingRules,
    queryFn: () => apiGet('/admin/booking-rules', BookingRuleList),
  });
export const useCreateBookingRule = () =>
  useAdminMutation((b: unknown) => apiPost('/admin/booking-rules', BookingRule, b), [bookingRules]);
export const useUpdateBookingRule = () =>
  useAdminMutation(
    ({ id, body }: { id: string; body: unknown }) =>
      apiPatch(`/admin/booking-rules/${id}`, BookingRule, body),
    [bookingRules],
  );
export const useDeleteBookingRule = () =>
  useAdminMutation((id: string) => apiDelete(`/admin/booking-rules/${id}`), [bookingRules]);

export const useApprovalRules = () =>
  useQuery({
    queryKey: approvalRules,
    queryFn: () => apiGet('/admin/approval-rules', ApprovalRuleList),
  });
export const useCreateApprovalRule = () =>
  useAdminMutation(
    (b: unknown) => apiPost('/admin/approval-rules', ApprovalRule, b),
    [approvalRules],
  );
export const useDeleteApprovalRule = () =>
  useAdminMutation((id: string) => apiDelete(`/admin/approval-rules/${id}`), [approvalRules]);

export const useSimulate = () =>
  useMutation({
    mutationFn: (b: unknown) => apiPost('/admin/policy/simulate', SimulationResult, b),
  });

export const useAuditLog = (filters: Record<string, string>) =>
  useInfiniteQuery({
    queryKey: ['admin', 'audit', filters],
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ ...filters, limit: '50' });
      if (pageParam) qs.set('cursor', pageParam);
      return apiGet(`/admin/audit-log?${qs.toString()}`, AuditLogPage);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
