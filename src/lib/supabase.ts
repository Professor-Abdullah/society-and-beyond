import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && anonKey);

export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  realtime: { params: { eventsPerSecond: 5 } },
});

/** Calls an Edge Function and turns error responses into thrown Errors with the server message. */
export async function callFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try { message = (await ctx.json()).error ?? message; } catch { /* keep default */ }
    }
    throw new Error(message);
  }
  return data as T;
}

/** Maps Postgres / PostgREST errors to messages that are safe to show users. */
export function friendlyError(err: unknown): string {
  const e = err as { message?: string; code?: string };
  if (!e?.message) return 'Something went wrong. Please try again.';
  if (e.code === '42501' || /row-level security/i.test(e.message)) return e.message.includes('row-level') ? 'You do not have permission to do that.' : e.message;
  if (e.code === '23505') return 'This item already exists.';
  if (e.code === '23503') return 'This item is in use and cannot be removed.';
  if (e.code === '23514') return 'Some values are not valid. Please check the form.';
  return e.message;
}
