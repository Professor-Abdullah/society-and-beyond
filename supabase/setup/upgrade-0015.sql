-- S&B upgrade bundle: migrations 20250101000015, 20250101000016, 20250101000017, 20250101000018
-- For projects installed from an earlier install.sql (migrations 0001-0014).
-- Paste into Supabase Dashboard -> SQL Editor and Run. Idempotent: safe to run more than once.
-- Adds privileges, functions and additive tables only. It deletes no data and keeps every existing
-- role assignment (it only adds a profile + student role to accounts that have none).
begin;
do $$ begin
  if to_regclass('public.user_roles') is null or to_regprocedure('public.bootstrap_super_admin(text)') is null then
    raise exception 'Prerequisite missing: install the base schema first (supabase/setup/install.sql). Nothing was changed.';
  end if;
end $$;
-- Platform-wide authentication / authorization reliability.
--
-- Problem: newer Supabase projects no longer grant table privileges to the API roles automatically.
-- Every API call then fails with "42501 permission denied for table …" before RLS is even evaluated
-- (observed on the production project for anon and authenticated, for every user and role).
--
-- Fix: privileges are declared explicitly here, least-privilege, independent of project defaults.
-- RLS policies remain the row-level authority; these grants only decide which operations reach RLS.
-- The migration is idempotent (safe to re-run) and changes no data except creating missing
-- profiles / student roles for accounts that lack them.

-- ============================================================================ 1. table privileges
-- Start from a clean slate for the API roles so projects with legacy "grant all" defaults
-- end up with exactly the same privileges as projects without defaults.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;

-- Edge Functions (service role, server-side only) operate on every table.
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ---------------------------------------------------------------- public read (visitors + users)
grant select on public.education_levels, public.boards, public.universities, public.colleges, public.degree_programs,
                public.departments, public.semesters, public.subjects, public.academic_years, public.resource_categories,
                public.announcements, public.announcement_attachments, public.platform_settings
  to anon, authenticated;

-- anonymous visitors: public columns of resources only (no uploader / reviewer / file pointers)
grant select (id, slug, title, description, keywords, education_level_id, board_id, university_id, college_id,
              degree_program_id, department_id, semester_id, subject_id, category_id, academic_year_id, status,
              published_at, file_format, file_size_bytes, view_count, download_count, search_vector, deleted_at, created_at)
  on public.resources to anon;
grant insert on public.feedback_messages to anon;          -- contact form (validated + throttled by triggers)

-- ---------------------------------------------------------------- academic structure (writes need academic.manage via RLS)
grant insert, update, delete on public.education_levels, public.boards, public.universities, public.colleges,
                public.degree_programs, public.departments, public.semesters, public.subjects, public.academic_years,
                public.resource_categories
  to authenticated;

-- ---------------------------------------------------------------- identity
grant select on public.roles, public.permissions, public.role_permissions to authenticated;
grant insert, delete on public.role_permissions to authenticated;          -- RLS: roles.manage
grant select, insert, delete on public.user_roles to authenticated;        -- RLS: roles.manage; trigger blocks self-change
grant select on public.profiles to authenticated;                          -- RLS: own row or users.view
-- Descriptive fields only. status / suspended_until / discussion_restricted / email / last_seen_at
-- change exclusively through moderate(), touch_last_seen() and auth.users.
grant update (full_name, avatar_url, education_level_id, board_id, university_id, college_id,
              degree_program_id, department_id, semester_id)
  on public.profiles to authenticated;
grant select on public.public_profiles to authenticated;

-- ---------------------------------------------------------------- library
grant select, insert on public.resources to authenticated;                 -- insert sanitized by trigger
grant update (title, description, keywords, education_level_id, board_id, university_id, college_id, degree_program_id,
              department_id, semester_id, subject_id, category_id, academic_year_id, deleted_at)
  on public.resources to authenticated;                                    -- status only via transition_resource()
grant select on public.resource_files, public.resource_versions, public.resource_approvals,
                public.resource_views, public.resource_downloads
  to authenticated;
grant select, insert, delete on public.resource_bookmarks to authenticated;
grant select, insert on public.resource_reports to authenticated;
grant update (status, handled_at, handled_by, resolution_note) on public.resource_reports to authenticated;

-- ---------------------------------------------------------------- watermark
grant select, insert, update, delete on public.watermark_presets to authenticated;
grant select on public.watermark_jobs, public.document_processing_logs to authenticated;

