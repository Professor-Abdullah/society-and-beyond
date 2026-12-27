-- Incremental, additive migration: persistent quota for Google college verification + Place ID storage.
-- Safe to re-run. Apply with the Supabase SQL editor / CLI by someone with admin access.
alter table public.colleges add column if not exists google_place_id text;
create unique index if not exists colleges_google_place_id_key on public.colleges(google_place_id) where google_place_id is not null;

create table if not exists public.college_verification_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists college_verification_usage_user_idx on public.college_verification_usage(user_id, created_at desc);
create index if not exists college_verification_usage_day_idx on public.college_verification_usage(created_at desc);
alter table public.college_verification_usage enable row level security;  -- no policies: only the function below can write

-- Atomically reserves one Google request: 5 per user and 100 platform-wide per rolling day.
create or replace function public.reserve_college_verification() returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n_user int; n_all int;
begin
  if uid is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('college_verification'));
  select count(*) into n_user from public.college_verification_usage where user_id = uid and created_at > now() - interval '1 day';
  if n_user >= 5 then return 'user_limit'; end if;
  select count(*) into n_all from public.college_verification_usage where created_at > now() - interval '1 day';
  if n_all >= 100 then return 'global_limit'; end if;
  insert into public.college_verification_usage(user_id) values (uid);
  return 'ok';
end $$;
revoke all on function public.reserve_college_verification() from public, anon;
grant execute on function public.reserve_college_verification() to authenticated;
