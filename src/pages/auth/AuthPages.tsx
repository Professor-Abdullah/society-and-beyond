import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { postLoginTarget, safeNext } from '@/lib/access';
import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { Logo } from '@/components/Logo';
import { ErrorBox, Field } from '@/components/ui';

const password = z.string().min(8, 'Use at least 8 characters').max(72)
  .regex(/[A-Za-z]/, 'Include at least one letter').regex(/[0-9]/, 'Include at least one number');

function Shell({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-surface px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center"><Logo /></div>
        <div className="card p-6 sm:p-8">
          <h1 className="text-2xl">{title}</h1>
          <div className="mt-5">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-sm">{footer}</div>}
      </div>
    </div>
  );
}

/** Masks an address like "ab****@gmail.com" so confirmation screens never print the full email. */
function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  if (!domain) return email;
  const head = name.slice(0, 2);
  return `${head}${'•'.repeat(Math.max(name.length - 2, 2))}@${domain}`;
}
/** Maps Supabase Auth errors (signup, resend, recovery, password update) to friendly messages. */
function authErrorMessage(error: { message: string; code?: string; status?: number }): string {
  if (error.status === 429 || error.code === 'over_email_send_rate_limit' || /rate limit|too many/i.test(error.message))
    return 'Too many requests. Please wait a few minutes and try again.';
  if (/fetch|network|Failed to fetch/i.test(error.message))
    return 'Could not reach the server. Check your internet connection and try again.';
  if (/already registered/i.test(error.message))
    return 'An account with this email already exists. Try signing in, or reset your password.';
  if (/password/i.test(error.message) && /weak|at least|should contain/i.test(error.message))
    return 'Use a stronger password: at least 8 characters with a letter and a number.';
  return 'We could not complete that request. Please try again in a moment.';
}
/** Maps Supabase Auth errors to clear messages without revealing whether an account exists. */
function loginErrorMessage(error: { message: string; code?: string; status?: number }): string {
  if (error.code === 'email_not_confirmed' || /confirm/i.test(error.message)) return 'Please verify your email first. Open the confirmation link we sent to your inbox, then sign in.';
  if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message)) return 'Incorrect email or password.';
  if (error.status === 429 || /rate limit/i.test(error.message)) return 'Too many sign-in attempts. Please wait a few minutes and try again.';
  if (/fetch|network/i.test(error.message)) return 'Could not reach the server. Check your internet connection and try again.';
  return error.message;
}

export function LoginPage() {
  const { user, roles, loading, error: accessError } = useAuth();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get('next'));

  // Redirect only once the session AND the user's roles are loaded, so /admin is never evaluated with empty roles.
  if (!loading && user && !accessError) return <Navigate to={postLoginTarget(next, roles)} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw });
    setBusy(false);
    if (error) setErr(loginErrorMessage(error));
    // On success AuthContext loads roles and the <Navigate> above performs the redirect.
  };
  const signingIn = Boolean(user) && loading;
  return (
    <Shell title="Sign in" footer={<>New to S&amp;B? <Link className="font-medium text-navy underline" to="/register">Create a student account</Link></>}>
      {params.get('verified') && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Your email was verified. You can sign in now.</p>}
      {next?.startsWith('/admin') && !user && <p className="mb-4 rounded-lg bg-surface px-3 py-2 text-sm text-navy" role="status">Sign in with a staff account to open the dashboard.</p>}
      {next && !next.startsWith('/admin') && !user && <p className="mb-4 rounded-lg bg-surface px-3 py-2 text-sm text-navy" role="status">Please sign in to continue.</p>}
      {accessError && <div className="mb-4"><ErrorBox error={accessError} /></div>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">{(id) => <input id={id} className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password">{(id) => <input id={id} className="input" type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
        <ErrorBox error={err} />
        <button className="btn-primary w-full" disabled={busy || signingIn}>{busy ? 'Signing in…' : signingIn ? 'Loading your account…' : 'Sign in'}</button>
        <p className="text-center text-sm"><Link className="underline" to="/forgot-password">Forgot password?</Link></p>
      </form>
    </Shell>
  );
}

const registerSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter your full name').max(120),
  email: z.string().trim().email('Enter a valid email address'),
  password,
  confirm: z.string(),
  terms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms' }) }),
}).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });

