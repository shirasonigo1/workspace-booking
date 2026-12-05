import { Link, NavLink, Navigate, Outlet } from 'react-router';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { navForRoles } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { E2E_TOKEN_KEY, e2eAuth } from '@/lib/e2e';
import { cn } from '@/lib/utils';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMe } from '@/features/auth/useMe';
import { DraftProvider, useDraft } from '@/features/book/draft';
import { NotificationsBell } from '@/features/bookings/NotificationsBell';
import { AssistantProvider } from '@/features/assistant/AssistantProvider';
import { AssistantButton, AssistantDrawer } from '@/features/assistant/AssistantDrawer';

const signOut = () => {
  if (e2eAuth) {
    localStorage.removeItem(E2E_TOKEN_KEY);
    window.location.assign('/login');
    return;
  }
  void supabase?.auth.signOut();
};

function DraftLink() {
  const n = useDraft().draft.items.length;
  if (n === 0) return null;
  return (
    <Link to="/book/draft" className="rounded-md border px-2 py-1 hover:bg-accent">
      Booking draft ({n})
    </Link>
  );
}

export function AppShell() {
  const { session, loading } = useAuth();
  const me = useMe();

  if (loading) return <p className="p-8 text-muted-foreground">Loading…</p>;
  if (!session) return <Navigate to="/login" replace />;

  if (me.isError) {
    const err = me.error;
    const notSetUp = err instanceof ApiError && err.code === 'FORBIDDEN';
    return (
      <main className="mx-auto mt-24 max-w-md space-y-4 px-4" role="alert">
        <h1 className="text-xl font-semibold">
          {notSetUp ? 'Your account is not set up yet' : 'Something went wrong'}
        </h1>
        <p className="text-muted-foreground">{err.message}</p>
        <Button variant="outline" onClick={signOut}>
          Sign out
        </Button>
      </main>
    );
  }
  if (!me.data) return <p className="p-8 text-muted-foreground">Loading your account…</p>;

  const { user, organization, roles } = me.data;
  return (
    <DraftProvider userId={user.id}>
      <AssistantProvider userId={user.id}>
        <div className="min-h-screen">
          {e2eAuth && (
            <p className="bg-amber-200 px-6 py-1 text-center text-xs">
              Test sign-in (local smoke test only)
            </p>
          )}
          <header className="flex items-center justify-between border-b px-6 py-3">
            <div className="flex items-center gap-6">
              <span className="font-semibold">{organization.name}</span>
              <nav aria-label="Main" className="flex gap-1">
                {navForRoles(roles).map((item) => (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === '/'}
                    className={({ isActive }) =>
                      cn(
                        'rounded-md px-3 py-1.5 text-sm hover:bg-accent',
                        isActive && 'bg-accent font-medium',
                      )
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
              </nav>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <AssistantButton />
              <DraftLink />
              <NotificationsBell />
              <span>{user.displayName}</span>
              <Button variant="ghost" size="sm" onClick={signOut}>
                Sign out
              </Button>
            </div>
          </header>
          <main className="p-6">
            <Outlet />
          </main>
          <AssistantDrawer />
        </div>
      </AssistantProvider>
    </DraftProvider>
  );
}
