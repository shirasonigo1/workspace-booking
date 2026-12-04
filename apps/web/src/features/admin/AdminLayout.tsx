import { NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { hasRole, useMeData } from '@/features/auth/useMe';

export function AdminLayout() {
  const { roles } = useMeData();
  const isOrgAdmin = hasRole(roles, 'org_admin');
  const path = useLocation().pathname;

  if (!hasRole(roles, 'org_admin', 'resource_admin')) return <Navigate to="/" replace />;
  if (path === '/admin' || path === '/admin/')
    return <Navigate to={isOrgAdmin ? 'people' : 'resources'} replace />;

  const tabs = [
    ...(isOrgAdmin ? [{ to: 'people', label: 'People' }] : []),
    { to: 'resources', label: 'Resources' },
    { to: 'access', label: 'Access' },
    { to: 'rules', label: 'Rules' },
    ...(isOrgAdmin
      ? [
          { to: 'budgets', label: 'Budgets' },
          { to: 'policy-check', label: 'Policy check' },
          { to: 'audit', label: 'Audit log' },
        ]
      : []),
  ];
  return (
    <div className="mx-auto max-w-6xl">
      <nav aria-label="Admin" className="mb-6 flex gap-1 border-b">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            className={({ isActive }) =>
              cn(
                '-mb-px border-b-2 border-transparent px-3 py-2 text-sm',
                isActive && 'border-primary font-medium',
              )
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

/** Wraps an org-admin-only page so resource admins who type the URL see a clear message. */
export function OrgAdminOnly({
  children,
  what = 'manage people',
}: {
  children: React.ReactNode;
  what?: string;
}) {
  const { roles } = useMeData();
  if (!hasRole(roles, 'org_admin'))
    return <p className="text-muted-foreground">Only organisation admins can {what}.</p>;
  return children;
}
