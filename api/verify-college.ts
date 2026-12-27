/**
 * POST /api/verify-college  (Vercel Serverless Function)
 * Body: { name, city, placeId? }
 * Requires `Authorization: Bearer <supabase access token>`.
 * Server-only env: GOOGLE_MAPS_API_KEY. Optional: SUPABASE_SERVICE_ROLE_KEY (enables automatic college creation).
 * Google is only called after existing colleges were searched, and only after a persistent
 * per-user (5/day) and platform-wide (100/day) quota was reserved through the database.
 */
import { allowedOrigin, decide, filterCandidates, normalize, slugify, validateInput, type GooglePlace } from './_college.js';

declare const process: { env: Record<string, string | undefined> };
interface Req { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown }
interface Res { status(c: number): Res; json(b: unknown): void; setHeader(k: string, v: string): void }

const SB_URL = () => (process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
const ANON = () => process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? '';
const UNAVAILABLE = { status: 'unavailable', message: 'College verification is temporarily unavailable. Please try again later.' };
const NOT_FOUND = { status: 'not_found', message: "We couldn't find this college. Please check the spelling, enter the full official college name and include your city." };

async function rest(path: string, token: string, init: RequestInit = {}, key = ANON()) {
  return fetch(`${SB_URL()}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  });
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!allowedOrigin(origin, process.env.ALLOWED_ORIGINS)) return res.status(403).json({ status: 'error', message: 'Origin not allowed.' });
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Method not allowed.' });
  if (!SB_URL() || !ANON()) return res.status(503).json(UNAVAILABLE);

  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return res.status(401).json({ status: 'error', message: 'Please sign in again.' });
  const who = await fetch(`${SB_URL()}/auth/v1/user`, { headers: { apikey: ANON(), Authorization: `Bearer ${token}` } }).catch(() => null);
  if (!who) return res.status(503).json(UNAVAILABLE);
  if (!who.ok) return res.status(401).json({ status: 'error', message: 'Please sign in again.' });

  const body = (typeof req.body === 'string' ? safeParse(req.body) : req.body) as { name?: unknown; city?: unknown; placeId?: unknown; mode?: unknown } | null;
  const input = validateInput(body?.name, body?.city);
  if (!input) return res.status(400).json({ status: 'invalid', message: 'Enter the full official college name and your city.' });
  const chosen = typeof body?.placeId === 'string' && /^[\w-]{10,200}$/.test(body.placeId) ? body.placeId : undefined;

  try {
    // 1. Existing colleges first (RLS applies: the student's own token is used).
    const longest = normalize(input.name).split(' ').sort((a, b) => b.length - a.length)[0] ?? '';
    const ex = await rest(`colleges?select=id,name,city,university_id&is_active=eq.true&name=ilike.*${encodeURIComponent(longest.replace(/[%*,()]/g, ''))}*&limit=50`, token);
    if (ex.ok) {
      const rows = (await ex.json()) as { id: string; name: string; city: string | null; university_id: string | null }[];
      const hit = rows.find((r) => normalize(r.name) === normalize(input.name) && (!r.city || normalize(r.city) === normalize(input.city)));
      if (hit) return res.status(200).json({ status: 'exists', college: hit });
    }

    // Unverified fallback: needs no Google key or migration. Creates an admin-reviewed request only.
    if (body?.mode === 'review') {
      const r = await rest('resource_requests', token, {
        method: 'POST',
        body: JSON.stringify({
          title: `[UNVERIFIED] College addition: ${input.name} (${input.city})`.slice(0, 200),
          description: `UNVERIFIED student submission, not checked against any external source. Name: ${input.name}. City: ${input.city}. Affiliation is unconfirmed. An administrator should verify it and, if valid, add it under Universities & Colleges.`,
          request_type: 'other',
        }),
      });
      if (!r.ok) return res.status(503).json({ status: 'error', message: 'Could not submit your request. Please try again later.' });
      return res.status(200).json({ status: 'pending', message: 'Pending Approval: your unverified college was sent to an administrator for review.' });
    }
    // 2. Verification needs the Google key and the persistent quota function.
    const gkey = process.env.GOOGLE_MAPS_API_KEY;
    if (!gkey) return res.status(503).json(UNAVAILABLE);
    const q = await rest('rpc/reserve_college_verification', token, { method: 'POST', body: '{}' });
    if (!q.ok) return res.status(503).json(UNAVAILABLE); // migration not applied or DB unavailable: stay disabled
    const quota = (await q.json()) as string;
    if (quota === 'user_limit') return res.status(429).json({ status: 'limit', message: 'You have reached the daily college verification limit. Please try again tomorrow.' });
    if (quota === 'global_limit') return res.status(503).json(UNAVAILABLE);
    if (quota !== 'ok') return res.status(503).json(UNAVAILABLE);

    // 3. Google Places API (New) Text Search with a minimal field mask.
    const g = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': gkey, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.types' },
      body: JSON.stringify({ textQuery: `${input.name}, ${input.city}, Pakistan`, regionCode: 'PK', languageCode: 'en', pageSize: 5 }),
    }).catch(() => null);
    if (!g || !g.ok) return res.status(503).json(UNAVAILABLE);
    const places = ((await g.json()) as { places?: GooglePlace[] }).places ?? [];
    const decision = decide(filterCandidates(places, input.name, input.city), chosen);
    if (decision.kind === 'not_found') return res.status(200).json(NOT_FOUND);
    if (decision.kind === 'ambiguous') return res.status(200).json({ status: 'ambiguous', message: 'Several matching campuses were found. Please confirm yours.', candidates: decision.candidates });

    // 4. Save: automatic when a server-side service key is configured, otherwise an admin-reviewed request.
    const svc = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (svc) {
      const dup = await rest(`colleges?select=id,name,city,university_id&google_place_id=eq.${encodeURIComponent(decision.placeId)}&limit=1`, svc, {}, svc);
      if (dup.ok) { const d = (await dup.json()) as unknown[]; if (d.length) return res.status(200).json({ status: 'exists', college: d[0] }); }
      const ins = await rest('colleges', svc, {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ name: input.name, slug: slugify(`${input.name} ${input.city}`), city: input.city, is_affiliated: false, is_active: true, google_place_id: decision.placeId }),
      }, svc);
      if (ins.ok) return res.status(200).json({ status: 'created', college: ((await ins.json()) as unknown[])[0] });
      if (ins.status !== 409) return res.status(503).json(UNAVAILABLE);
    }
    const reqIns = await rest('resource_requests', token, {
      method: 'POST',
      body: JSON.stringify({
        title: `College addition: ${input.name} (${input.city})`.slice(0, 200),
        description: `Student-submitted college, matched on Google Maps (place ID ${decision.placeId}). Name: ${input.name}. City: ${input.city}. Affiliation with Punjab University is not confirmed. Please review and add it under Universities & Colleges.`,
        request_type: 'other',
      }),
    });
    if (!reqIns.ok) return res.status(503).json(UNAVAILABLE);
    return res.status(200).json({ status: 'pending', message: 'Pending Approval: an administrator will review and add your college.' });
  } catch {
    return res.status(503).json(UNAVAILABLE);
  }
}

function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }
