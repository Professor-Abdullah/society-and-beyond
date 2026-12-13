-- Row Level Security for every table, plus privileged RPCs used by the dashboard.

-- ---------------------------------------------------------------- enable RLS everywhere
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- Internal helpers must not be callable from the API.
revoke execute on function public.write_audit(text, text, uuid, jsonb) from authenticated;
revoke execute on function public.log_security_event(text, text, jsonb) from authenticated;
revoke execute on function public.enforce_rate_limit(text, int, interval) from authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------- identity
create policy roles_read on public.roles for select to authenticated using (true);
create policy roles_write on public.roles for all to authenticated
  using (public.has_permission('roles.manage')) with check (public.has_permission('roles.manage'));

create policy permissions_read on public.permissions for select to authenticated using (true);
create policy permissions_write on public.permissions for all to authenticated
  using (public.has_permission('roles.manage')) with check (public.has_permission('roles.manage'));

create policy role_permissions_read on public.role_permissions for select to authenticated using (true);
create policy role_permissions_write on public.role_permissions for all to authenticated
  using (public.has_permission('roles.manage')) with check (public.has_permission('roles.manage'));

create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.has_permission('users.view'));
create policy user_roles_insert on public.user_roles for insert to authenticated
  with check (public.has_permission('roles.manage'));
create policy user_roles_delete on public.user_roles for delete to authenticated
  using (public.has_permission('roles.manage'));

create policy profiles_read_own on public.profiles for select to authenticated
  using (id = auth.uid() or public.has_permission('users.view'));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid() or public.has_permission('users.manage'))
  with check (id = auth.uid() or public.has_permission('users.manage'));

-- Minimal public identity for discussion authors (no email, no academic details).
create view public.public_profiles as
  select p.id, p.full_name, p.avatar_url,
         (select r.name from public.user_roles ur join public.roles r on r.id = ur.role_id
           where ur.user_id = p.id order by r.rank desc limit 1) as role_name
  from public.profiles p;
revoke all on public.public_profiles from anon, public;
grant select on public.public_profiles to authenticated;

-- ---------------------------------------------------------------- academic structure (public read)
do $$
declare t text;
begin
  foreach t in array array['education_levels','boards','universities','colleges','degree_programs',
                           'departments','semesters','subjects','academic_years','resource_categories']
  loop
    execute format('create policy %I on public.%I for select to anon, authenticated using (is_active or public.has_permission(''academic.manage''))', t || '_read', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.has_permission(''academic.manage'')) with check (public.has_permission(''academic.manage''))', t || '_write', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- library
create policy resources_public_read on public.resources for select to anon, authenticated
  using (status = 'published' and deleted_at is null);
create policy resources_staff_read on public.resources for select to authenticated
  using (public.has_permission('resources.view_all') or uploaded_by = auth.uid());
create policy resources_insert on public.resources for insert to authenticated
  with check (public.has_permission('resources.create') or public.has_permission('resources.manage'));
create policy resources_update on public.resources for update to authenticated
  using (public.has_permission('resources.manage')
         or (uploaded_by = auth.uid() and public.has_permission('resources.create') and status in ('draft', 'rejected')))
  with check (public.has_permission('resources.manage')
         or (uploaded_by = auth.uid() and public.has_permission('resources.create')));
-- hard delete is not exposed; use soft delete (deleted_at) via update by resources.manage

create policy resource_files_read on public.resource_files for select to authenticated
  using (public.has_permission('resources.view_all')
         or exists (select 1 from public.resources r where r.id = resource_id and r.uploaded_by = auth.uid()));

create policy resource_versions_read on public.resource_versions for select to authenticated
  using (public.has_permission('resources.view_all')
         or exists (select 1 from public.resources r where r.id = resource_id and r.uploaded_by = auth.uid()));

create policy resource_approvals_read on public.resource_approvals for select to authenticated
  using (public.has_permission('resources.view_all')
         or exists (select 1 from public.resources r where r.id = resource_id and r.uploaded_by = auth.uid()));

create policy bookmarks_own on public.resource_bookmarks for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
              and exists (select 1 from public.resources r where r.id = resource_id and r.status = 'published'));

