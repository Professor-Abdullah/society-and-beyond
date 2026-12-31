// Live verification against the real Supabase project in .env, using two test accounts you created.
// Nothing here uses the service-role key: it signs in exactly like the website does (anon key + password).
//
// Usage (PowerShell):
//   $env:SB_STUDENT_EMAIL="student@…"; $env:SB_STUDENT_PASSWORD="…"
//   $env:SB_ADMIN_EMAIL="owner@…";     $env:SB_ADMIN_PASSWORD="…"
//   npm run verify:live
//
// It posts one Admin Lounge message and one discussion message (both deleted again at the end).
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/)
  .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const URL = env.VITE_SUPABASE_URL, KEY = env.VITE_SUPABASE_ANON_KEY;
const need = ['SB_STUDENT_EMAIL', 'SB_STUDENT_PASSWORD', 'SB_ADMIN_EMAIL', 'SB_ADMIN_PASSWORD'].filter((k) => !process.env[k]);
if (!URL || !KEY) { console.error('VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing in .env'); process.exit(2); }
const anonOnly = need.length > 0;
if (anonOnly) console.log(`No test accounts configured (${need.join(', ')}): running anonymous checks only.\n`);

const results = [];
const record = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), _m: m }; };
const client = (storage = memoryStorage()) => createClient(URL, KEY, { auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false } });

// exactly what AuthContext.loadUserData does after login / refresh / token refresh
async function loadRoles(sb, userId) {
  const { data, error } = await sb.rpc('get_my_access');
  if (error) throw new Error(`get_my_access failed: ${error.code} ${error.message}`);
  if (data.user_id !== userId) throw new Error('get_my_access returned another user');
  return { roles: data.roles, perms: data.permissions, profile: data.profile };
}
const EXPECTED = {
  moderator: ['admin_lounge.access', 'discussion.moderate', 'reports.manage', 'users.view'],
  content_manager: ['admin_lounge.access', 'resources.create', 'resources.view_all', 'watermark.manage'],
  administrator: ['academic.manage', 'admin_lounge.access', 'admin_lounge.moderate', 'analytics.view', 'announcements.manage',
    'discussion.manage', 'discussion.moderate', 'feedback.manage', 'reports.manage', 'requests.manage', 'resources.approve',
    'resources.create', 'resources.manage', 'resources.view_all', 'users.manage', 'users.view', 'watermark.manage'],
};
async function checkRoleAccount(label, envPrefix, role) {
  const email = process.env[`${envPrefix}_EMAIL`], password = process.env[`${envPrefix}_PASSWORD`];
  if (!email || !password) { console.log(`SKIP  ${label} (set ${envPrefix}_EMAIL / ${envPrefix}_PASSWORD to test)`); return; }
  const sb = client();
  const s = await sb.auth.signInWithPassword({ email, password });
  if (s.error) { record(`${label} sign-in`, false, s.error.message); return; }
  const a = await loadRoles(sb, s.data.user.id);
  const got = [...a.perms].sort();
  record(`${label}: role ${role} with exactly its permissions`, a.roles.includes(role) && JSON.stringify(got) === JSON.stringify(EXPECTED[role]), `roles=${a.roles.join(',')} perms=${got.length}`);
  await sb.auth.signOut();
}
const waitFor = (fn, ms) => new Promise((resolve) => {
  const t0 = Date.now();
  const tick = () => (fn() ? resolve(true) : Date.now() - t0 > ms ? resolve(false) : setTimeout(tick, 200));
  tick();
});