-- ---------------------------------------------------------------- discussion
grant select, insert, update on public.discussion_rooms to authenticated;
grant select, insert on public.discussion_messages to authenticated;
grant update (body) on public.discussion_messages to authenticated;         -- author, 15 min, not muted (trigger)
grant select, insert on public.discussion_replies to authenticated;
grant select, insert, update on public.discussion_reads to authenticated;   -- own rows (RLS); upsert
grant select, insert on public.message_reports to authenticated;
grant select on public.user_mutes, public.moderation_actions to authenticated;

-- ---------------------------------------------------------------- admin lounge (RLS: admin_lounge.access + membership)
grant select, insert, update on public.admin_rooms to authenticated;
grant select, insert, delete on public.admin_room_members to authenticated;
grant update (last_read_at) on public.admin_room_members to authenticated;
grant select, insert on public.admin_messages to authenticated;

-- ---------------------------------------------------------------- support
grant select, insert on public.resource_requests to authenticated;
grant update (title, description, request_type, education_level_id, department_id, semester_id, subject_id, attachment_path)
  on public.resource_requests to authenticated;                            -- requester, while pending (trigger)
grant select, insert on public.resource_request_responses to authenticated;
grant select, insert on public.feedback_messages to authenticated;
grant update (status) on public.feedback_messages to authenticated;        -- RLS: feedback.manage

-- ---------------------------------------------------------------- updates
grant insert, update on public.announcements to authenticated;             -- RLS: announcements.manage
grant insert, delete on public.announcement_attachments to authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update on public.notification_preferences to authenticated;

-- ---------------------------------------------------------------- system
grant select on public.audit_logs, public.security_events to authenticated;  -- RLS: audit.view / security.view
grant update (value) on public.platform_settings to authenticated;           -- RLS: settings.manage
grant select, insert on public.account_deletion_requests to authenticated;
grant update (status, handled_at, handled_by) on public.account_deletion_requests to authenticated;
-- rate_limit_hits: no API access at all.

-- Future tables are not exposed until a migration grants them explicitly.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- ============================================================================ 2. function privileges
-- RLS policies call these as the querying role, so the API roles need EXECUTE. They only report
-- the caller's own rights (or evaluate a row) and never return other users' data.
grant execute on function public.has_permission(text), public.has_role(text), public.is_staff(),
                          public.my_permissions(), public.is_admin_room_member(uuid), public.can_post_discussion(),
                          public.announcement_is_live(public.announcements)
  to anon, authenticated;

-- ============================================================================ 3. registration: idempotent
-- Runs for every new auth user. Safe against duplicate events / retries (ON CONFLICT) and never grants
-- anything but the student role. Client metadata is used for the display name only.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, left(coalesce(new.raw_user_meta_data->>'full_name', ''), 120))
  on conflict (id) do nothing;
  insert into public.user_roles (user_id, role_id)
  select new.id, r.id from public.roles r where r.code = 'student'
  on conflict do nothing;
  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Keep profiles.email in sync when a user confirms an email change.
create or replace function public.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end $$;
revoke all on function public.handle_user_email_change() from public, anon, authenticated;
drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- Role guard: unchanged rules, plus ONE narrow exception so an account without any role can receive
-- its default student role during self-healing (get_my_access). It can never grant any other role.
create or replace function public.guard_user_roles() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare target_role text;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  select code into target_role from public.roles where id = coalesce(new.role_id, old.role_id);
  if tg_op = 'INSERT' and target_role = 'student' and new.user_id = auth.uid()
     and not exists (select 1 from public.user_roles where user_id = new.user_id) then
    new.granted_by := null;
    return new;
  end if;
  if coalesce(new.user_id, old.user_id) = auth.uid() then
    raise exception 'You cannot change your own roles' using errcode = '42501';
  end if;
  if target_role = 'super_admin' and not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can grant or revoke Super Admin' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then new.granted_by := auth.uid(); end if;
  return coalesce(new, old);
end $$;

