// Database-level tests: RLS, role separation, workflows and moderation.
// Run: npm run test:db
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, createUser, grantRole, as, rejects } from './harness.mjs';

let db;
const u = {};

before(async () => {
  db = await createDb();
  u.superAdmin = await createUser(db, 'super@example.test', 'Super Admin');
  u.admin = await createUser(db, 'admin@example.test', 'Admin');
  u.cm = await createUser(db, 'cm@example.test', 'Content Manager');
  u.mod = await createUser(db, 'mod@example.test', 'Moderator');
  u.student = await createUser(db, 'student@example.test', 'Student One');
  u.student2 = await createUser(db, 'student2@example.test', 'Student Two');
  await grantRole(db, u.superAdmin, 'super_admin');
  await grantRole(db, u.admin, 'administrator');
  await grantRole(db, u.cm, 'content_manager');
  await grantRole(db, u.mod, 'moderator');
});

const one = async (tx, sql, params) => (await tx.query(sql, params)).rows[0];
const count = async (tx, sql, params) => Number((await tx.query(sql, params)).rows[0].n);
const categoryId = async (tx) => (await one(tx, `select id from resource_categories where slug = 'notes'`)).id;

// ------------------------------------------------------------------ identity
test('sign-up creates a profile with only the student role', async () => {
  const roles = await db.query(
    `select r.code from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = $1`, [u.student]);
  assert.deepEqual(roles.rows.map((r) => r.code), ['student']);
  const p = await one(db, `select full_name, status from profiles where id = $1`, [u.student]);
  assert.equal(p.full_name, 'Student One');
  assert.equal(p.status, 'active');
});

test('student cannot assign themselves any role', async () => {
  const msg = await rejects(as(db, u.student, (tx) => tx.query(
    `insert into user_roles (user_id, role_id) select $1, id from roles where code = 'super_admin'`, [u.student])));
  assert.match(msg, /row-level security|own roles/);
});

test('student cannot change own account status or email', async () => {
  // protected columns are not even updatable (column grants); descriptive fields are
  await rejects(as(db, u.student, (tx) => tx.query(`update profiles set status = 'active' where id = $1`, [u.student])));
  await rejects(as(db, u.student, (tx) => tx.query(`update profiles set email = 'hacker@x.test' where id = $1`, [u.student])));
  await as(db, u.student, (tx) => tx.query(`update profiles set full_name = 'Renamed' where id = $1`, [u.student]));
  const p = await one(db, `select email, full_name from profiles where id = $1`, [u.student]);
  assert.equal(p.email, 'student@example.test');
  assert.equal(p.full_name, 'Renamed');
});

test('student cannot read other profiles; can read public_profiles without email', async () => {
  const n = await as(db, u.student, (tx) => count(tx, `select count(*) n from profiles`));
  assert.equal(n, 1);
  const cols = await as(db, u.student, (tx) => tx.query(`select * from public_profiles limit 1`));
  assert.ok(!('email' in cols.rows[0]));
  await rejects(as(db, null, (tx) => tx.query(`select * from public_profiles`)));
});

test('administrator cannot grant super_admin; super admin can grant administrator', async () => {
  const msg = await rejects(as(db, u.admin, (tx) => tx.query(
    `insert into user_roles (user_id, role_id) select $1, id from roles where code = 'super_admin'`, [u.student2])));
  assert.match(msg, /row-level security|Super Admin/);
  await as(db, u.superAdmin, (tx) => tx.query(
    `insert into user_roles (user_id, role_id) select $1, id from roles where code = 'moderator'`, [u.student2]));
  const has = await count(db, `select count(*) n from user_roles ur join roles r on r.id = ur.role_id
                               where ur.user_id = $1 and r.code = 'moderator'`, [u.student2]);
  assert.equal(has, 1);
  // super admin cannot change their own roles
  await rejects(as(db, u.superAdmin, (tx) => tx.query(
    `delete from user_roles where user_id = $1`, [u.superAdmin])));
  await as(db, u.superAdmin, (tx) => tx.query(
    `delete from user_roles where user_id = $1 and role_id = (select id from roles where code = 'moderator')`, [u.student2]));
});

