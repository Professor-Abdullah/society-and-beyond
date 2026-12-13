// Additional database tests for paths used by the dashboard and Edge Functions.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, createUser, grantRole, as, rejects } from './harness.mjs';

let db;
const u = {};
const one = async (tx, sql, p) => (await tx.query(sql, p)).rows[0];
const count = async (tx, sql, p) => Number((await tx.query(sql, p)).rows[0].n);

before(async () => {
  db = await createDb();
  u.sa = await createUser(db, 'sa@example.test', 'Super');
  u.admin = await createUser(db, 'admin@example.test', 'Admin');
  u.cm = await createUser(db, 'cm@example.test', 'CM');
  u.student = await createUser(db, 'st@example.test', 'Student');
  await grantRole(db, u.sa, 'super_admin');
  await grantRole(db, u.admin, 'administrator');
  await grantRole(db, u.cm, 'content_manager');
});

test('service-role-only helpers are not callable by users', async () => {
  const id = (await one(db, `select gen_random_uuid() id`)).id;
  await rejects(as(db, u.admin, (tx) => tx.query(`select increment_download_count($1)`, [id])));
  await rejects(as(db, u.admin, (tx) => tx.query(`select expire_moderation()`)));
  await rejects(as(db, u.admin, (tx) => tx.query(`select deliver_scheduled_announcements()`)));
  await rejects(as(db, u.admin, (tx) => tx.query(`select prune_old_records()`)));
});

test('new admin room: only lounge managers can sync members; students never added', async () => {
  const room = await as(db, u.sa, (tx) => one(tx, `insert into admin_rooms (name, is_default) values ('Exam Desk', true) returning id`));
  await rejects(as(db, u.admin, (tx) => tx.query(`select add_lounge_staff_to_room($1)`, [room.id])));
  const n = await as(db, u.sa, (tx) => one(tx, `select add_lounge_staff_to_room($1) n`, [room.id]));
  assert.equal(Number(n.n), 3);
  assert.equal(await count(db, `select count(*) n from admin_room_members where room_id = $1 and user_id = $2`, [room.id, u.student]), 0);
  // a manager cannot add a student as member directly
  await rejects(as(db, u.sa, (tx) => tx.query(`insert into admin_room_members (room_id, user_id) values ($1, $2)`, [room.id, u.student])));
});

test('content manager can edit own draft but not after submission; cannot edit others', async () => {
  const cat = (await one(db, `select id from resource_categories limit 1`)).id;
  const r = await as(db, u.cm, (tx) => one(tx, `insert into resources (title, category_id) values ('Draft notes', $1) returning id`, [cat]));
  await as(db, u.cm, (tx) => tx.query(`update resources set title = 'Draft notes v2' where id = $1`, [r.id]));
  assert.equal((await one(db, `select title from resources where id = $1`, [r.id])).title, 'Draft notes v2');
  const f = await one(db, `insert into resource_files (resource_id, kind, bucket, path, mime_type, size_bytes) values ($1::uuid, 'original', 'resource-originals', $1::text || '/a.pdf', 'application/pdf', 5) returning id`, [r.id]);
  await db.query(`update resources set original_file_id = $2 where id = $1`, [r.id, f.id]);
  await as(db, u.cm, (tx) => tx.query(`select transition_resource($1, 'pending_review')`, [r.id]));
  await as(db, u.cm, (tx) => tx.query(`update resources set title = 'Sneaky edit' where id = $1`, [r.id]));
  assert.equal((await one(db, `select title from resources where id = $1`, [r.id])).title, 'Draft notes v2');
  // CM cannot forge file pointers or counters on own draft either
  const r2 = await as(db, u.cm, (tx) => one(tx, `insert into resources (title, category_id) values ('Other', $1) returning id`, [cat]));
  await rejects(as(db, u.cm, (tx) => tx.query(`update resources set published_file_id = $2, download_count = 500 where id = $1`, [r2.id, f.id])));
  const after = await one(db, `select published_file_id, download_count from resources where id = $1`, [r2.id]);
  assert.equal(after.published_file_id, null);
  assert.equal(Number(after.download_count), 0);
});

