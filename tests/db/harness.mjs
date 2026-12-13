// Boots an in-process Postgres (PGlite), emulates the parts of Supabase the migrations rely on
// (auth.users, auth.uid(), storage schema, API roles and default grants) and applies every migration.
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SUPABASE_STUB = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  email_confirmed_at timestamptz default now(),
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub', '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role'
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;

create schema storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text, owner uuid, created_at timestamptz default now()
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on all tables in schema storage to anon, authenticated, service_role;
grant execute on all functions in schema storage to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
`;

// Older Supabase projects auto-granted every new public table/function to the API roles.
// Newer projects (like the production project) do NOT. Tests default to the strict behaviour.
const LEGACY_DEFAULT_GRANTS = `
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

export async function createDb({ migrations = true, legacyGrants = false, upTo = null } = {}) {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  if (legacyGrants) await db.exec(LEGACY_DEFAULT_GRANTS);
  if (!migrations) return db;
  const dir = join(root, 'supabase', 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().filter((f) => !upTo || f.slice(0, 14) <= upTo)) {
    try {
      await db.exec(readFileSync(join(dir, file), 'utf8'));
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${err.message}`);
    }
  }
  return db;
}

/** Creates an auth user (fires handle_new_user) and returns its id. */
export async function createUser(db, email, fullName = 'Test User') {
  const { rows } = await db.query(
    `insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
    [email, JSON.stringify({ full_name: fullName })],
  );
  return rows[0].id;
}

/** Grants a role as the database owner (equivalent to the documented Super Admin bootstrap SQL). */
export async function grantRole(db, userId, roleCode) {
  await db.query(
    `insert into public.user_roles (user_id, role_id) select $1, id from public.roles where code = $2 on conflict do nothing`,
    [userId, roleCode],
  );
}

/**
 * Runs fn inside a transaction as the given API role and user, exactly like PostgREST does
 * (SET LOCAL ROLE + request.jwt.claims). userId null = anonymous visitor.
 */
export async function as(db, userId, fn) {
  const role = userId ? 'authenticated' : 'anon';
  const claims = JSON.stringify(userId ? { sub: userId, role } : { role });
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
}

/** Asserts that fn rejects; returns the error message. */
export async function rejects(promise) {
  try {
    await promise;
  } catch (err) {
    return err.message;
  }
  throw new Error('Expected the operation to be rejected, but it succeeded');
}