test('internal helper functions are not callable through the API', async () => {
  await rejects(as(db, u.student, (tx) => tx.query(`select write_audit('x', 'y', null, '{}')`)));
  await rejects(as(db, u.student, (tx) => tx.query(`select notify($1, 'system', 't', 'b', '/')`, [u.student])));
  await rejects(as(db, u.student, (tx) => tx.query(`select admin_dashboard_stats()`)));
  await rejects(as(db, u.student, (tx) => tx.query(`select * from admin_list_users()`)));
});

// ------------------------------------------------------------------ library workflow
let resourceId;

test('content manager creates a resource; status is forced to draft', async () => {
  const r = await as(db, u.cm, async (tx) => one(tx,
    `insert into resources (title, category_id, status, view_count) values ('Calculus Notes Chapter 1', $1, 'published', 999)
     returning id, status, uploaded_by, view_count, slug`, [await categoryId(tx)]));
  assert.equal(r.status, 'draft');
  assert.equal(r.uploaded_by, u.cm);
  assert.equal(Number(r.view_count), 0);
  assert.match(r.slug, /^calculus-notes-chapter-1-[a-f0-9]{6}$/);
  resourceId = r.id;
});

test('students cannot create resources', async () => {
  await rejects(as(db, u.student, async (tx) => tx.query(
    `insert into resources (title, category_id) values ('Fake', $1)`, [await categoryId(tx)])));
});

test('draft resources are invisible to anon and students', async () => {
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from resources where id = $1`, [resourceId])), 0);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from resources where id = $1`, [resourceId])), 0);
});

test('status cannot be changed by direct update', async () => {
  const msg = await rejects(as(db, u.admin, (tx) => tx.query(
    `update resources set status = 'published' where id = $1`, [resourceId])));
  assert.match(msg, /transition_resource|permission denied/);
});

test('cannot submit without a file; can after original is registered', async () => {
  await rejects(as(db, u.cm, (tx) => tx.query(`select transition_resource($1, 'pending_review')`, [resourceId])));
  // what the documents Edge Function does with the service role after verifying the upload
  const f = await one(db, `insert into resource_files (resource_id, kind, bucket, path, mime_type, size_bytes)
                           values ($1::uuid, 'original', 'resource-originals', $1::text || '/orig.pdf', 'application/pdf', 1234) returning id`,
    [resourceId]);
  await db.query(`update resources set original_file_id = $2, file_format = 'PDF', file_size_bytes = 1234 where id = $1`,
    [resourceId, f.id]);
  const r = await as(db, u.cm, (tx) => one(tx, `select (transition_resource($1, 'pending_review')).status`, [resourceId]));
  assert.equal(r.status, 'pending_review');
});

test('content manager cannot approve; administrator can', async () => {
  await rejects(as(db, u.cm, (tx) => tx.query(`select transition_resource($1, 'approved')`, [resourceId])));
  const r = await as(db, u.admin, (tx) => one(tx, `select (transition_resource($1, 'approved')).status`, [resourceId]));
  assert.equal(r.status, 'approved');
  const appr = await count(db, `select count(*) n from resource_approvals where resource_id = $1 and from_status = 'pending_review' and to_status = 'approved'`, [resourceId]);
  assert.equal(appr, 1);
});

