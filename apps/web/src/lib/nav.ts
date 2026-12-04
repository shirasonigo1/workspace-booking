import type { Role } from '@wb/shared';

export interface NavItem {
  path: string;
  label: string;
  /** Shown if the user has any of these roles; undefined means everyone. */
  roles?: Role[];
}

/** UX_DESIGN.md §1. The API enforces the same rules; hiding is only for clarity. */
export const NAV_ITEMS: NavItem[] = [
  { path: '/', label: 'Home' },
  { path: '/book', label: 'Book' },
  { path: '/bookings', label: 'My bookings' },
  // D6: org admins handle approvals.
  { path: '/approvals', label: 'Approvals', roles: ['org_admin'] },
  { path: '/budgets', label: 'Budgets' },
  { path: '/admin', label: 'Admin', roles: ['resource_admin', 'org_admin'] },
];

export function navForRoles(roles: readonly Role[]): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.roles || item.roles.some((r) => roles.includes(r)));
}