create policy views_own on public.resource_views for select to authenticated using (user_id = auth.uid());
create policy downloads_staff on public.resource_downloads for select to authenticated
  using (public.has_permission('analytics.view'));

create policy resource_reports_insert on public.resource_reports for insert to authenticated
  with check (exists (select 1 from public.resources r where r.id = resource_id and r.status = 'published'));
create policy resource_reports_read on public.resource_reports for select to authenticated
  using (reporter_id = auth.uid() or public.has_permission('reports.manage'));
create policy resource_reports_update on public.resource_reports for update to authenticated
  using (public.has_permission('reports.manage')) with check (public.has_permission('reports.manage'));

-- ---------------------------------------------------------------- watermark
create policy watermark_presets_all on public.watermark_presets for all to authenticated
  using (public.has_permission('watermark.manage')) with check (public.has_permission('watermark.manage'));
create policy watermark_jobs_read on public.watermark_jobs for select to authenticated
  using (public.has_permission('watermark.manage'));
create policy processing_logs_read on public.document_processing_logs for select to authenticated
  using (public.has_permission('watermark.manage'));

-- ---------------------------------------------------------------- discussion
create policy rooms_read on public.discussion_rooms for select to authenticated
  using (is_active or public.has_permission('discussion.manage'));
create policy rooms_write on public.discussion_rooms for all to authenticated
  using (public.has_permission('discussion.manage')) with check (public.has_permission('discussion.manage'));

create policy messages_read on public.discussion_messages for select to authenticated
  using (deleted_at is null or public.has_permission('discussion.moderate'));
create policy messages_insert on public.discussion_messages for insert to authenticated
  with check (public.can_post_discussion());
create policy messages_update_own on public.discussion_messages for update to authenticated
  using (author_id = auth.uid() and deleted_at is null) with check (author_id = auth.uid());

create policy replies_read on public.discussion_replies for select to authenticated
  using (deleted_at is null or public.has_permission('discussion.moderate'));
create policy replies_insert on public.discussion_replies for insert to authenticated
  with check (public.can_post_discussion());

create policy reads_own on public.discussion_reads for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy message_reports_insert on public.message_reports for insert to authenticated with check (true);
create policy message_reports_read on public.message_reports for select to authenticated
  using (reporter_id = auth.uid() or public.has_permission('reports.manage') or public.has_permission('discussion.moderate'));

create policy mutes_read on public.user_mutes for select to authenticated
  using (user_id = auth.uid() or public.has_permission('discussion.moderate'));
create policy moderation_read on public.moderation_actions for select to authenticated
  using (user_id = auth.uid() or public.has_permission('discussion.moderate'));

-- ---------------------------------------------------------------- admin lounge (never visible to students)
create policy admin_rooms_read on public.admin_rooms for select to authenticated
  using (public.is_admin_room_member(id) or public.has_permission('admin_lounge.manage'));
create policy admin_rooms_write on public.admin_rooms for all to authenticated
  using (public.has_permission('admin_lounge.manage')) with check (public.has_permission('admin_lounge.manage'));

create policy admin_members_read on public.admin_room_members for select to authenticated
  using (public.is_admin_room_member(room_id) or public.has_permission('admin_lounge.manage'));
create policy admin_members_update_own on public.admin_room_members for update to authenticated
  using (user_id = auth.uid() and public.has_permission('admin_lounge.access'))
  with check (user_id = auth.uid());
create policy admin_members_manage on public.admin_room_members for all to authenticated
  using (public.has_permission('admin_lounge.manage'))
  with check (public.has_permission('admin_lounge.manage')
              and exists (select 1 from public.user_roles ur join public.role_permissions rp on rp.role_id = ur.role_id
                          join public.permissions p on p.id = rp.permission_id
                          where ur.user_id = admin_room_members.user_id and p.code = 'admin_lounge.access'));

create policy admin_messages_read on public.admin_messages for select to authenticated
  using (public.is_admin_room_member(room_id));