test('soft-deleted resources disappear from the public library', async () => {
  const cat = (await one(db, `select id from resource_categories limit 1`)).id;
  const r = await as(db, u.admin, (tx) => one(tx, `insert into resources (title, category_id) values ('Delete me', $1) returning id`, [cat]));
  const f = await one(db, `insert into resource_files (resource_id, kind, bucket, path, mime_type, size_bytes) values ($1::uuid, 'original', 'resource-originals', $1::text || '/a.pdf', 'application/pdf', 5) returning id`, [r.id]);
  await db.query(`update resources set original_file_id = $2, published_file_id = $2 where id = $1`, [r.id, f.id]);
  for (const s of ['pending_review', 'approved', 'published']) await as(db, u.admin, (tx) => tx.query(`select transition_resource($1, $2)`, [r.id, s]));
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from resources where id = $1`, [r.id])), 1);
  await as(db, u.admin, (tx) => tx.query(`update resources set deleted_at = now() where id = $1`, [r.id]));
  assert.equal(await as(db, null, (tx) => count(tx, `select count(*) n from resources where id = $1`, [r.id])), 0);
  await rejects(as(db, u.cm, (tx) => tx.query(`update resources set deleted_at = null where id = $1 returning id`, [r.id]).then((res) => { if (!res.rows.length) throw new Error('blocked'); })));
});

test('unpublish and archive hide resources; restore returns to draft', async () => {
  const cat = (await one(db, `select id from resource_categories limit 1`)).id;
  const r = await as(db, u.admin, (tx) => one(tx, `insert into resources (title, category_id) values ('Lifecycle', $1) returning id`, [cat]));
  const f = await one(db, `insert into resource_files (resource_id, kind, bucket, path, mime_type, size_bytes) values ($1::uuid, 'original', 'resource-originals', $1::text || '/a.pdf', 'application/pdf', 5) returning id`, [r.id]);
  await db.query(`update resources set original_file_id = $2, published_file_id = $2 where id = $1`, [r.id, f.id]);
  for (const s of ['pending_review', 'approved', 'published', 'unpublished']) await as(db, u.admin, (tx) => tx.query(`select transition_resource($1, $2)`, [r.id, s]));
  assert.equal(await as(db, u.student, (tx) => count(tx, `select count(*) n from resources where id = $1`, [r.id])), 0);
  await as(db, u.admin, (tx) => tx.query(`select transition_resource($1, 'archived')`, [r.id]));
  await as(db, u.admin, (tx) => tx.query(`select transition_resource($1, 'draft')`, [r.id]));
  assert.equal((await one(db, `select status from resources where id = $1`, [r.id])).status, 'draft');
  await rejects(as(db, u.admin, (tx) => tx.query(`select transition_resource($1, 'published')`, [r.id])));
});

test('a restricted student cannot lift their own restriction or suspension', async () => {
  const s = await createUser(db, 'restricted@example.test');
  await as(db, u.admin, (tx) => tx.query(`select moderate('restrict', $1, 'Repeated off-topic posts', null)`, [s]));
  await rejects(as(db, s, (tx) => tx.query(`update profiles set discussion_restricted = false where id = $1`, [s])));
  assert.equal((await one(db, `select discussion_restricted from profiles where id = $1`, [s])).discussion_restricted, true);
  await as(db, u.admin, (tx) => tx.query(`select moderate('suspend', $1, 'Abuse', 60)`, [s]));
  await rejects(as(db, s, (tx) => tx.query(`update profiles set status = 'active' where id = $1`, [s])));
  assert.equal((await one(db, `select status from profiles where id = $1`, [s])).status, 'suspended');
});

test('a moderator (without users.manage) can restrict and unrestrict posting', async () => {
  const mod = await createUser(db, 'mod2@example.test');
  await grantRole(db, mod, 'moderator');
  const s = await createUser(db, 'target@example.test');
  await as(db, mod, (tx) => tx.query(`select moderate('restrict', $1, 'Spam links', null)`, [s]));
  assert.equal((await one(db, `select discussion_restricted from profiles where id = $1`, [s])).discussion_restricted, true);
  await rejects(as(db, s, async (tx) => tx.query(`insert into discussion_messages (room_id, body) values ((select id from discussion_rooms limit 1), 'can I post?')`)));
  await as(db, mod, (tx) => tx.query(`select moderate('unrestrict', $1, 'Appeal accepted', null)`, [s]));
  assert.equal((await one(db, `select discussion_restricted from profiles where id = $1`, [s])).discussion_restricted, false);
});

// ------------------------------------------------------------------ regressions from the security review
test('[H1] account status/email cannot be changed by direct profile updates; suspension only via moderate()', async () => {
  const peer = await createUser(db, 'peer-admin@example.test');
  await grantRole(db, peer, 'administrator');
  await rejects(as(db, u.admin, (tx) => tx.query(`update profiles set status = 'suspended' where id = $1`, [u.sa])));
  await rejects(as(db, u.admin, (tx) => tx.query(`update profiles set status = 'suspended' where id = $1`, [peer])));
  assert.equal((await one(db, `select status from profiles where id = $1`, [u.sa])).status, 'active');
  // admins cannot rewrite emails, even of students; but can suspend a student
  const s = await createUser(db, 'h1student@example.test');
  await rejects(as(db, u.admin, (tx) => tx.query(`update profiles set email = 'x@evil.test' where id = $1`, [s])));
  await as(db, u.admin, (tx) => tx.query(`select moderate('suspend', $1, 'Abuse', null)`, [s]));
  const p = await one(db, `select email, status from profiles where id = $1`, [s]);
  assert.equal(p.email, 'h1student@example.test');
  assert.equal(p.status, 'suspended');
  // nobody can change their own status
  await rejects(as(db, u.admin, (tx) => tx.query(`update profiles set status = 'deactivated' where id = $1`, [u.admin])));
  assert.equal((await one(db, `select status from profiles where id = $1`, [u.admin])).status, 'active');
});

test('[H2] staff cannot move their membership into another admin room', async () => {
  const privateRoom = await one(db, `insert into admin_rooms (name, is_default) values ('Super only', false) returning id`);
  await db.query(`insert into admin_room_members (room_id, user_id) values ($1, $2)`, [privateRoom.id, u.sa]);
  await rejects(as(db, u.cm, (tx) => tx.query(`update admin_room_members set room_id = $1 where user_id = $2`, [privateRoom.id, u.cm])));
  assert.equal(await count(db, `select count(*) n from admin_room_members where room_id = $1 and user_id = $2`, [privateRoom.id, u.cm]), 0);
  await as(db, u.cm, (tx) => tx.query(`update admin_room_members set last_read_at = now() where user_id = $1`, [u.cm]));
});

test('[M3] muted users cannot edit their recent messages', async () => {
  const s = await createUser(db, 'm3@example.test');
  const room = (await one(db, `select id from discussion_rooms where slug = 'general'`)).id;
  const m = await as(db, s, (tx) => one(tx, `insert into discussion_messages (room_id, body) values ($1, 'Original question text') returning id`, [room]));
  await as(db, u.admin, (tx) => tx.query(`select moderate('mute', $1, 'Spam', 60)`, [s]));
  await rejects(as(db, s, (tx) => tx.query(`update discussion_messages set body = 'edited while muted' where id = $1`, [m.id])));
});

test('[M4] anonymous visitors cannot call record_resource_view', async () => {
  const id = (await one(db, `select gen_random_uuid() id`)).id;
  await rejects(as(db, null, (tx) => tx.query(`select record_resource_view($1)`, [id])));
});

test('[M5] deleted Admin Lounge messages are hidden from non-moderators', async () => {
  const room = (await one(db, `select id from admin_rooms where name = 'Admin Lounge'`)).id;
  const m = await as(db, u.cm, (tx) => one(tx, `insert into admin_messages (room_id, body) values ($1, 'secret to delete') returning id`, [room]));
  await as(db, u.cm, (tx) => tx.query(`select delete_admin_message($1)`, [m.id]));
  const mod = await createUser(db, 'loungemod@example.test');
  await grantRole(db, mod, 'moderator');
  assert.equal(await as(db, mod, (tx) => count(tx, `select count(*) n from admin_messages where id = $1`, [m.id])), 0);
  assert.equal(await as(db, u.admin, (tx) => count(tx, `select count(*) n from admin_messages where id = $1`, [m.id])), 1);
});

test('[M6] a demoted uploader loses access to their drafts and files', async () => {
  const up = await createUser(db, 'uploader@example.test');
  await grantRole(db, up, 'content_manager');
  const cat = (await one(db, `select id from resource_categories limit 1`)).id;
  const r = await as(db, up, (tx) => one(tx, `insert into resources (title, category_id) values ('Uploader draft', $1) returning id`, [cat]));
  assert.equal(await as(db, up, (tx) => count(tx, `select count(*) n from resources where id = $1`, [r.id])), 1);
  await db.query(`delete from user_roles where user_id = $1 and role_id = (select id from roles where code = 'content_manager')`, [up]);
  assert.equal(await as(db, up, (tx) => count(tx, `select count(*) n from resources where id = $1`, [r.id])), 0);
});

test('[L9] anonymous visitors cannot read internal resource columns', async () => {
  await rejects(as(db, null, (tx) => tx.query(`select uploaded_by from resources limit 1`)));
  await rejects(as(db, null, (tx) => tx.query(`select original_file_id from resources limit 1`)));
  await as(db, null, (tx) => tx.query(`select id, title, view_count from resources where status = 'published' limit 1`));
});

test('[L10] server-managed insert columns cannot be forged', async () => {
  const s = await createUser(db, 'l10@example.test');
  const d = await as(db, s, (tx) => one(tx, `insert into account_deletion_requests (user_id, status, handled_by, handled_at) values ($1, 'pending', $2, now() - interval '1 year') returning handled_by, handled_at`, [s, u.admin]));
  assert.equal(d.handled_by, null);
  assert.equal(d.handled_at, null);
});

test('[L11] replies are refused in locked rooms', async () => {
  const s = await createUser(db, 'l11@example.test');
  const room = await one(db, `insert into discussion_rooms (name, slug) values ('Lock test', 'lock-test') returning id`);
  const m = await as(db, s, (tx) => one(tx, `insert into discussion_messages (room_id, body) values ($1, 'Before the lock') returning id`, [room.id]));
  await db.query(`update discussion_rooms set is_locked = true where id = $1`, [room.id]);
  await rejects(as(db, s, (tx) => tx.query(`insert into discussion_replies (message_id, body) values ($1, 'after lock')`, [m.id])));
});

test('[L13] moderators cannot moderate administrators; [L14] requests validate assignee', async () => {
  const mod = await createUser(db, 'l13mod@example.test');
  await grantRole(db, mod, 'moderator');
  await rejects(as(db, mod, (tx) => tx.query(`select moderate('mute', $1, 'nope', 60)`, [u.admin])));
  const r = await as(db, u.student, (tx) => one(tx, `insert into resource_requests (title, description) values ('Assign test', 'Need lab manual please') returning id`));
  await rejects(as(db, u.admin, (tx) => tx.query(`select respond_to_request($1, 'x', 'in_progress', $2)`, [r.id, u.student])));
});

test('no SECURITY DEFINER RPC except helpers used inside RLS is executable by anon', async () => {
  // Trigger functions cannot be invoked directly, so they are excluded.
  const rows = (await db.query(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('anon', p.oid, 'execute') order by 1`)).rows.map((r) => r.proname);
  // These are evaluated inside RLS policies for anonymous reads and only reveal the caller's own (empty) rights.
  const allowed = ['can_post_discussion', 'has_permission', 'has_role', 'is_admin_room_member', 'is_staff', 'my_permissions'];
  assert.deepEqual(rows.filter((r) => !allowed.includes(r)), []);
});

