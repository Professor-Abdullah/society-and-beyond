// POST /functions/v1/admin-users
// { action: 'delete_user', user_id, request_id? } — processes an account deletion (users.manage).
// Deleting the auth user cascades to the profile; authored content keeps author_id = null.
import { adminClient, audit, getCaller, handleError, HttpError, json, corsHeaders, requirePermission } from '../_shared/http.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);
  try {
    const caller = await getCaller(req);
    const body = await req.json().catch(() => ({}));
    const admin = adminClient();

    if (body.action !== 'delete_user') throw new HttpError(400, 'Unknown action');
    requirePermission(caller, 'users.manage');
    const userId = String(body.user_id ?? '');
    if (!UUID.test(userId)) throw new HttpError(400, 'user_id must be a UUID');
    if (userId === caller.user!.id) throw new HttpError(400, 'You cannot delete your own account here');

    const { data: roles } = await admin.from('user_roles').select('roles(code)').eq('user_id', userId);
    const codes = ((roles ?? []) as unknown as { roles: { code: string } | null }[]).map((r) => r.roles?.code);
    if (codes.includes('super_admin')) throw new HttpError(403, 'Super Admin accounts cannot be deleted from the dashboard');
    if (codes.some((c) => c && c !== 'student') && !caller.permissions.has('roles.manage')) {
      throw new HttpError(403, 'Only a Super Admin can delete staff accounts');
    }

    const { data: profile } = await admin.from('profiles').select('email, avatar_url').eq('id', userId).maybeSingle();
    if (!profile) throw new HttpError(404, 'User not found');

    // remove avatar files
    const { data: avatars } = await admin.storage.from('profile-avatars').list(userId);
    if (avatars?.length) await admin.storage.from('profile-avatars').remove(avatars.map((a) => `${userId}/${a.name}`));

    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw new Error(error.message);
    // the request row cascades with the profile; nothing else to update for this user's own requests
    if (body.request_id && UUID.test(String(body.request_id))) {
      await admin.from('account_deletion_requests').update({
        status: 'completed', handled_by: caller.user!.id, handled_at: new Date().toISOString(),
      }).eq('id', body.request_id).eq('user_id', userId);
    }
    await audit(admin, caller.user!.id, 'user.deleted', 'profile', userId, { email_domain: profile.email?.split('@')[1] ?? null });
    return json(req, { ok: true });
  } catch (err) {
    return handleError(req, err);
  }
});
