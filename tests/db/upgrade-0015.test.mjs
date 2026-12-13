// Reproduces the production project: migrations 0001–0014 installed on a Supabase project WITHOUT legacy
// auto-grants, one bootstrapped Super Admin, a few students — then applies supabase/setup/upgrade-0015.sql.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDb, createUser, as, rejects } from './harness.mjs';

const upgrade = readFileSync(new URL('../../supabase/setup/upgrade-0015.sql', import.meta.url), 'utf8');
let db;
const u = {};

before(async () => {
  db = await createDb({ upTo: '20250101000014' });
  u.owner = await createUser(db, 'owner@example.test', 'Owner');
  u.student = await createUser(db, 'student@example.test', 'Student');
  await db.query(`select public.bootstrap_super_admin('owner@example.test')`);
});

test('before the upgrade: every API login query fails with permission denied (the production error)', async () => {
  const m1 = await rejects(as(db, u.student, (tx) => tx.query(`select role_id from user_roles where user_id = $1`, [u.student])));
  assert.match(m1, /permission denied for table user_roles/);
  const m2 = await rejects(as(db, null, (tx) => tx.query(`select key from platform_settings`)));
  assert.match(m2, /permission denied for table platform_settings/);
  const m3 = await rejects(as(db, u.owner, (tx) => tx.query(`select * from profiles where id = $1`, [u.owner])));
  assert.match(m3, /permission denied for table profiles/);
});

test('upgrade applies cleanly, keeps the Super Admin, and is idempotent', async () => {
  await db.exec(upgrade);
  await db.exec(upgrade);   // second run: no error, no duplicates
  const roles = (await db.query(`select r.code from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = $1 order by r.rank desc`, [u.owner])).rows.map((r) => r.code);
  assert.ok(roles.includes('super_admin'));
  assert.equal(Number((await db.query(`select count(*) n from supabase_migrations.schema_migrations where version = '20250101000015'`)).rows[0].n), 1);
});

test('after the upgrade: every role logs in through get_my_access and visitors can read public data', async () => {
  const owner = await as(db, u.owner, async (tx) => (await tx.query(`select get_my_access() a`)).rows[0].a);
  assert.ok(owner.roles.includes('super_admin'));
  assert.equal(owner.permissions.length, 22);
  const st = await as(db, u.student, async (tx) => (await tx.query(`select get_my_access() a`)).rows[0].a);
  assert.deepEqual(st.roles, ['student']);
  await as(db, null, (tx) => tx.query(`select key from platform_settings`));
  await as(db, null, (tx) => tx.query(`select slug from education_levels`));
  await as(db, u.owner, (tx) => tx.query(`select admin_dashboard_stats()`));
  await as(db, u.owner, (tx) => tx.query(`insert into admin_messages (room_id, body) select id, 'hello team' from admin_rooms where name = 'Admin Lounge'`));
  await as(db, u.student, (tx) => tx.query(`insert into discussion_messages (room_id, body) select id, 'first academic question' from discussion_rooms where slug = 'general'`));
});

test('after the upgrade: protections still hold', async () => {
  await rejects(as(db, u.student, (tx) => tx.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'super_admin'`, [u.student])));
  await rejects(as(db, u.student, (tx) => tx.query(`update profiles set status = 'active' where id = $1`, [u.student])));
  await rejects(as(db, u.student, (tx) => tx.query(`select bootstrap_super_admin('student@example.test')`)));
  assert.equal(Number((await as(db, u.student, (tx) => tx.query(`select count(*) n from admin_messages`))).rows[0].n), 0);
  await rejects(as(db, null, (tx) => tx.query(`select * from user_roles`)));
});

test('upgraded project has exactly the same privileges as a fresh install', async () => {
  const fresh = await createDb();
  const matrix = async (d) => ({
    t: (await d.query(`select table_name, grantee, privilege_type from information_schema.role_table_grants
        where table_schema = 'public' and grantee in ('anon','authenticated','service_role') order by 1,2,3`)).rows,
    c: (await d.query(`select table_name, column_name, grantee, privilege_type from information_schema.column_privileges
        where table_schema = 'public' and grantee in ('anon','authenticated') order by 1,2,3,4`)).rows,
  });
  assert.deepEqual(await matrix(db), await matrix(fresh));
});