export function RegisterPage() {
  const [form, setForm] = useState({ full_name: '', email: '', password: '', confirm: '', terms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = registerSchema.safeParse(form);
    if (!p.success) return setErrors(Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({}); setBusy(true); setErr(null);
    // Only the display name is sent as metadata; the database always assigns the student role.
    const { error } = await supabase.auth.signUp({
      email: p.data.email, password: p.data.password,
      options: { data: { full_name: p.data.full_name }, emailRedirectTo: `${window.location.origin}/login?verified=1` },
    });
    setBusy(false);
    if (error) return setErr(authErrorMessage(error));
    setDone(true);
  };
  const [cool, setCool] = useState(0);
  useEffect(() => {
    if (cool <= 0) return;
    const t = setTimeout(() => setCool((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cool]);
  const resend = async () => {
    if (cool > 0) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.resend({ type: 'signup', email: form.email, options: { emailRedirectTo: `${window.location.origin}/login?verified=1` } });
    setBusy(false);
    if (error) return setErr(authErrorMessage(error));   // never claim success when Supabase failed
    setCool(60);
  };
  if (done) {
    return (
      <Shell title="Verify your email address" footer={<Link className="underline" to="/login">Back to Login</Link>}>
        <p className="text-sm">Please check your inbox and follow the verification link to activate your S&amp;B account. If you cannot find the email, check your spam folder.</p>
        <p className="mt-3 rounded-lg bg-surface px-3 py-2 text-center text-sm text-navy">Sent to <strong>{maskEmail(form.email)}</strong></p>
        <ErrorBox error={err} />
        <div className="mt-4 space-y-2">
          <button className="btn-primary w-full" onClick={resend} disabled={busy || cool > 0}>
            {busy ? 'Sending…' : cool > 0 ? `Resend available in ${cool}s` : 'Resend Verification Email'}
          </button>
          <p className="text-center text-sm">Entered the wrong email? <Link className="font-medium text-navy underline" to="/register">Register again</Link>.</p>
        </div>
      </Shell>
    );
  }
  return (
    <Shell title="Create a student account" footer={<>Already registered? <Link className="font-medium text-navy underline" to="/login">Sign in</Link></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" required error={errors.full_name}>{(id, d) => <input id={id} aria-describedby={d} className="input" autoComplete="name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />}</Field>
        <Field label="Email" required error={errors.email}>{(id, d) => <input id={id} aria-describedby={d} className="input" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
        <Field label="Password" required error={errors.password} hint="At least 8 characters with a letter and a number">{(id, d) => <input id={id} aria-describedby={d} className="input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
        <Field label="Confirm password" required error={errors.confirm}>{(id, d) => <input id={id} aria-describedby={d} className="input" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />}</Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.checked })} />
          <span>I accept the <Link className="underline" to="/terms">Terms of Use</Link>, <Link className="underline" to="/privacy">Privacy Policy</Link> and <Link className="underline" to="/guidelines">Academic Guidelines</Link>.</span>
        </label>
        {errors.terms && <p className="text-xs text-red-700">{errors.terms}</p>}
        <ErrorBox error={err} />
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
    </Shell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cool, setCool] = useState(0);
  useEffect(() => {
    if (cool <= 0) return;
    const t = setTimeout(() => setCool((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cool]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
    setBusy(false);
    if (error) return setErr(authErrorMessage(error));   // success is only claimed when Supabase succeeded
    setCool(60); setSent(true);
  };
  return (
    <Shell title="Reset your password" footer={<Link className="underline" to="/login">Back to sign in</Link>}>
      {sent ? <p className="text-sm">If an account exists for <strong>{maskEmail(email.trim())}</strong>, a reset link has been sent.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email">{(id) => <input id={id} className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <ErrorBox error={err} />
          <button className="btn-primary w-full" disabled={busy || cool > 0}>{busy ? 'Sending…' : cool > 0 ? `Please wait ${cool}s` : 'Send reset link'}</button>
        </form>
      )}
    </Shell>
  );
}

export function ResetPasswordPage() {
  const nav = useNavigate();
  const [ready, setReady] = useState(false);
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // The PKCE recovery link creates a session; wait for it.
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || session) setReady(true);
    });
    void supabase.auth.getSession().then(({ data: s }) => { if (s.session) setReady(true); });
    return () => data.subscription.unsubscribe();
  }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = password.safeParse(pw);
    if (!p.success) return setErr(p.error.issues[0].message);
    if (pw !== confirm) return setErr('Passwords do not match');
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setErr(authErrorMessage(error));
    nav('/login?verified=1', { replace: true });   // back to sign-in with the new password
  };
  return (
    <Shell title="Choose a new password">
      {!ready ? <p className="text-sm">Open this page from the link in your password-reset email. If the link expired, <Link className="underline" to="/forgot-password">request a new one</Link>.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="New password" hint="At least 8 characters with a letter and a number">{(id) => <input id={id} className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
          <Field label="Confirm new password">{(id) => <input id={id} className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</Field>
          <ErrorBox error={err} />
          <button className="btn-primary w-full" disabled={busy}>Update password</button>
        </form>
      )}
    </Shell>
  );
}