// Pure access-decision helpers (no React), shared by AuthContext / route guards and unit-tested.
// These only decide what the UI shows; the database (RLS) and Edge Functions enforce access.

export interface AuthSnapshot {
  initialized: boolean;          // initial getSession() finished
  userId: string | null;         // current session's user
  loadedFor: string | null;      // user id whose profile/roles were loaded
  error: string | null;          // role/profile load error for the current user
  roles: string[];
}

/** Still loading while the session is unknown, or while roles for the current user are not loaded yet. */
export function isAuthLoading(s: AuthSnapshot): boolean {
  if (!s.initialized) return true;
  if (s.userId === null) return false;
  return s.loadedFor !== s.userId && s.error === null;
}

export const isStaffRole = (roles: string[]) => roles.some((r) => r !== 'student');

export type AdminDecision =
  | { kind: 'loading' }
  | { kind: 'login'; to: string }
  | { kind: 'error'; message: string }
  | { kind: 'forbidden' }
  | { kind: 'allow' };

export function decideStaffAccess(s: AuthSnapshot, path: string): AdminDecision {
  if (isAuthLoading(s)) return { kind: 'loading' };
  if (!s.userId) return { kind: 'login', to: `/login?next=${encodeURIComponent(path)}` };
  if (s.error) return { kind: 'error', message: s.error };
  if (!isStaffRole(s.roles)) return { kind: 'forbidden' };
  return { kind: 'allow' };
}

/** Only same-origin relative paths are accepted as post-login redirects (prevents open redirects). */
export function safeNext(n: string | null): string | null {
  if (!n || !n.startsWith('/') || n.startsWith('//') || n.startsWith('/\\')) return null;
  return n;
}

/** Where to go after a successful login once roles are known. */
export function postLoginTarget(next: string | null, roles: string[]): string {
  const n = safeNext(next);
  if (n) return n;
  return isStaffRole(roles) ? '/admin' : '/account';
}

/** Turns PostgREST/network errors during role loading into an actionable message. */
export function describeLoadError(err: { message?: string; code?: string; status?: number } | null | undefined): string | null {
  if (!err) return null;
  if (err.code === 'PGRST205' || err.code === '42P01' || /could not find the table|does not exist|schema cache/i.test(err.message ?? '')) {
    return 'The database schema is not installed on this Supabase project yet. Apply the migrations (see docs/FIRST_SUPER_ADMIN.md, step 1).';
  }
  if (/fetch|network|failed to fetch/i.test(err.message ?? '')) {
    return 'Could not reach Supabase to load your account. Check your connection and VITE_SUPABASE_URL.';
  }
  return `Could not load your account permissions: ${err.message ?? 'unknown error'}`;
}
