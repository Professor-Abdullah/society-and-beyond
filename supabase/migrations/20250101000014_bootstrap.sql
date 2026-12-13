-- First Super Admin bootstrap.
--
-- Run ONCE from the Supabase SQL Editor (which connects as the database owner):
--     select public.bootstrap_super_admin('owner@example.com');
--
-- Safety properties:
--   * Not callable through the API: EXECUTE is revoked from PUBLIC, anon, authenticated and service_role,
--     so no registered user (or leaked anon/service key) can invoke it over PostgREST.
--   * Works only while NO Super Admin exists. After that, roles are granted in Admin Management,
--     where the guard_user_roles trigger and RLS apply.
--   * The account must already exist AND have a confirmed email address.
--   * Raises a clear error instead of silently doing nothing (e.g. on a typo in the email).
--   * Writes an audit log entry.
create or replace function public.bootstrap_super_admin(p_email text) returns text
language plpgsql security invoker set search_path = public as $$
declare
  v_user auth.users%rowtype;
  v_role uuid;
begin
  if auth.uid() is not null then
    raise exception 'bootstrap_super_admin must be run from the SQL Editor, not through the API' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where r.code = 'super_admin') then
    raise exception 'A Super Admin already exists. Grant further roles from Dashboard → Admin Management.' using errcode = 'P0001';
  end if;

  select * into v_user from auth.users where lower(email) = lower(trim(p_email));
  if not found then
    raise exception 'No registered account with email %. Register on the website first.', p_email using errcode = 'P0002';
  end if;
  if v_user.email_confirmed_at is null then
    raise exception 'The account % has not confirmed its email yet. Open the confirmation link first.', p_email using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles where id = v_user.id) then
    raise exception 'Profile for % is missing. Was the account created before the migrations were applied? See docs/FIRST_SUPER_ADMIN.md (troubleshooting).', p_email using errcode = 'P0001';
  end if;

  select id into v_role from public.roles where code = 'super_admin';
  insert into public.user_roles (user_id, role_id) values (v_user.id, v_role) on conflict do nothing;
  update public.profiles set status = 'active', suspended_until = null where id = v_user.id;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (v_user.id, 'bootstrap.super_admin', 'profile', v_user.id, jsonb_build_object('email', v_user.email));
  return format('Super Admin granted to %s (%s). Sign out and sign in again.', v_user.email, v_user.id);
end $$;

revoke all on function public.bootstrap_super_admin(text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.bootstrap_super_admin(text) from service_role';
  end if;
end $$;

-- Repairs accounts that signed up BEFORE the migrations were installed (no profile / no student role).
-- Also owner-only. Safe to run repeatedly.
create or replace function public.backfill_profiles() returns int
language plpgsql security invoker set search_path = public as $$
declare n int;
begin
  if auth.uid() is not null then
    raise exception 'backfill_profiles must be run from the SQL Editor' using errcode = '42501';
  end if;
  insert into public.profiles (id, email, full_name)
  select u.id, u.email, left(coalesce(u.raw_user_meta_data->>'full_name', ''), 120)
  from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id);
  get diagnostics n = row_count;
  insert into public.user_roles (user_id, role_id)
  select p.id, r.id from public.profiles p cross join public.roles r
  where r.code = 'student' and not exists (select 1 from public.user_roles ur where ur.user_id = p.id)
  on conflict do nothing;
  return n;
end $$;

revoke all on function public.backfill_profiles() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.backfill_profiles() from service_role';
  end if;
end $$;
