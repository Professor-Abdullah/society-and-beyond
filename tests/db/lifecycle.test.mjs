// User lifecycle (A–I) and grant/RLS audit, on a project WITHOUT Supabase's legacy auto-grants
// (matching the production project). Everything goes through get_my_access(), the RPC the frontend uses.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, createUser, grantRole, as, rejects } from './harness.mjs';

let db;
const access = (uid) => as(db, uid, async (tx) => (await tx.query(`select get_my_access() a`)).rows[0].a);
const sorted = (xs) => [...xs].sort();

// Expected permission sets, from supabase/migrations/20250101000009_reference_data.sql
const PERMS = {
  moderator: ['admin_lounge.access', 'discussion.moderate', 'reports.manage', 'users.view'],
  content_manager: ['admin_lounge.access', 'resources.create', 'resources.view_all', 'watermark.manage'],
  administrator: ['academic.manage', 'admin_lounge.access', 'admin_lounge.moderate', 'analytics.view', 'announcements.manage',
    'discussion.manage', 'discussion.moderate', 'feedback.manage', 'reports.manage', 'requests.manage', 'resources.approve',
    'resources.create', 'resources.manage', 'resources.view_all', 'users.manage', 'users.view', 'watermark.manage'],
};

const u = {};
before(async () => {
  db = await createDb();
  for (const r of ['super_admin', 'administrator', 'content_manager', 'moderator']) {
    u[r] = await createUser(db, `${r}@example.test`, r);
    await grantRole(db, u[r], r);
  }
  u.student = await createUser(db, 'student@example.test', 'Student');
});

// ------------------------------------------------------------------ A
test('A. new registration → profile + student role → login resolves access', async () => {
  const id = await createUser(db, 'new.student@example.test', 'New Student');
  const a = await access(id);
  assert.equal(a.user_id, id);
  assert.equal(a.profile.email, 'new.student@example.test');
  assert.equal(a.profile.full_name, 'New Student');
  assert.deepEqual(a.roles, ['student']);
  assert.deepEqual(a.permissions, []);
  assert.equal(a.is_staff, false);
});

test('A. registration metadata cannot request a role', async () => {
  const { rows } = await db.query(`insert into auth.users (email, raw_user_meta_data) values ('sneaky@example.test', $1) returning id`,
    [JSON.stringify({ full_name: 'Sneaky', role: 'super_admin', roles: ['super_admin'] })]);
  assert.deepEqual((await access(rows[0].id)).roles, ['student']);
});

// ------------------------------------------------------------------ B
test('B. existing student login: access is stable across repeated logins', async () => {
  const a1 = await access(u.student);
  const a2 = await access(u.student);
  assert.deepEqual(a1.roles, ['student']);
  assert.deepEqual(a2.permissions, a1.permissions);
  // the student can perform ordinary actions under the new explicit grants
  await as(db, u.student, async (tx) => {
    await tx.query(`update profiles set full_name = 'Student One' where id = $1`, [u.student]);
    await tx.query(`insert into notification_preferences (user_id, announcements) values ($1, true)
                    on conflict (user_id) do update set announcements = excluded.announcements`, [u.student]);
    await tx.query(`select * from public_profiles limit 5`);
    await tx.query(`select * from education_levels`);
  });
});

// ------------------------------------------------------------------ C–F
test('C. moderator gets exactly the moderation permissions', async () => {
  const a = await access(u.moderator);
  assert.ok(a.roles.includes('moderator'));
  assert.deepEqual(sorted(a.permissions), PERMS.moderator);
  assert.equal(a.is_staff, true);
  await as(db, u.moderator, (tx) => tx.query(`select moderate('warn', $1, 'Please keep posts academic', null)`, [u.student]));
  await rejects(as(db, u.moderator, (tx) => tx.query(`insert into resources (title, category_id) select 'x title', id from resource_categories limit 1`)));
});

test('D. content manager gets exactly the content permissions', async () => {
  const a = await access(u.content_manager);
  assert.deepEqual(sorted(a.permissions), PERMS.content_manager);
  const r = await as(db, u.content_manager, async (tx) => (await tx.query(
    `insert into resources (title, category_id) select 'CM upload test', id from resource_categories limit 1 returning id, status`)).rows[0]);
  assert.equal(r.status, 'draft');
  await rejects(as(db, u.content_manager, (tx) => tx.query(`select moderate('warn', $1, 'x', null)`, [u.student])));
});