create policy admin_messages_insert on public.admin_messages for insert to authenticated
  with check (public.is_admin_room_member(room_id)
              and (reply_to_id is null or exists (select 1 from public.admin_messages m
                                                  where m.id = reply_to_id and m.room_id = admin_messages.room_id)));

-- ---------------------------------------------------------------- requests
create policy requests_read on public.resource_requests for select to authenticated
  using (requester_id = auth.uid() or public.has_permission('requests.manage'));
create policy requests_insert on public.resource_requests for insert to authenticated with check (true);
create policy requests_update_own on public.resource_requests for update to authenticated
  using (requester_id = auth.uid() and status = 'pending') with check (requester_id = auth.uid());

create policy request_responses_read on public.resource_request_responses for select to authenticated
  using (public.has_permission('requests.manage')
         or exists (select 1 from public.resource_requests r where r.id = request_id and r.requester_id = auth.uid()));
create policy request_responses_insert_own on public.resource_request_responses for insert to authenticated
  with check (status_change is null
              and exists (select 1 from public.resource_requests r where r.id = request_id and r.requester_id = auth.uid()));

create or replace function public.request_response_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then new.author_id := auth.uid(); end if;
  if auth.uid() is not null and not public.has_permission('requests.manage') then
    new.status_change := null;
    perform public.enforce_rate_limit('request_comment', 20, interval '1 day');
  end if;
  return new;
end $$;
create trigger request_responses_before_insert before insert on public.resource_request_responses
  for each row execute function public.request_response_before_insert();

-- ---------------------------------------------------------------- announcements
create policy announcements_public on public.announcements for select to anon, authenticated
  using (public.announcement_is_live(announcements));
create policy announcements_staff_read on public.announcements for select to authenticated
  using (public.has_permission('announcements.manage'));
create policy announcements_write on public.announcements for all to authenticated
  using (public.has_permission('announcements.manage')) with check (public.has_permission('announcements.manage'));

create policy announcement_attachments_read on public.announcement_attachments for select to anon, authenticated
  using (exists (select 1 from public.announcements a where a.id = announcement_id
                  and (public.announcement_is_live(a) or public.has_permission('announcements.manage'))));
create policy announcement_attachments_write on public.announcement_attachments for all to authenticated
  using (public.has_permission('announcements.manage')) with check (public.has_permission('announcements.manage'));

-- ---------------------------------------------------------------- notifications
create policy notifications_own_read on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_own_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_own_delete on public.notifications for delete to authenticated using (user_id = auth.uid());
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
revoke insert on public.notifications from anon, authenticated;

create policy notification_prefs_own on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------- system
create policy audit_read on public.audit_logs for select to authenticated using (public.has_permission('audit.view'));

create policy settings_public_read on public.platform_settings for select to anon, authenticated using (is_public);
create policy settings_admin_all on public.platform_settings for all to authenticated
  using (public.has_permission('settings.manage')) with check (public.has_permission('settings.manage'));

create policy security_events_read on public.security_events for select to authenticated
  using (public.has_permission('security.view'));

create policy deletion_own_insert on public.account_deletion_requests for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending');
create policy deletion_read on public.account_deletion_requests for select to authenticated
  using (user_id = auth.uid() or public.has_permission('users.manage'));
create policy deletion_update on public.account_deletion_requests for update to authenticated
  using (public.has_permission('users.manage')) with check (public.has_permission('users.manage'));

create policy feedback_insert on public.feedback_messages for insert to anon, authenticated with check (true);
create policy feedback_read on public.feedback_messages for select to authenticated
  using (public.has_permission('feedback.manage') or user_id = auth.uid());
create policy feedback_update on public.feedback_messages for update to authenticated
  using (public.has_permission('feedback.manage')) with check (public.has_permission('feedback.manage'));

-- rate_limit_hits: no policies -> no API access.

-- ---------------------------------------------------------------- RPCs used by the UI
create or replace function public.touch_last_seen() returns void
language sql security definer set search_path = public as $$
  update public.profiles set last_seen_at = now()
   where id = auth.uid() and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
$$;