test('publishing requires a published file, then becomes visible to everyone', async () => {
  await rejects(as(db, u.admin, (tx) => tx.query(`select transition_resource($1, 'published')`, [resourceId])));
  const f = await one(db, `insert into resource_files (resource_id, kind, bucket, path, mime_type, size_bytes)
                           values ($1::uuid, 'watermarked', 'resource-published', $1::text || '/wm.pdf', 'application/pdf', 2000) returning id`,
    [resourceId]);
  await db.query(`update resources set published_file_id = $2 where id = $1`, [resourceId, f.id]);
  await as(db, u.admin, (tx) => tx.query(`select transition_resource($1, 'published')`, [resourceId]));
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from resources where id = $1`, [resourceId])), 1);
});

test('students never see file records, versions or originals in storage', async () => {
  await db.query(`insert into storage.objects (bucket_id, name) values ('resource-originals', $1::text || '/orig.pdf'),
                  ('resource-published', $1::text || '/wm.pdf')`, [resourceId]);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from resource_files`)), 0);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from resource_versions`)), 0);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from storage.objects`)), 0);
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from storage.objects`)), 0);
  assert.equal(await as(db, u.admin, (tx) => count(tx, `select count(*) n from storage.objects`)), 2);
});

test('student cannot upload into the originals bucket', async () => {
  await rejects(as(db, u.student, (tx) => tx.query(
    `insert into storage.objects (bucket_id, name) values ('resource-originals', $1::text || '/evil.pdf')`, [resourceId])));
});

test('views are counted once per user per hour; counters cannot be forged', async () => {
  await as(db, u.student, (tx) => tx.query(`select record_resource_view($1)`, [resourceId]));
  await as(db, u.student, (tx) => tx.query(`select record_resource_view($1)`, [resourceId]));
  const r = await one(db, `select view_count from resources where id = $1`, [resourceId]);
  assert.equal(Number(r.view_count), 1);
  await rejects(as(db, u.student, (tx) => tx.query(`insert into resource_views (resource_id, user_id) values ($1, $2)`, [resourceId, u.student])));
});

test('bookmarks are private to their owner', async () => {
  await as(db, u.student, (tx) => tx.query(`insert into resource_bookmarks (user_id, resource_id) values ($1, $2)`, [u.student, resourceId]));
  assert.equal(await as(db, u.student2, (tx) => count(tx, `select count(*) n from resource_bookmarks`)), 0);
  await rejects(as(db, u.student2, (tx) => tx.query(
    `insert into resource_bookmarks (user_id, resource_id) values ($1, $2)`, [u.student, resourceId])));
});

test('rejection requires a reason and allows edit + resubmit', async () => {
  const id = await as(db, u.cm, async (tx) => (await one(tx,
    `insert into resources (title, category_id) values ('Physics Past Paper 2023', $1) returning id`, [await categoryId(tx)])).id);
  const f = await one(db, `insert into resource_files (resource_id, kind, bucket, path, mime_type, size_bytes)
     values ($1::uuid, 'original', 'resource-originals', $1::text || '/o.pdf', 'application/pdf', 10) returning id`, [id]);
  await db.query(`update resources set original_file_id = $2 where id = $1`, [id, f.id]);
  await as(db, u.cm, (tx) => tx.query(`select transition_resource($1, 'pending_review')`, [id]));
  await rejects(as(db, u.admin, (tx) => tx.query(`select transition_resource($1, 'rejected')`, [id])));
  await as(db, u.admin, (tx) => tx.query(`select transition_resource($1, 'rejected', 'Wrong year in title')`, [id]));
  await as(db, u.cm, (tx) => tx.query(`update resources set title = 'Physics Past Paper 2022' where id = $1`, [id]));
  const r = await as(db, u.cm, (tx) => one(tx, `select * from transition_resource($1, 'pending_review')`, [id]));
  assert.equal(r.status, 'pending_review');
  assert.equal(r.title, 'Physics Past Paper 2022');
  assert.equal(r.rejection_reason, null);
  const n = await count(db, `select count(*) n from notifications where user_id = $1 and type = 'resource_review'`, [u.cm]);
  assert.ok(n >= 2);
});

// ------------------------------------------------------------------ admin lounge
test('admins are auto-added to the Admin Lounge and can post', async () => {
  const room = await as(db, u.admin, (tx) => one(tx, `select id from admin_rooms where name = 'Admin Lounge'`));
  assert.ok(room?.id);
  await as(db, u.admin, (tx) => tx.query(`insert into admin_messages (room_id, body) values ($1, 'Review queue is clear')`, [room.id]));
  assert.equal(await as(db, u.cm, (tx) => count(tx, `select count(*) n from admin_messages`)), 1);
});

test('students cannot read, list or post to the Admin Lounge', async () => {
  const roomId = (await one(db, `select id from admin_rooms where name = 'Admin Lounge'`)).id;
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from admin_rooms`)), 0);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from admin_room_members`)), 0);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from admin_messages`)), 0);
  await rejects(as(db, null, (tx) => tx.query(`select count(*) n from admin_messages`)));
  await rejects(as(db, u.student, (tx) => tx.query(`insert into admin_messages (room_id, body) values ($1, 'hi')`, [roomId])));
  await rejects(as(db, u.student, (tx) => tx.query(`insert into admin_room_members (room_id, user_id) values ($1, $2)`, [roomId, u.student])));
  const msgId = (await one(db, `select id from admin_messages limit 1`)).id;
  await rejects(as(db, u.student, (tx) => tx.query(`select delete_admin_message($1)`, [msgId])));
});

