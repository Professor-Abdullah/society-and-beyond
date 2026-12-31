// The SQL-Editor bundle must install the same schema as the migrations, refuse to run when any of its
// objects already exist (no duplicates / replaced functions), and be all-or-nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createDb, as, rejects } from './harness.mjs';

const bundle = readFileSync(new URL('../../supabase/setup/install.sql', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
const n = async (db, sql, p) => Number((await db.query(sql, p)).rows[0].n);

test('install.sql is up to date with supabase/migrations', () => {
  const files = readdirSync(new URL('../../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql'));
  for (const f of files) {
    const body = readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), 'utf8').trim();
    assert.ok(bundle.includes(body), `${f} changed since the bundle was built — run npm run setup:sql`);
  }
});

test('install.sql installs the full schema on an empty project and refuses a second run', async () => {
  const db = await createDb({ migrations: false });
  await db.exec(bundle);
  assert.equal(await n(db, `select count(*) n from pg_tables where schemaname = 'public'`), 49);
  assert.equal(await n(db, `select count(*) n from pg_tables where schemaname = 'public' and not rowsecurity`), 0);
  assert.equal(await n(db, `select count(*) n from public.roles`), 5);
  await assert.rejects(db.exec(bundle), /Install aborted, nothing was changed.*table\/view public\.user_roles/s);
  await db.exec('rollback');   // the SQL Editor ends the failed transaction itself; PGlite keeps one session
  assert.equal(await n(db, `select count(*) n from public.roles`), 5, 'no duplicate role rows');
  assert.equal(await n(db, `select count(*) n from pg_policies where schemaname = 'public' and tablename = 'user_roles'`), 3, 'no duplicate policies');
});

test('install.sql aborts without changes when a pre-existing, differently built role system is present', async () => {
  const db = await createDb({ migrations: false });
  // typical template objects with clashing names
  await db.exec(`create table public.profiles (id uuid primary key, username text);
                 create type public.app_role as enum ('admin', 'user');
                 create function public.has_role(_user uuid, _role public.app_role) returns boolean language sql as $$ select false $$;
                 insert into storage.buckets (id, name, public) values ('resource-originals', 'resource-originals', true);`);
  const msg = await rejects(db.exec(bundle));
  await db.exec('rollback');
  assert.match(msg, /table\/view public\.profiles/);
  assert.match(msg, /function public\.has_role/);
  assert.match(msg, /storage bucket resource-originals/);
  assert.equal(await n(db, `select count(*) n from pg_tables where schemaname = 'public'`), 1, 'only the pre-existing table remains');
  assert.equal(await n(db, `select count(*) n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public'`), 1);
});

test('your situation: account registered before install → install → backfill → bootstrap → Super Admin', async () => {
  const db = await createDb({ migrations: false });
  // account created while the schema did not exist (no profile trigger yet), email confirmed
  const owner = (await db.query(`insert into auth.users (email, raw_user_meta_data) values ('owner@example.test', '{"full_name":"Owner"}') returning id`)).rows[0].id;
  const other = (await db.query(`insert into auth.users (email) values ('other@example.test') returning id`)).rows[0].id;
  await db.exec(bundle);

  // migration 0015 repairs pre-existing accounts during install: no manual backfill needed
  assert.equal(Number((await db.query(`select count(*) n from public.profiles`)).rows[0].n), 2);
  assert.equal(Number((await db.query(`select public.backfill_profiles() n`)).rows[0].n), 0, 'backfill is idempotent');
  const msg = (await db.query(`select public.bootstrap_super_admin('owner@example.test') m`)).rows[0].m;
  assert.match(msg, /Super Admin granted/);

  const roles = async (id) => (await db.query(`select r.code from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = $1 order by r.rank desc`, [id])).rows.map((r) => r.code);
  assert.deepEqual(await roles(owner), ['super_admin', 'student']);
  assert.deepEqual(await roles(other), ['student'], 'backfill never grants staff roles');
  // the other (ordinary) user cannot promote themselves
  await rejects(as(db, other, (tx) => tx.query(`insert into public.user_roles (user_id, role_id) select $1, id from public.roles where code = 'super_admin'`, [other])));
  await rejects(as(db, other, (tx) => tx.query(`select public.bootstrap_super_admin('other@example.test')`)));
  assert.deepEqual(await roles(other), ['student']);
});

test('the SQL shown in the README runs against the real schema', async () => {
  const db = await createDb({ migrations: false });
  await db.exec(bundle);
  await db.query(`insert into auth.users (email) values ('owner@example.com')`);   // trigger creates profile
  const blocks = [...readme.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 2, 'README contains the verification and bootstrap SQL');
  for (const sql of blocks) await db.exec(sql);
  assert.equal(Number((await db.query(`select count(*) n from public.user_roles ur join public.roles r on r.id = ur.role_id where r.code = 'super_admin'`)).rows[0].n), 1);
});
