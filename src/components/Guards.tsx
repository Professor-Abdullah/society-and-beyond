import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { decideStaffAccess } from '@/lib/access';
import { Spinner } from './ui';

function AccessPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-surface px-4">
      <div className="card max-w-lg p-8 text-center" role="alert">
        <ShieldAlert className="mx-auto h-10 w-10 text-navy" aria-hidden />
        <h1 className="mt-3 text-2xl">{title}</h1>
        <div className="mt-3 space-y-3 text-sm">{children}</div>
      </div>
    </div>
  );
}

function LoadError({ message }: { message: string }) {
  const { refreshProfile, signOut } = useAuth();
  return (
    <AccessPanel title="Could not verify your access">
      <p>{message}</p>
      <div className="flex justify-center gap-2">
        <button className="btn-primary" onClick={() => void refreshProfile()}>Try again</button>
        <button className="btn-secondary" onClick={() => void signOut()}>Sign out</button>
      </div>
    </AccessPanel>
  );
}

/** UI-level gate only. Every protected query is also enforced by RLS / Edge Functions. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, error } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner label="Checking your session" />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (error) return <LoadError message={error} />;
  return <>{children}</>;
}

export function RequireStaff({ children }: { children: ReactNode }) {
  const { user, loading, error, roles, profile } = useAuth();
  const loc = useLocation();
  const userId = user?.id ?? null;
  // AuthContext has already resolved `loading` (session known + roles loaded for this user).
  const decision = loading ? { kind: 'loading' as const } : decideStaffAccess(
    { initialized: true, userId, loadedFor: userId, error, roles }, loc.pathname + loc.search);
  switch (decision.kind) {
    case 'loading': return <Spinner label="Checking your access" />;
    case 'login': return <Navigate to={decision.to} replace />;
    case 'error': return <LoadError message={decision.message} />;
    case 'forbidden':
      return (
        <AccessPanel title="Dashboard access is for S&B staff">
          <p>You are signed in as <strong>{profile?.email ?? user?.email}</strong>, which has the Student role. The dashboard is only available to Super Admins, Administrators, Content Managers and Moderators.</p>
          <p>If you should have staff access, ask a Super Admin to grant your role in Admin Management.</p>
          <div className="flex justify-center gap-2"><Link className="btn-primary" to="/account">Go to my account</Link><Link className="btn-secondary" to="/">Home</Link></div>
        </AccessPanel>
      );
    default: return <>{children}</>;
  }
}

export function RequirePermission({ perm, children }: { perm: string | string[]; children: ReactNode }) {
  const { can, loading } = useAuth();
  if (loading) return <Spinner />;
  const ok = Array.isArray(perm) ? perm.some(can) : can(perm);
  if (!ok) {
    return (
      <div className="card p-8 text-center">
        <h2 className="text-xl">Access restricted</h2>
        <p className="mt-2 text-sm">Your role does not include permission for this section.</p>
      </div>
    );
  }
  return <>{children}</>;
}