test('a demoted admin loses Admin Lounge access', async () => {
  const tmp = await createUser(db, 'tmpadmin@example.test');
  await grantRole(db, tmp, 'administrator');
  assert.equal(await as(db, tmp, (tx) => count(tx, `select count(*) n from admin_messages`)), 1);
  await db.query(`delete from user_roles where user_id = $1 and role_id = (select id from roles where code = 'administrator')`, [tmp]);
  assert.equal(await as(db, tmp, (tx) => count(tx, `select count(*) n from admin_messages`)), 0);
});

// ------------------------------------------------------------------ discussion & moderation
const roomId = async (tx) => (await one(tx, `select id from discussion_rooms where slug = 'general'`)).id;

test('anon cannot read discussions; students can post and reply', async () => {
  await rejects(as(db, null, (tx) => tx.query(`select count(*) n from discussion_messages`)));
  const m = await as(db, u.student, async (tx) => one(tx,
    `insert into discussion_messages (room_id, body, author_id) values ($1, 'How to prepare for Statistics midterm?', $2) returning id, author_id`,
    [await roomId(tx), u.student2]));
  assert.equal(m.author_id, u.student, 'author_id is always the caller');
  await as(db, u.student2, (tx) => tx.query(`insert into discussion_replies (message_id, body) values ($1, 'Solve past papers first')`, [m.id]));
  const n = await count(db, `select count(*) n from notifications where user_id = $1 and type = 'discussion_reply'`, [u.student]);
  assert.equal(n, 1);
});

test('rate limit blocks the 6th message within 30 seconds', async () => {
  const msg = await rejects(as(db, u.student2, async (tx) => {
    const r = await roomId(tx);
    for (let i = 0; i < 6; i++) {
      await tx.query(`insert into discussion_messages (room_id, body) values ($1, $2)`, [r, `Question number ${i} about algebra`]);
    }
  }));
  assert.match(msg, /Rate limit/);
});

test('students cannot moderate', async () => {
  await rejects(as(db, u.student, (tx) => tx.query(`select moderate('mute', $1, 'spam', 60)`, [u.student2])));
});