test('E. administrator gets the administrative permissions but not role management', async () => {
  const a = await access(u.administrator);
  assert.deepEqual(sorted(a.permissions), PERMS.administrator);
  assert.ok(!a.permissions.includes('roles.manage'));
  await as(db, u.administrator, (tx) => tx.query(`select admin_dashboard_stats()`));
  await rejects(as(db, u.administrator, (tx) => tx.query(
    `insert into user_roles (user_id, role_id) select $1, id from roles where code = 'moderator'`, [u.student])));
});

test('F. Super Admin gets every permission in the database', async () => {
  const all = (await db.query(`select code from permissions order by code`)).rows.map((r) => r.code);
  assert.equal(all.length, 22);
  const a = await access(u.super_admin);
  assert.deepEqual(sorted(a.permissions), all);
  assert.ok(a.roles.includes('super_admin'));
});

test('every role resolves through the same RPC; nobody can read another user\'s access', async () => {
  for (const r of ['super_admin', 'administrator', 'content_manager', 'moderator']) {
    assert.equal((await access(u[r])).user_id, u[r]);
  }
  await rejects(as(db, null, (tx) => tx.query(`select get_my_access()`)));
  // students cannot enumerate others' roles directly
  const rows = await as(db, u.student, async (tx) => (await tx.query(`select user_id from user_roles`)).rows);
  assert.ok(rows.every((x) => x.user_id === u.student));
});

// ------------------------------------------------------------------ G
test('G. role assignment by roles.manage is reflected on the next access refresh; revocation too', async () => {
  const s = await createUser(db, 'promote.me@example.test');
  assert.deepEqual((await access(s)).roles, ['student']);
  await rejects(as(db, s, (tx) => tx.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'moderator'`, [s])));
  await as(db, u.super_admin, (tx) => tx.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'moderator'`, [s]));
  const after = await access(s);
  assert.ok(after.roles.includes('moderator'));
  assert.deepEqual(sorted(after.permissions), PERMS.moderator);
  await as(db, u.super_admin, (tx) => tx.query(`delete from user_roles where user_id = $1 and role_id = (select id from roles where code = 'moderator')`, [s]));
  assert.deepEqual((await access(s)).permissions, []);
});

test('G. existing Super Admin assignment is preserved by the migration and cannot be removed by others', async () => {
  // RLS hides the rows from a non-roles.manage caller, so the delete affects nothing
  await as(db, u.administrator, (tx) => tx.query(`delete from user_roles where user_id = $1`, [u.super_admin]));
  await rejects(as(db, u.super_admin, (tx) => tx.query(`delete from user_roles where user_id = $1`, [u.super_admin])));
  assert.ok((await access(u.super_admin)).roles.includes('super_admin'));
});

// ------------------------------------------------------------------ H
test('H. each login / token refresh is a stateless re-resolution; suspension removes permissions immediately', async () => {
  const m = await createUser(db, 'temp.mod@example.test');
  await grantRole(db, m, 'moderator');
  assert.equal((await access(m)).permissions.length, PERMS.moderator.length);       // login
  assert.equal((await access(m)).permissions.length, PERMS.moderator.length);       // token refresh / reload
  await as(db, u.administrator, (tx) => tx.query(`select moderate('suspend', $1, 'Investigation', 60)`, [m]));
  const s = await access(m);
  assert.equal(s.profile.status, 'suspended');
  assert.deepEqual(s.permissions, []);
  assert.equal(s.is_staff, false);
});

// ------------------------------------------------------------------ I
test('I. accounts that missed the registration trigger self-heal on first login (student only)', async () => {
  await db.query(`alter table auth.users disable trigger on_auth_user_created`);
  const id = (await db.query(`insert into auth.users (email) values ('missed.trigger@example.test') returning id`)).rows[0].id;
  await db.query(`alter table auth.users enable trigger on_auth_user_created`);
  // several parallel requests right after login (frontend + realtime + retries)
  const results = await Promise.all(Array.from({ length: 5 }, () => access(id)));
  for (const r of results) assert.deepEqual(r.roles, ['student']);
  assert.equal(Number((await db.query(`select count(*) n from profiles where id = $1`, [id])).rows[0].n), 1);
  assert.equal(Number((await db.query(`select count(*) n from user_roles where user_id = $1`, [id])).rows[0].n), 1);
});

