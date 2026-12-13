// Shared HTTP helpers for Edge Functions: CORS, JSON responses and caller verification.
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allow = allowed.length === 0 || allowed.includes(origin) ? origin || '*' : allowed[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface Caller { user: User | null; permissions: Set<string>; client: SupabaseClient; }

/** Resolves the caller from their JWT and loads permissions from the database (never from the request body). */
export async function getCaller(req: Request, { required = true } = {}): Promise<Caller> {
  const auth = req.headers.get('Authorization') ?? '';
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: auth ? { Authorization: auth } : {} },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token || token === Deno.env.get('SUPABASE_ANON_KEY')) {
    if (required) throw new HttpError(401, 'Sign in required');
    return { user: null, permissions: new Set(), client };
  }
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    if (required) throw new HttpError(401, 'Session expired. Please sign in again.');
    return { user: null, permissions: new Set(), client };
  }
  const { data: perms, error: pErr } = await client.rpc('my_permissions');
  if (pErr) throw new HttpError(500, 'Could not verify permissions');
  return { user: data.user, permissions: new Set((perms ?? []) as string[]), client };
}

export function requirePermission(c: Caller, ...codes: string[]) {
  if (!codes.some((code) => c.permissions.has(code))) throw new HttpError(403, 'You do not have permission for this action');
}

export function handleError(req: Request, err: unknown): Response {
  const status = (err as { status?: number })?.status;
  if (typeof status === 'number' && status >= 400 && status < 600) {
    return json(req, { error: (err as Error).message }, status);
  }
  console.error(err);
  return json(req, { error: 'Unexpected server error' }, 500);
}

export async function audit(admin: SupabaseClient, actorId: string | null, action: string, entityType: string,
  entityId: string | null, details: Record<string, unknown> = {}) {
  await admin.from('audit_logs').insert({ actor_id: actorId, action, entity_type: entityType, entity_id: entityId, details });
}