test('moderator mutes a student: they can read but not post', async () => {
  await as(db, u.mod, (tx) => tx.query(`select moderate('mute', $1, 'Off-topic posting', 60)`, [u.student]));
  const msg = await rejects(as(db, u.student, async (tx) => tx.query(
    `insert into discussion_messages (room_id, body) values ($1, 'Am I muted?')`, [await roomId(tx)])));
  assert.match(msg, /muted|row-level security/);
  assert.ok(await as(db, u.student, (tx) => count(tx, `select count(*) n from discussion_messages`)) > 0);
  const act = await one(db, `select moderator_id, reason, expires_at, status from moderation_actions where user_id = $1 and action = 'mute'`, [u.student]);
  assert.equal(act.moderator_id, u.mod);
  assert.equal(act.status, 'active');
  assert.ok(act.expires_at);
  assert.equal(await count(db, `select count(*) n from notifications where user_id = $1 and type = 'mute'`, [u.student]), 1);
});

test('expired mute no longer blocks posting', async () => {
  await db.query(`update user_mutes set starts_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where user_id = $1`, [u.student]);
  await as(db, u.student, async (tx) => tx.query(
    `insert into discussion_messages (room_id, body) values ($1, 'Back after mute expiry')`, [await roomId(tx)]));
  await db.query(`select expire_moderation()`);
  const act = await one(db, `select status from moderation_actions where user_id = $1 and action = 'mute'`, [u.student]);
  assert.equal(act.status, 'expired');
});

test('moderators cannot moderate a Super Admin or suspend without users.manage', async () => {
  await rejects(as(db, u.mod, (tx) => tx.query(`select moderate('mute', $1, 'x', 60)`, [u.superAdmin])));
  await rejects(as(db, u.mod, (tx) => tx.query(`select moderate('suspend', $1, 'x', 60)`, [u.student2])));
});

test('deleted messages are hidden from students, visible to moderators', async () => {
  const m = await one(db, `select id from discussion_messages where author_id = $1 order by created_at desc limit 1`, [u.student]);
  await as(db, u.mod, (tx) => tx.query(`select moderate('delete_message', null, 'Duplicate question', null, $1)`, [m.id]));
  assert.equal(await as(db, u.student2, (tx) => count(tx, `select count(*) n from discussion_messages where id = $1`, [m.id])), 0);
  assert.equal(await as(db, u.mod, (tx) => count(tx, `select count(*) n from discussion_messages where id = $1`, [m.id])), 1);
});

test('students cannot edit other people\'s messages', async () => {
  const m = await one(db, `select id from discussion_messages where author_id = $1 and deleted_at is null limit 1`, [u.student]);
  await as(db, u.student2, (tx) => tx.query(`update discussion_messages set body = 'hijacked' where id = $1`, [m.id]));
  const r = await one(db, `select body from discussion_messages where id = $1`, [m.id]);
  assert.notEqual(r.body, 'hijacked');
});

