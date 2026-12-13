// POST /functions/v1/secure-download  { resource_id, mode: 'preview' | 'download' }
// Issues a short-lived signed URL for the published file of a published resource and records downloads.
// Public visitors are allowed unless platform_settings.downloads.require_login is true.
import { adminClient, getCaller, handleError, HttpError, json, corsHeaders } from '../_shared/http.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Best-effort per-isolate limiter for anonymous visitors (signed-in users are limited in the database).
const anonHits = new Map<string, number[]>();
function anonLimited(ip: string, max = 30, windowMs = 60_000) {
  const now = Date.now();
  const hits = (anonHits.get(ip) ?? []).filter((t) => now - t < windowMs);
  hits.push(now);
  anonHits.set(ip, hits);
  if (anonHits.size > 5000) anonHits.clear();
  return hits.length > max;
}

const safeName = (s: string) => s.replace(/[^\p{L}\p{N}\- _.()]+/gu, '').trim().slice(0, 120) || 'resource';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const resourceId = String(body.resource_id ?? '');
    const mode = body.mode === 'preview' ? 'preview' : 'download';
    if (!UUID.test(resourceId)) throw new HttpError(400, 'resource_id must be a UUID');

    const caller = await getCaller(req, { required: false });
    const admin = adminClient();

    const { data: settings } = await admin.from('platform_settings').select('value').eq('key', 'downloads').maybeSingle();
    const requireLogin = Boolean(settings?.value?.require_login);
    const ttl = Math.min(Math.max(Number(settings?.value?.signed_url_seconds ?? 60), 15), 300);
    if (requireLogin && !caller.user) throw new HttpError(401, 'Please sign in to download resources');

    if (caller.user) {
      const { data: profile } = await admin.from('profiles').select('status').eq('id', caller.user.id).maybeSingle();
      if (profile?.status !== 'active') throw new HttpError(403, 'Your account is not active');
      const since = new Date(Date.now() - 60_000).toISOString();
      const { count } = await admin.from('resource_downloads').select('id', { count: 'exact', head: true })
        .eq('user_id', caller.user.id).gte('downloaded_at', since);
      if ((count ?? 0) >= 30) throw new HttpError(429, 'Too many downloads. Please wait a minute.');
    } else {
      const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
      if (anonLimited(ip)) throw new HttpError(429, 'Too many requests. Please wait a minute.');
    }

    const { data: r } = await admin.from('resources')
      .select('id, title, status, deleted_at, published_file_id, download_count, resource_files!resources_published_file_fk(id, bucket, path, mime_type)')
      .eq('id', resourceId).maybeSingle();
    // Unpublished / pending / archived resources are indistinguishable from missing ones.
    if (!r || r.status !== 'published' || r.deleted_at || !r.published_file_id) throw new HttpError(404, 'Resource not found');
    const file = (r as unknown as { resource_files: { id: string; bucket: string; path: string; mime_type: string } | null }).resource_files;
    if (!file || file.bucket !== 'resource-published') throw new HttpError(404, 'Resource file not available');

    const ext = file.path.split('.').pop();
    const { data: signed, error } = await admin.storage.from(file.bucket).createSignedUrl(
      file.path, ttl, mode === 'download' ? { download: `${safeName(r.title)}.${ext}` } : undefined);
    if (error || !signed) throw new Error(error?.message ?? 'Could not sign URL');

    if (mode === 'download') {
      await admin.from('resource_downloads').insert({ resource_id: r.id, file_id: file.id, user_id: caller.user?.id ?? null });
      await admin.rpc('increment_download_count', { p_resource: r.id });
    }
    return json(req, { url: signed.signedUrl, expires_in: ttl, mime_type: file.mime_type });
  } catch (err) {
    return handleError(req, err);
  }
});