create or replace function public.admin_dashboard_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'students', (select count(*) from public.user_roles ur join public.roles r on r.id = ur.role_id where r.code = 'student'),
    'active_users_7d', (select count(*) from public.profiles where last_seen_at > now() - interval '7 days'),
    'resources_total', (select count(*) from public.resources where deleted_at is null),
    'resources_published', (select count(*) from public.resources where status = 'published' and deleted_at is null),
    'resources_pending', (select count(*) from public.resources where status = 'pending_review' and deleted_at is null),
    'resources_rejected', (select count(*) from public.resources where status = 'rejected' and deleted_at is null),
    'views_total', (select coalesce(sum(view_count), 0) from public.resources),
    'downloads_total', (select coalesce(sum(download_count), 0) from public.resources),
    'requests_pending', (select count(*) from public.resource_requests where status in ('pending', 'in_progress')),
    'discussions_active_7d', (select count(distinct room_id) from public.discussion_messages
                               where created_at > now() - interval '7 days' and deleted_at is null),
    'reports_open', (select count(*) from public.message_reports where status = 'open')
                    + (select count(*) from public.resource_reports where status in ('open', 'reviewing'))
  );
end $$;

create or replace function public.analytics_daily(p_days int default 30) returns table(day date, views bigint, downloads bigint, signups bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_permission('analytics.view') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
  select d::date,
         (select count(*) from public.resource_views v where v.viewed_at >= d and v.viewed_at < d + interval '1 day'),
         (select count(*) from public.resource_downloads x where x.downloaded_at >= d and x.downloaded_at < d + interval '1 day'),
         (select count(*) from public.profiles p where p.created_at >= d and p.created_at < d + interval '1 day')
  from generate_series(date_trunc('day', now()) - make_interval(days => least(greatest(p_days, 1), 365) - 1),
                       date_trunc('day', now()), interval '1 day') d
  order by 1;
end $$;

create or replace function public.export_my_data() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = auth.uid()),
    'bookmarks', (select coalesce(jsonb_agg(b), '[]') from public.resource_bookmarks b where b.user_id = auth.uid()),
    'views', (select coalesce(jsonb_agg(v), '[]') from public.resource_views v where v.user_id = auth.uid()),
    'requests', (select coalesce(jsonb_agg(r), '[]') from public.resource_requests r where r.requester_id = auth.uid()),
    'discussion_messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'created_at', m.created_at)), '[]')
                            from public.discussion_messages m where m.author_id = auth.uid()),
    'notifications', (select coalesce(jsonb_agg(n), '[]') from public.notifications n where n.user_id = auth.uid()),
    'moderation', (select coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'reason', a.reason, 'created_at', a.created_at)), '[]')
                   from public.moderation_actions a where a.user_id = auth.uid()),
    'exported_at', now()
  )
$$;

-- Admin user listing with roles (requires users.view)
create or replace function public.admin_list_users(p_search text default null, p_role text default null,
                                                   p_limit int default 25, p_offset int default 0)
returns table(id uuid, email text, full_name text, status text, discussion_restricted boolean,
              created_at timestamptz, last_seen_at timestamptz, roles text[], muted boolean, total bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_permission('users.view') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return query
  with base as (
    select p.*, array(select r.code from public.user_roles ur join public.roles r on r.id = ur.role_id
                       where ur.user_id = p.id order by r.rank desc) as role_codes
    from public.profiles p
    where (p_search is null or p.email ilike '%' || p_search || '%' or p.full_name ilike '%' || p_search || '%')
  )
  select b.id, b.email, b.full_name, b.status, b.discussion_restricted, b.created_at, b.last_seen_at,
         b.role_codes, public.is_muted(b.id), count(*) over ()
  from base b
  where p_role is null or p_role = any(b.role_codes)
  order by b.created_at desc
  limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0);
end $$;
revoke execute on function public.admin_list_users(text, text, int, int) from anon;
revoke execute on function public.admin_dashboard_stats() from anon;
revoke execute on function public.analytics_daily(int) from anon;
revoke execute on function public.export_my_data() from anon;
revoke execute on function public.touch_last_seen() from anon;
revoke execute on function public.moderate(text, uuid, text, int, uuid, uuid, uuid) from anon;