test('I. the self-heal exception cannot be abused to obtain any other role', async () => {
  const s = await createUser(db, 'abuse@example.test');
  // has student already → even a self "student" insert is refused, staff roles always refused
  await rejects(as(db, s, (tx) => tx.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'moderator'`, [s])));
  await db.query(`delete from user_roles where user_id = $1`, [s]);              // account with no role at all
  await rejects(as(db, s, (tx) => tx.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'super_admin'`, [s])));
  await rejects(as(db, s, (tx) => tx.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'administrator'`, [s])));
  assert.deepEqual((await access(s)).roles, ['student'], 'repaired to student only');
});

test('I. duplicate registration events and retries are idempotent', async () => {
  const id = await createUser(db, 'retry@example.test', 'Retry');
  // replay the trigger body as a duplicate event
  await db.query(`insert into profiles (id, email) values ($1, 'retry@example.test') on conflict (id) do nothing`, [id]);
  await db.query(`update auth.users set raw_user_meta_data = '{"full_name":"Retry 2"}' where id = $1`, [id]);
  await db.query(`select 1`);
  // a second insert of the same auth user id is impossible (PK), and duplicate role rows are impossible (PK)
  await assert.rejects(db.query(`insert into auth.users (id, email) values ($1, 'dup@example.test')`, [id]));
  await assert.rejects(db.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'student'`, [id]));
  assert.deepEqual((await access(id)).roles, ['student']);
});

test('I. many concurrent registrations each get exactly one profile and one student role', async () => {
  const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => createUser(db, `bulk${i}@example.test`)));
  const r = (await db.query(`select count(distinct p.id) profiles, count(ur.*) roles from profiles p
                              join user_roles ur on ur.user_id = p.id where p.id = any($1::uuid[])`, [ids])).rows[0];
  assert.equal(Number(r.profiles), 20);
  assert.equal(Number(r.roles), 20);
});

test('email changes in auth.users propagate to profiles', async () => {
  const id = await createUser(db, 'old.mail@example.test');
  await db.query(`update auth.users set email = 'new.mail@example.test' where id = $1`, [id]);
  assert.equal((await access(id)).profile.email, 'new.mail@example.test');
});

// ------------------------------------------------------------------ grant / RLS audit
async function privilegeMatrix(d) {
  const t = (await d.query(`select table_name, grantee, privilege_type from information_schema.role_table_grants
     where table_schema = 'public' and grantee in ('anon', 'authenticated') order by 1, 2, 3`)).rows;
  const c = (await d.query(`select table_name, column_name, grantee, privilege_type from information_schema.column_privileges
     where table_schema = 'public' and grantee in ('anon', 'authenticated') order by 1, 2, 3, 4`)).rows;
  return { t, c };
}

test('audit: API roles never get TRUNCATE/REFERENCES/TRIGGER, anon never writes (except contact form)', async () => {
  const { t } = await privilegeMatrix(db);
  assert.deepEqual(t.filter((r) => ['TRUNCATE', 'REFERENCES', 'TRIGGER'].includes(r.privilege_type)), []);
  const anonWrites = t.filter((r) => r.grantee === 'anon' && r.privilege_type !== 'SELECT');
  assert.deepEqual(anonWrites.map((r) => `${r.table_name}:${r.privilege_type}`), ['feedback_messages:INSERT']);
  assert.deepEqual(t.filter((r) => r.table_name === 'rate_limit_hits'), [], 'rate_limit_hits not exposed');
});

test('audit: protected columns are not updatable through the API', async () => {
  const { t, c } = await privilegeMatrix(db);
  const tableUpdate = new Set(t.filter((r) => r.privilege_type === 'UPDATE').map((r) => r.table_name));
  for (const tbl of ['profiles', 'resources', 'notifications', 'discussion_messages', 'resource_requests', 'admin_room_members', 'user_roles', 'roles', 'permissions', 'role_permissions', 'audit_logs']) {
    assert.ok(!tableUpdate.has(tbl), `${tbl} must not have table-level UPDATE`);
  }
  const upd = (tbl) => c.filter((r) => r.table_name === tbl && r.privilege_type === 'UPDATE').map((r) => r.column_name);
  for (const col of ['status', 'email', 'suspended_until', 'discussion_restricted', 'last_seen_at', 'id']) assert.ok(!upd('profiles').includes(col), `profiles.${col}`);
  for (const col of ['status', 'uploaded_by', 'published_file_id', 'original_file_id', 'view_count', 'download_count', 'reviewed_by']) assert.ok(!upd('resources').includes(col), `resources.${col}`);
  assert.deepEqual(upd('notifications'), ['read_at']);
});

test('audit: every table reachable by the API has RLS enabled', async () => {
  const { rows } = await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
      and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'))`);
  assert.deepEqual(rows, []);
});

test('audit: every SECURITY DEFINER function pins search_path', async () => {
  const { rows } = await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) x where x like 'search_path=%')`);
  assert.deepEqual(rows, []);
});

test('audit: projects with legacy auto-grants end up with exactly the same privileges', async () => {
  const legacy = await createDb({ legacyGrants: true });
  assert.deepEqual(await privilegeMatrix(legacy), await privilegeMatrix(db));
});
