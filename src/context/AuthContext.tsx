import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';
import { describeLoadError, isAuthLoading, isStaffRole } from '@/lib/access';

interface AuthState {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  roles: string[];
  permissions: Set<string>;
  /** true until the session is known AND the current user's roles/permissions are loaded */
  loading: boolean;
  /** set when roles/permissions could not be loaded (never silently treated as "student") */
  error: string | null;
  isStaff: boolean;
  can: (perm: string) => boolean;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

interface UserData { userId: string; profile: Profile | null; roles: string[]; permissions: Set<string> }

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [data, setData] = useState<UserData | null>(null);
  const [error, setError] = useState<{ userId: string; message: string } | null>(null);
  const requestId = useRef(0);

  const loadUserData = useCallback(async (s: Session | null) => {
    const id = ++requestId.current;            // ignore results of superseded loads
    if (!s) { setData(null); setError(null); return; }
    const userId = s.user.id;
    // One server-side resolution for every role: get_my_access() returns only the caller's own
    // profile, roles and permissions, and repairs a missing profile / default student role.
    // The UI only mirrors these; RLS and Edge Functions re-check every action.
    let res = await supabase.rpc('get_my_access');
    if (res.error && /fetch|network/i.test(res.error.message)) {
      await new Promise((r) => setTimeout(r, 800));        // one retry for transient network errors
      res = await supabase.rpc('get_my_access');
    }
    if (id !== requestId.current) return;
    if (res.error) {
      // keep previously loaded data for the same user (e.g. during a token refresh) instead of downgrading
      setData((prev) => (prev && prev.userId === userId ? prev : null));
      setError({ userId, message: describeLoadError(res.error) ?? 'Could not load your account' });
      return;
    }
    const a = res.data as { user_id: string; profile: Profile; roles: string[]; permissions: string[] };
    if (a.user_id !== userId) return;
    setError(null);
    setData({ userId, profile: a.profile, roles: a.roles ?? [], permissions: new Set(a.permissions ?? []) });
  }, []);

  useEffect(() => {
    let active = true;
    // onAuthStateChange emits INITIAL_SESSION (restored from storage on refresh), SIGNED_IN, SIGNED_OUT,
    // TOKEN_REFRESHED, USER_UPDATED. Supabase calls inside the callback are deferred to avoid a known deadlock.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      if (!active) return;
      setSession(s);
      // TOKEN_REFRESHED also re-resolves access, so role changes made by a Super Admin apply within one
      // token lifetime without re-login. Data for the same user is kept meanwhile (no loading flicker).
      setTimeout(() => {
        if (!active) return;
        void loadUserData(s).finally(() => { if (active) setInitialized(true); });
      }, 0);
    });
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, [loadUserData]);

  const userId = session?.user.id ?? null;
  const currentData = data && data.userId === userId ? data : null;
  // A failed background refresh never blocks a user whose access is already known.
  const currentError = !currentData && error && error.userId === userId ? error.message : null;
  const roles = currentData?.roles ?? [];
  const loading = isAuthLoading({ initialized, userId, loadedFor: currentData?.userId ?? null, error: currentError, roles });

  const value = useMemo<AuthState>(() => ({
    session,
    user: session?.user ?? null,
    profile: currentData?.profile ?? null,
    roles,
    permissions: currentData?.permissions ?? new Set(),
    loading,
    error: currentError,
    isStaff: isStaffRole(roles),
    can: (perm) => currentData?.permissions.has(perm) ?? false,
    refreshProfile: () => loadUserData(session),
    signOut: async () => { await supabase.auth.signOut(); },
  }), [session, currentData, roles, loading, currentError, loadUserData]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