async function main() {
  // ---------------------------------------------------------------- 0. schema present
  const anon = client();
  const probe = await anon.from('platform_settings').select('key').limit(1);
  if (probe.error) {
    const hint = probe.error.code === '42501'
      ? 'schema present but API grants missing — apply supabase/migrations/20250101000015_explicit_grants_and_access.sql'
      : 'schema not installed — apply supabase/setup/install.sql';
    record('0. schema installed and readable', false, `${probe.error.code} ${probe.error.message} — ${hint}`);
    return;
  }
  record('0. schema installed and readable by visitors (explicit grants)', true);
  for (const t of ['education_levels', 'resource_categories', 'announcements', 'colleges']) {
    const r = await anon.from(t).select('id').limit(1);
    record(`0. anon can read ${t}`, !r.error, r.error ? ` ${r.error.message}` : '');
  }
  const roleRead = await anon.from('user_roles').select('user_id').limit(1);
  record('0. anon cannot read user_roles', Boolean(roleRead.error) || roleRead.data.length === 0, roleRead.error?.code ?? 'empty');
  const ga = await anon.rpc('get_my_access');
  record('0. anon cannot call get_my_access', Boolean(ga.error), ga.error?.code ?? 'returned data');

  // ---------------------------------------------------------------- 1/2. unauthenticated
  const { data: s0 } = await anon.auth.getSession();
  const anonLounge = await anon.from('admin_messages').select('id').limit(1);
  record('1. unauthenticated: no session; Admin Lounge data not readable', !s0.session && (anonLounge.error ? anonLounge.error.code === '42501' : anonLounge.data.length === 0),
    anonLounge.error ? `denied as expected (${anonLounge.error.code})` : `${anonLounge.data.length} rows`);
  const bad = await anon.auth.signInWithPassword({ email: process.env.SB_STUDENT_EMAIL ?? 'nobody.verify@example.invalid', password: 'definitely-wrong-password-1' });
  record('2. invalid credentials rejected', Boolean(bad.error), bad.error ? `${bad.error.code ?? ''} ${bad.error.message}` : 'signed in?!');

  if (anonOnly) return;

  // ---------------------------------------------------------------- 3. student
  const studentStorage = memoryStorage();
  const st = client(studentStorage);
  const sIn = await st.auth.signInWithPassword({ email: process.env.SB_STUDENT_EMAIL, password: process.env.SB_STUDENT_PASSWORD });
  if (sIn.error) { record('3. student sign-in', false, sIn.error.message); return; }
  const sRoles = await loadRoles(st, sIn.data.user.id);
  const staff = sRoles.roles.some((r) => r !== 'student');
  record('3. student roles loaded, not staff → /admin shows "Dashboard access is for S&B staff"', !staff && sRoles.roles.includes('student'), `roles=${sRoles.roles.join(',')} perms=${sRoles.perms.length}`);
  const sStats = await st.rpc('admin_dashboard_stats');
  record('3. student cannot call admin_dashboard_stats', Boolean(sStats.error), sStats.error?.message ?? 'returned data!');
  const sRooms = await st.from('admin_rooms').select('id');
  const sMsgs = await st.from('admin_messages').select('id');
  record('3. student sees no admin rooms / messages', !sRooms.error && !sMsgs.error && sRooms.data.length === 0 && sMsgs.data.length === 0, `rooms=${sRooms.data?.length} msgs=${sMsgs.data?.length}`);

  // ---------------------------------------------------------------- 4. super admin
  const ad = client();
  const aIn = await ad.auth.signInWithPassword({ email: process.env.SB_ADMIN_EMAIL, password: process.env.SB_ADMIN_PASSWORD });
  if (aIn.error) { record('4. super admin sign-in', false, aIn.error.message); return; }
  const aRoles = await loadRoles(ad, aIn.data.user.id);
  record('4. super admin roles loaded → /admin allowed', aRoles.roles.includes('super_admin') && aRoles.perms.includes('roles.manage'), `roles=${aRoles.roles.join(',')} perms=${aRoles.perms.length}`);
  const aStats = await ad.rpc('admin_dashboard_stats');
  record('4. dashboard overview stats load', !aStats.error, aStats.error?.message ?? JSON.stringify(aStats.data));

  await checkRoleAccount('C. moderator', 'SB_MODERATOR', 'moderator');
  await checkRoleAccount('D. content manager', 'SB_CONTENT_MANAGER', 'content_manager');
  await checkRoleAccount('E. administrator', 'SB_ADMINISTRATOR', 'administrator');

  // ---------------------------------------------------------------- 5. Admin Lounge persistence + realtime
  const rooms = await ad.from('admin_rooms').select('id, name').order('created_at');
  const room = rooms.data?.[0];
  record('5. Admin Lounge rooms visible to Super Admin', Boolean(room), room ? room.name : rooms.error?.message ?? 'no rooms (is the admin a room member?)');
  let loungeMsgId = null;
  if (room) {
    let adminGot = false, studentGot = false;
    const chA = ad.channel(`verify-lounge-a`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'admin_messages', filter: `room_id=eq.${room.id}` }, () => { adminGot = true; });
    const chS = st.channel(`verify-lounge-s`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'admin_messages' }, () => { studentGot = true; });
    await Promise.all([new Promise((r) => chA.subscribe((s) => s === 'SUBSCRIBED' && r())), new Promise((r) => chS.subscribe((s) => s === 'SUBSCRIBED' && r()))]);
    const ins = await ad.from('admin_messages').insert({ room_id: room.id, body: `Live verification ${new Date().toISOString()}` }).select('id').single();
    loungeMsgId = ins.data?.id ?? null;
    record('5. Super Admin posts to Admin Lounge (persisted)', !ins.error, ins.error?.message ?? loungeMsgId);
    record('5. Admin Lounge realtime event delivered to Super Admin', await waitFor(() => adminGot, 10000));
    await new Promise((r) => setTimeout(r, 2000));
    record('5. student receives NO Admin Lounge realtime event', !studentGot);
    const stInsert = await st.from('admin_messages').insert({ room_id: room.id, body: 'student intrusion test' });
    record('5. student cannot post to Admin Lounge', Boolean(stInsert.error), stInsert.error?.message ?? 'inserted!');
    await ad.removeChannel(chA); await st.removeChannel(chS);
  }

  // ---------------------------------------------------------------- 6. Open Academic Discussion
  const dRoom = (await st.from('discussion_rooms').select('id, slug').eq('slug', 'general').maybeSingle()).data;
  let discMsgId = null;
  if (!dRoom) record('6. discussion room "general" exists', false);
  else {
    let adminSaw = false;
    const ch = ad.channel('verify-disc').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'discussion_messages', filter: `room_id=eq.${dRoom.id}` }, () => { adminSaw = true; });
    await new Promise((r) => ch.subscribe((s) => s === 'SUBSCRIBED' && r()));
    const post = await st.from('discussion_messages').insert({ room_id: dRoom.id, topic: 'question', body: `Live verification question ${Date.now()}` }).select('id, author_id').single();
    discMsgId = post.data?.id ?? null;
    record('6. student posts in Open Academic Discussion (persisted, author enforced)', !post.error && post.data.author_id === sIn.data.user.id, post.error?.message ?? discMsgId);
    record('6. discussion realtime event delivered', await waitFor(() => adminSaw, 10000));
    await ad.removeChannel(ch);
  }

  // ---------------------------------------------------------------- 7. session persistence across "refresh"
  const restored = client(studentStorage);              // new client, same storage = a page reload
  const { data: rs } = await restored.auth.getSession();
  record('7. session restored from storage after reload', rs.session?.user.id === sIn.data.user.id);
  const refreshed = await restored.auth.refreshSession();
  record('7. refresh token works', !refreshed.error && refreshed.data.session?.user.id === sIn.data.user.id, refreshed.error?.message ?? '');

  // ---------------------------------------------------------------- cleanup
  if (loungeMsgId) await ad.rpc('delete_admin_message', { p_id: loungeMsgId });
  if (discMsgId) await ad.rpc('moderate', { p_action: 'delete_message', p_user: null, p_reason: 'Live verification cleanup', p_message: discMsgId });
  await st.auth.signOut(); await ad.auth.signOut();
}

main().catch((e) => record('unexpected error', false, e.message)).finally(() => {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
});