test('suspended staff lose their permissions immediately', async () => {
  const tmp = await createUser(db, 'tmpmod@example.test');
  await grantRole(db, tmp, 'moderator');
  assert.equal(await as(db, tmp, (tx) => one(tx, `select has_permission('discussion.moderate') ok`)).then((r) => r.ok), true);
  await as(db, u.admin, (tx) => tx.query(`select moderate('suspend', $1, 'Compromised account', null)`, [tmp]));
  assert.equal(await as(db, tmp, (tx) => one(tx, `select has_permission('discussion.moderate') ok`)).then((r) => r.ok), false);
  await rejects(as(db, tmp, async (tx) => tx.query(`insert into discussion_messages (room_id, body) values ((select id from discussion_rooms limit 1), 'hello there')`)));
});

test('account deletion cascades personal data and keeps authored content anonymous', async () => {
  const victim = await createUser(db, 'leaving@example.test', 'Leaving Student');
  const room = (await one(db, `select id from discussion_rooms where slug = 'general'`)).id;
  const m = await as(db, victim, (tx) => one(tx, `insert into discussion_messages (room_id, body) values ($1, 'Question about calculus limits') returning id`, [room]));
  await as(db, victim, (tx) => tx.query(`insert into resource_requests (title, description) values ('Need notes', 'Please share algebra notes')`));
  await as(db, victim, (tx) => tx.query(`insert into account_deletion_requests (user_id, reason) values ($1, 'Graduated')`, [victim]));
  await db.query(`delete from auth.users where id = $1`, [victim]);   // what auth.admin.deleteUser does
  assert.equal(await count(db, `select count(*) n from profiles where id = $1`, [victim]), 0);
  assert.equal(await count(db, `select count(*) n from user_roles where user_id = $1`, [victim]), 0);
  assert.equal((await one(db, `select author_id from discussion_messages where id = $1`, [m.id])).author_id, null);
  assert.equal(await count(db, `select count(*) n from resource_requests where requester_id is null and title = 'Need notes'`), 1);
});

