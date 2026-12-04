import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';
import { e2eAuth, e2eToken } from '@/lib/e2e';

/** Who is signed in, as far as the browser knows. The API decides what they may do. */
export interface AuthSession {
  userId: string;
}
interface AuthState {
  session: AuthSession | null;
  loading: boolean;
}

const AuthContext = createContext<AuthState>({ session: null, loading: true });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() =>
    e2eAuth
      ? { session: e2eToken() ? { userId: 'e2e' } : null, loading: false }
      : { session: null, loading: true },
  );

  useEffect(() => {
    if (e2eAuth || !supabase) return;
    void supabase.auth.getSession().then(({ data }) =>
      setState({
        session: data.session ? { userId: data.session.user.id } : null,
        loading: false,
      }),
    );
    const { data } = supabase.auth.onAuthStateChange((_event, session) =>
      setState({ session: session ? { userId: session.user.id } : null, loading: false }),
    );
    return () => data.subscription.unsubscribe();
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