-- ============================================================================ 4. one access-resolution RPC
-- The single source the frontend uses after login / refresh / token refresh:
--   { user_id, profile, roles[], permissions[], is_staff }
-- * Only ever returns the caller's own data (auth.uid()).
-- * Self-heals accounts that missed the registration trigger (e.g. created before the schema existed):
--   creates the caller's profile from auth.users and the default student role — nothing more.
-- * Suspended / deactivated accounts get their roles listed but no permissions (has_permission requires active).
create or replace function public.get_my_access() returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_profile jsonb;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid) then
    insert into public.profiles (id, email, full_name)
    select u.id, u.email, left(coalesce(u.raw_user_meta_data->>'full_name', ''), 120) from auth.users u where u.id = v_uid
    on conflict (id) do nothing;
  end if;
  if not exists (select 1 from public.user_roles where user_id = v_uid) then
    insert into public.user_roles (user_id, role_id)
    select v_uid, r.id from public.roles r
    where r.code = 'student' and exists (select 1 from public.profiles where id = v_uid)
    on conflict do nothing;
  end if;

  select to_jsonb(p) - 'last_seen_at' into v_profile from public.profiles p where p.id = v_uid;
  if v_profile is null then
    raise exception 'No account record for this session' using errcode = 'P0002';
  end if;

  update public.profiles set last_seen_at = now()
   where id = v_uid and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');

  return jsonb_build_object(
    'user_id', v_uid,
    'profile', v_profile,
    'roles', coalesce((select jsonb_agg(r.code order by r.rank desc)
                         from public.user_roles ur join public.roles r on r.id = ur.role_id
                        where ur.user_id = v_uid), '[]'::jsonb),
    'permissions', coalesce((select jsonb_agg(distinct p.code)
                               from public.user_roles ur
                               join public.role_permissions rp on rp.role_id = ur.role_id
                               join public.permissions p on p.id = rp.permission_id
                               join public.profiles pr on pr.id = ur.user_id
                              where ur.user_id = v_uid and pr.status = 'active'), '[]'::jsonb),
    'is_staff', public.is_staff()
  );
end $$;
revoke all on function public.get_my_access() from public, anon;
grant execute on function public.get_my_access() to authenticated;

-- ============================================================================ 5. existing accounts
-- Repair every account that currently lacks a profile or a role (student only).
insert into public.profiles (id, email, full_name)
select u.id, u.email, left(coalesce(u.raw_user_meta_data->>'full_name', ''), 120)
from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

insert into public.user_roles (user_id, role_id)
select p.id, r.id from public.profiles p join public.roles r on r.code = 'student'
where not exists (select 1 from public.user_roles ur where ur.user_id = p.id)
on conflict do nothing;

-- ============================================================================ 6. search_path hardening
-- Every SECURITY DEFINER function in public pins search_path (prevents object-shadowing attacks).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  loop
    execute format('alter function %s set search_path = public, pg_temp', f.sig);
  end loop;
end $$;

-- make the new grants visible to the API immediately (no-op outside Supabase)
notify pgrst, 'reload schema';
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
-- Seeds the 55 unique S&B selectable departments (src/lib/sbDepartments.ts) into the departments table.
-- Idempotent: inserts only names not already present (normalized comparison), never updates or deletes
-- existing rows, so IDs, programs and profile associations are preserved. Retry-safe.
insert into public.departments (name, slug, description, sort_order)
select v.name,
       case when exists (select 1 from public.departments d2 where d2.slug = v.nslug) then v.nslug || '-dept' else v.nslug end,
       v.note,
       0
