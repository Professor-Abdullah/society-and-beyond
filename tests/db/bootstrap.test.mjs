// First Super Admin bootstrap + the login/role-loading queries the frontend performs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, createUser, as, rejects } from './harness.mjs';

let db;
const u = {};
const one = async (tx, sql, p) => (await tx.query(sql, p)).rows[0];

// Exactly what AuthContext.loadUserData asks for (PostgREST embed user_roles→roles, and my_permissions()).
async function loadUserData(userId) {
  return as(db, userId, async (tx) => ({
    roles: (await tx.query(`select r.code from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = $1`, [userId])).rows.map((x) => x.code),
    permissions: (await tx.query(`select * from my_permissions() p`)).rows.map((x) => x.p),
    profile: (await tx.query(`select id, email from profiles where id = $1`, [userId])).rows[0] ?? null,
  }));
}

before(async () => {
  db = await createDb();
  u.owner = await createUser(db, 'Owner@Example.test', 'Platform Owner');
  u.student = await createUser(db, 'student@example.test', 'Student');
  u.unconfirmed = await createUser(db, 'pending@example.test', 'Pending');
  await db.query(`update auth.users set email_confirmed_at = null where id = $1`, [u.unconfirmed]);
});

test('a fresh install has no Super Admin and sign-ups are students', async () => {
  assert.equal(Number((await one(db, `select count(*) n from user_roles ur join roles r on r.id = ur.role_id where r.code = 'super_admin'`)).n), 0);
  const d = await loadUserData(u.owner);
  assert.deepEqual(d.roles, ['student']);
  assert.deepEqual(d.permissions, []);
});

test('registered users cannot call the bootstrap function through the API', async () => {
  const m1 = await rejects(as(db, u.student, (tx) => tx.query(`select bootstrap_super_admin('student@example.test')`)));
  assert.match(m1, /permission denied/);
  const m2 = await rejects(as(db, null, (tx) => tx.query(`select bootstrap_super_admin('student@example.test')`)));
  assert.match(m2, /permission denied/);
  await rejects(as(db, u.student, (tx) => tx.query(`select backfill_profiles()`)));
  // nor can they insert the role row directly
  await rejects(as(db, u.student, (tx) => tx.query(`insert into user_roles (user_id, role_id) select $1, id from roles where code = 'super_admin'`, [u.student])));
});

test('bootstrap rejects unknown and unconfirmed emails with clear errors', async () => {
  await assert.rejects(db.query(`select bootstrap_super_admin('nobody@example.test')`), /No registered account/);
  await assert.rejects(db.query(`select bootstrap_super_admin('pending@example.test')`), /not confirmed its email/);
});

test('bootstrap (SQL Editor) grants Super Admin, case-insensitively, with audit log', async () => {
  const r = await one(db, `select bootstrap_super_admin('  owner@example.TEST ') msg`);
  assert.match(r.msg, /Super Admin granted to Owner@Example.test/);
  const d = await loadUserData(u.owner);
  assert.ok(d.roles.includes('super_admin'));
  assert.ok(d.permissions.includes('roles.manage'));
  assert.ok(d.permissions.includes('admin_lounge.access'));
  assert.equal(Number((await one(db, `select count(*) n from audit_logs where action = 'bootstrap.super_admin'`)).n), 1);
  assert.equal(Number((await one(db, `select count(*) n from admin_room_members where user_id = $1`, [u.owner])).n), 2, 'joined default admin rooms');
});

test('bootstrap cannot be run a second time', async () => {
  await assert.rejects(db.query(`select bootstrap_super_admin('student@example.test')`), /already exists/);
  assert.deepEqual((await loadUserData(u.student)).roles, ['student']);
});

test('new registrations after bootstrap are still only students', async () => {
  const late = await createUser(db, 'late@example.test');
  assert.deepEqual((await loadUserData(late)).roles, ['student']);
});

test('scenario: Super Admin reaches dashboard data and Admin Lounge; student does not', async () => {
  const stats = await as(db, u.owner, (tx) => one(tx, `select admin_dashboard_stats() s`));
  assert.ok(Number(stats.s.students) >= 2);
  await rejects(as(db, u.student, (tx) => tx.query(`select admin_dashboard_stats()`)));

  const room = await as(db, u.owner, (tx) => one(tx, `select id from admin_rooms where name = 'Admin Lounge'`));
  await as(db, u.owner, (tx) => tx.query(`insert into admin_messages (room_id, body) values ($1, 'First lounge message')`, [room.id]));
  assert.equal(Number((await as(db, u.owner, (tx) => one(tx, `select count(*) n from admin_messages`))).n), 1);
  assert.equal(Number((await as(db, u.student, (tx) => one(tx, `select count(*) n from admin_messages`))).n), 0);
  assert.equal(Number((await as(db, u.student, (tx) => one(tx, `select count(*) n from admin_rooms`))).n), 0);
});

test('scenario: student uses the Open Academic Discussion', async () => {
  const room = await as(db, u.student, (tx) => one(tx, `select id from discussion_rooms where slug = 'general'`));
  const m = await as(db, u.student, (tx) => one(tx, `insert into discussion_messages (room_id, body) values ($1, 'How do I prepare for OOP finals?') returning id, author_id`, [room.id]));
  assert.equal(m.author_id, u.student);
  await as(db, u.owner, (tx) => tx.query(`insert into discussion_replies (message_id, body) values ($1, 'Start with past papers')`, [m.id]));
  assert.equal(Number((await one(db, `select count(*) n from notifications where user_id = $1 and type = 'discussion_reply'`, [u.student])).n), 1);
});

test('backfill repairs accounts created before the schema existed', async () => {
  await db.query(`alter table auth.users disable trigger on_auth_user_created`);
  const { rows } = await db.query(`insert into auth.users (email) values ('early@example.test') returning id`);
  await db.query(`alter table auth.users enable trigger on_auth_user_created`);
  assert.equal((await loadUserData(rows[0].id)).profile, null);
  const n = await one(db, `select backfill_profiles() n`);
  assert.equal(Number(n.n), 1);
  assert.deepEqual((await loadUserData(rows[0].id)).roles, ['student']);
});
