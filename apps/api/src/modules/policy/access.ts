/**
 * Pure access rules (D19, CLAUDE.md rule 5): no I/O. A user may book a resource when any of
 * their groups holds a grant on the resource itself, its type, or its location.
 */
export interface GrantRow {
  groupId: string;
  resourceTypeId: string | null;
  locationId: string | null;
  resourceId: string | null;
}

export interface BookableScope {
  resourceTypeIds: string[];
  locationIds: string[];
  resourceIds: string[];
}

export function bookableScope(
  grants: readonly GrantRow[],
  groupIds: readonly string[],
): BookableScope {
  const groups = new Set(groupIds);
  const types = new Set<string>();
  const locations = new Set<string>();
  const resources = new Set<string>();
  for (const g of grants) {
    if (!groups.has(g.groupId)) continue;
    if (g.resourceTypeId) types.add(g.resourceTypeId);
    if (g.locationId) locations.add(g.locationId);
    if (g.resourceId) resources.add(g.resourceId);
  }
  return {
    resourceTypeIds: [...types].sort(),
    locationIds: [...locations].sort(),
    resourceIds: [...resources].sort(),
  };
}

export interface ResourceForAccess {
  id: string;
  resourceTypeId: string;
  locationId: string | null;
  status: 'active' | 'inactive';
}

export function canBook(scope: BookableScope, r: ResourceForAccess): boolean {
  if (r.status !== 'active') return false;
  return (
    scope.resourceIds.includes(r.id) ||
    scope.resourceTypeIds.includes(r.resourceTypeId) ||
    (r.locationId !== null && scope.locationIds.includes(r.locationId))
  );
}

export const isEmptyScope = (s: BookableScope) =>
  s.resourceTypeIds.length === 0 && s.locationIds.length === 0 && s.resourceIds.length === 0;
