import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { LoginPage } from '@/features/auth/LoginPage';
import { missingEnv } from '@/lib/env';
import { e2eAuth } from '@/lib/e2e';
import { AppShell } from './AppShell';
import { AccessPage } from '@/features/admin/AccessPage';
import { AdminLayout, OrgAdminOnly } from '@/features/admin/AdminLayout';
import { PeoplePage } from '@/features/admin/PeoplePage';
import { ResourcesPage } from '@/features/admin/ResourcesPage';
import { RulesPage } from '@/features/admin/RulesPage';
import { PolicyCheckPage } from '@/features/admin/PolicyCheckPage';
import { AuditLogPage } from '@/features/admin/AuditLogPage';
import { BudgetsAdminPage } from '@/features/admin/BudgetsAdminPage';
import { BudgetsPage } from '@/features/budgets/BudgetsPage';
import { BookPage } from '@/features/book/BookPage';
import { ResourceDetailPage } from '@/features/book/ResourceDetailPage';
import { DraftPage } from '@/features/book/DraftPage';
import { BookingDetailPage } from '@/features/bookings/BookingDetailPage';
import { BookingsPage } from '@/features/bookings/BookingsPage';
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage';
import { HomePage } from '@/features/assistant/HomePage';
import { Placeholder } from './Placeholder';

const queryClient = new QueryClient();

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'book', element: <BookPage /> },
      { path: 'book/draft', element: <DraftPage /> },
      { path: 'book/:id', element: <ResourceDetailPage /> },
      { path: 'bookings', element: <BookingsPage /> },
      { path: 'bookings/:id', element: <BookingDetailPage /> },
      { path: 'approvals', element: <ApprovalsPage /> },
      { path: 'budgets', element: <BudgetsPage /> },
      {
        path: 'admin',
        element: <AdminLayout />,
        children: [
          {
            path: 'people',
            element: (
              <OrgAdminOnly>
                <PeoplePage />
              </OrgAdminOnly>
            ),
          },
          { path: 'resources', element: <ResourcesPage /> },
          { path: 'access', element: <AccessPage /> },
          { path: 'rules', element: <RulesPage /> },
          {
            path: 'policy-check',
            element: (
              <OrgAdminOnly what="run policy checks">
                <PolicyCheckPage />
              </OrgAdminOnly>
            ),
          },
          {
            path: 'budgets',
            element: (
              <OrgAdminOnly what="manage budgets">
                <BudgetsAdminPage />
              </OrgAdminOnly>
            ),
          },
          {
            path: 'audit',
            element: (
              <OrgAdminOnly what="read the audit log">
                <AuditLogPage />
              </OrgAdminOnly>
            ),
          },
        ],
      },
      { path: '*', element: <Placeholder title="Not found" milestone="—" /> },
    ],
  },
]);

export function App() {
  if (missingEnv.length > 0 && !e2eAuth) {
    return (
      <main className="mx-auto mt-24 max-w-lg space-y-3 px-4" role="alert">
        <h1 className="text-xl font-semibold">Setup needed</h1>
        <p>
          Add these to the <code>.env</code> file in the repository root, then restart{' '}
          <code>npm run dev</code>:
        </p>
        <ul className="list-disc pl-6 font-mono text-sm">
          {missingEnv.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">See docs/ENVIRONMENT.md.</p>
      </main>
    );
  }
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  );
}