// ------------------------------------------------------------------ requests
test('resource request lifecycle with notifications', async () => {
  const r = await as(db, u.student2, (tx) => one(tx,
    `insert into resource_requests (title, description, status) values ('Need OOP notes', 'Semester 2 OOP notes please', 'fulfilled')
     returning id, status, requester_id`));
  assert.equal(r.status, 'pending');
  assert.equal(r.requester_id, u.student2);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from resource_requests where id = $1`, [r.id])), 0);
  await rejects(as(db, u.student2, (tx) => tx.query(`select respond_to_request($1, 'done', 'fulfilled')`, [r.id])));
  await as(db, u.admin, (tx) => tx.query(`select respond_to_request($1, 'Working on it', 'in_progress', $2)`, [r.id, u.admin]));
  const after = await one(db, `select status, assigned_to from resource_requests where id = $1`, [r.id]);
  assert.equal(after.status, 'in_progress');
  assert.equal(after.assigned_to, u.admin);
  assert.equal(await count(db, `select count(*) n from notifications where user_id = $1 and type = 'request_update'`, [u.student2]), 1);
  // requester can no longer edit once in progress
  await as(db, u.student2, (tx) => tx.query(`update resource_requests set title = 'changed title' where id = $1`, [r.id]));
  assert.equal((await one(db, `select title from resource_requests where id = $1`, [r.id])).title, 'Need OOP notes');
});

// ------------------------------------------------------------------ announcements
test('announcement visibility: draft hidden, published visible, scheduled waits, expired hidden', async () => {
  const draft = await as(db, u.admin, (tx) => one(tx,
    `insert into announcements (title, body, category) values ('Date sheet BS 2025', 'Body', 'date_sheets') returning id`));
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from announcements where id = $1`, [draft.id])), 0);
  await as(db, u.admin, (tx) => tx.query(`update announcements set status = 'published' where id = $1`, [draft.id]));
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from announcements where id = $1`, [draft.id])), 1);
  assert.ok(await count(db, `select count(*) n from notifications where type = 'announcement'`) >= 5);

  const sched = await as(db, u.admin, (tx) => one(tx,
    `insert into announcements (title, body, category, status, publish_at) values ('Future result', 'B', 'results', 'scheduled', now() + interval '1 day') returning id`));
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from announcements where id = $1`, [sched.id])), 0);

  const exp = await as(db, u.admin, (tx) => one(tx,
    `insert into announcements (title, body, category, status, publish_at, expires_at) values ('Old notice', 'B', 'student_notices', 'published', now() - interval '2 days', now() - interval '1 day') returning id`));
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from announcements where id = $1`, [exp.id])), 0);
  await rejects(as(db, u.student, (tx) => tx.query(`insert into announcements (title, body, category) values ('Fake', 'B', 'results')`)));
});

// ------------------------------------------------------------------ notifications, settings, audit
test('students can only mark their own notifications read and cannot create them', async () => {
  await rejects(as(db, u.student, (tx) => tx.query(
    `insert into notifications (user_id, type, title) values ($1, 'system', 'fake')`, [u.student2])));
  await rejects(as(db, u.student, (tx) => tx.query(`update notifications set title = 'x' where user_id = $1`, [u.student])));
  await as(db, u.student, (tx) => tx.query(`select mark_all_notifications_read()`));
  assert.equal(await count(db, `select count(*) n from notifications where user_id = $1 and read_at is null`, [u.student]), 0);
  assert.ok(await count(db, `select count(*) n from notifications where user_id = $1 and read_at is null`, [u.student2]) > 0);
});

test('anon reads only public settings; students cannot read audit or security logs', async () => {
  const keys = await as(db, null, (tx) => tx.query(`select key from platform_settings order by key`));
  assert.ok(!keys.rows.map((r) => r.key).includes('uploads'));
  await rejects(as(db, u.student, (tx) => tx.query(`update platform_settings set value = '{}' where key = 'branding'`))
    .then(async () => {
      const b = await one(db, `select value from platform_settings where key = 'branding'`);
      if (Object.keys(b.value).length === 0) return;
      throw new Error('blocked');
    }));
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from audit_logs`)), 0);
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from security_events`)), 0);
  assert.ok(await as(db, u.superAdmin, (tx) => count(tx, `select count(*) n from audit_logs`)) > 0);
});

test('dashboard stats reflect real rows', async () => {
  const s = await as(db, u.admin, (tx) => one(tx, `select admin_dashboard_stats() s`));
  assert.equal(Number(s.s.resources_published), 1);
  assert.equal(Number(s.s.resources_pending), 1);
  assert.ok(Number(s.s.students) >= 2);
});

test('anonymous contact form works; data export returns own data', async () => {
  await as(db, null, (tx) => tx.query(
    `insert into feedback_messages (name, email, subject, message) values ('Ali', 'ali@example.test', 'Missing notes', 'Please add notes for Zoology semester 3')`));
  await rejects(as(db, null, (tx) => tx.query(`select count(*) n from feedback_messages`)));
  const e = await as(db, u.student, (tx) => one(tx, `select export_my_data() d`));
  assert.equal(e.d.profile.id, u.student);
  assert.equal(e.d.bookmarks.length, 1);
});