from (
  values
    ('Applied Psychology', 'applied psychology', 'applied-psychology', null),
    ('Arabic', 'arabic', 'arabic', null),
    ('Biochemistry', 'biochemistry', 'biochemistry', null),
    ('Biotechnology', 'biotechnology', 'biotechnology', null),
    ('Botany', 'botany', 'botany', null),
    ('Business and Information Technology', 'business and information technology', 'business-and-information-technology', null),
    ('Business Administration', 'business administration', 'business-administration', null),
    ('Business Education', 'business education', 'business-education', null),
    ('Chemistry', 'chemistry', 'chemistry', null),
    ('Clinical Psychology', 'clinical psychology', 'clinical-psychology', null),
    ('Communication Studies', 'communication studies', 'communication-studies', null),
    ('Computer Science', 'computer science', 'computer-science', null),
    ('Data Science', 'data science', 'data-science', null),
    ('Development Communication', 'development communication', 'development-communication', null),
    ('Digital Media', 'digital media', 'digital-media', null),
    ('Environmental Sciences', 'environmental sciences', 'environmental-sciences', null),
    ('Earth and Environmental Sciences', 'earth and environmental sciences', 'earth-and-environmental-sciences', null),
    ('Economics', 'economics', 'economics', null),
    ('Education and Research', 'education and research', 'education-and-research', null),
    ('English Studies', 'english studies', 'english-studies', null),
    ('Food Sciences', 'food sciences', 'food-sciences', null),
    ('French', 'french', 'french', null),
    ('Gender Studies', 'gender studies', 'gender-studies', 'Associated with Social and Cultural Studies.'),
    ('Geography', 'geography', 'geography', null),
    ('Geology', 'geology', 'geology', null),
    ('Hailey Banking And Finance', 'hailey banking and finance', 'hailey-banking-and-finance', null),
    ('Hailey College of Commerce', 'hailey college of commerce', 'hailey-college-of-commerce', null),
    ('Health and Physical Education', 'health and physical education', 'health-and-physical-education', null),
    ('History and Pakistan Studies', 'history and pakistan studies', 'history-and-pakistan-studies', null),
    ('Home Economics', 'home economics', 'home-economics', null),
    ('Information Management', 'information management', 'information-management', null),
    ('Information Technology', 'information technology', 'information-technology', null),
    ('Islamic Studies', 'islamic studies', 'islamic-studies', null),
    ('Journalism Studies', 'journalism studies', 'journalism-studies', null),
    ('Languages and Linguistics', 'languages and linguistics', 'languages-and-linguistics', null),
    ('Law', 'law', 'law', null),
    ('Mathematics', 'mathematics', 'mathematics', null),
    ('Persian', 'persian', 'persian', null),
    ('Philosophy', 'philosophy', 'philosophy', null),
    ('Physics', 'physics', 'physics', null),
    ('Political Science', 'political science', 'political-science', null),
    ('Public Relations', 'public relations', 'public-relations', null),
    ('Quality and Technology Management', 'quality and technology management', 'quality-and-technology-management', null),
    ('Science Education', 'science education', 'science-education', null),
    ('Social and Cultural Studies', 'social and cultural studies', 'social-and-cultural-studies', 'Includes Sociology, Criminology and Gender Studies.'),
    ('Sociology', 'sociology', 'sociology', 'Associated with Social and Cultural Studies.'),
    ('Criminology', 'criminology', 'criminology', 'Associated with Social and Cultural Studies.'),
    ('Social Work', 'social work', 'social-work', null),
    ('Software Engineering', 'software engineering', 'software-engineering', null),
    ('Solid State Physics', 'solid state physics', 'solid-state-physics', null),
    ('Special Education', 'special education', 'special-education', null),
    ('Statistical Sciences', 'statistical sciences', 'statistical-sciences', null),
    ('Technology Education', 'technology education', 'technology-education', null),
    ('Urdu Language and Literature', 'urdu language and literature', 'urdu-language-and-literature', null),
    ('Zoology', 'zoology', 'zoology', null)
) as v(name, nname, nslug, note)
where not exists (
  select 1 from public.departments d
   where btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(d.name), '&', ' and ', 'g'), '[^a-z0-9]+', ' ', 'g'), '\s+', ' ', 'g'), ' ', '')) =
         replace(v.nname, ' ', '')
);
-- Column- and table-level grants for objects introduced in 0016 so API column privileges match a
-- fresh full install exactly, whichever install path (CLI migrations, install.sql or upgrade bundle)
-- was used. Idempotent and additive; no RLS or policy is changed.
grant select (google_place_id) on public.colleges to anon, authenticated;
grant insert (google_place_id), update (google_place_id) on public.colleges to authenticated;
grant all on public.college_verification_usage to service_role;
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations (version, name) values
  ('20250101000015', 'explicit_grants_and_access'),
  ('20250101000016', 'college_verification'),
  ('20250101000017', 'sb_departments'),
  ('20250101000018', 'college_place_grant')
on conflict (version) do nothing;
commit;
-- Verification (expected: true, true, false, 0):
select has_table_privilege('anon', 'public.education_levels', 'select')          as anon_reads_public_data,
       has_table_privilege('authenticated', 'public.user_roles', 'select')       as users_read_own_roles,
       has_column_privilege('authenticated', 'public.profiles', 'status', 'update') as users_can_change_status,
       (select count(*) from auth.users u where not exists (select 1 from public.user_roles ur where ur.user_id = u.id)) as accounts_without_role;