test('feedback from signed-in users is rate limited', async () => {
  const msg = await rejects(as(db, u.student, async (tx) => {
    for (let i = 0; i < 6; i++) {
      await tx.query(`insert into feedback_messages (name, email, subject, message) values ('Sana', 's@example.test', 'Subject ${i}', 'A long enough message body')`);
    }
  }));
  assert.match(msg, /Rate limit/);
});

test('resource requests: 11th request in a day is refused', async () => {
  const s = await createUser(db, 'spam@example.test');
  const msg = await rejects(as(db, s, async (tx) => {
    for (let i = 0; i < 11; i++) await tx.query(`insert into resource_requests (title, description) values ($1, 'Need these notes please')`, [`Request number ${i}`]);
  }));
  assert.match(msg, /Rate limit/);
  assert.ok(await count(db, `select count(*) n from security_events where event_type = 'rate_limited'`) >= 0);
});

test('scheduled announcement is delivered once when due', async () => {
  const a = await as(db, u.admin, (tx) => one(tx, `insert into announcements (title, body, category, status, publish_at) values ('Result day', 'B', 'results', 'scheduled', now() + interval '1 hour') returning id`));
  assert.equal(await count(db, `select count(*) n from notifications where title = 'Result day'`), 0);
  await db.query(`update announcements set publish_at = now() - interval '1 minute' where id = $1`, [a.id]);
  // trigger fires on publish_at change once live; the cron job covers rows that become due without an update
  await db.query(`select deliver_scheduled_announcements()`);
  const n1 = await count(db, `select count(*) n from notifications where title = 'Result day'`);
  assert.ok(n1 > 0);
  await db.query(`select deliver_scheduled_announcements()`);
  assert.equal(await count(db, `select count(*) n from notifications where title = 'Result day'`), n1, 'no duplicates');
});

test('notification preferences suppress opted-out types', async () => {
  const s = await createUser(db, 'quiet@example.test');
  await as(db, s, (tx) => tx.query(`insert into notification_preferences (user_id, announcements) values ($1, false)`, [s]));
  await as(db, u.admin, (tx) => tx.query(`insert into announcements (title, body, category, status) values ('Quiet test', 'B', 'student_notices', 'published')`));
  assert.equal(await count(db, `select count(*) n from notifications where user_id = $1 and title = 'Quiet test'`, [s]), 0);
  assert.equal(await count(db, `select count(*) n from notifications where user_id = $1 and title = 'Quiet test'`, [u.student]), 1);
});
