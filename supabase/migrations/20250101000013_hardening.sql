-- Security hardening from the independent RLS review.

-- ---------------------------------------------------------------- role rank helper
create or replace function public.role_rank(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(max(r.rank), 0) from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p_user
$$;
revoke execute on function public.role_rank(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- [H1] profile status/email protection
-- Email is never writable through the API (it mirrors auth.users). Account status may only be changed
-- by users.manage holders on accounts of strictly lower rank, and never on one's own account.
create or replace function public.protect_profile_columns() returns trigger
language plpgsql security definer set search_path = public as $$
declare can_manage boolean;
begin
  if auth.uid() is null then return new; end if;             -- service role / SQL editor
  new.id := old.id;
  new.email := old.email;
  new.created_at := old.created_at;
  can_manage := public.has_permission('users.manage')
                and old.id <> auth.uid()
                and (public.has_role('super_admin') or public.role_rank(old.id) < public.role_rank(auth.uid()));
  if coalesce(current_setting('sb.moderation', true), '') = 'on' then return new; end if;  -- moderate() did its own checks
  if not can_manage then
    new.status := old.status;
    new.suspended_until := old.suspended_until;
    new.discussion_restricted := old.discussion_restricted;
  end if;
  if old.id <> auth.uid() and not can_manage then
    -- managers of lower rank may not rewrite another user's descriptive fields either
    raise exception 'Not allowed to edit this profile' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- [H2] admin room membership
revoke update on public.admin_room_members from authenticated;
grant update (last_read_at) on public.admin_room_members to authenticated;

-- ---------------------------------------------------------------- [M3] editing messages while muted
create or replace function public.discussion_message_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if coalesce(current_setting('sb.moderation', true), '') = 'on' then return new; end if;
  if old.author_id <> auth.uid() or old.deleted_at is not null or old.created_at < now() - interval '15 minutes' then
    raise exception 'Message can no longer be edited' using errcode = '42501';
  end if;
  if not public.can_post_discussion() then
    raise exception 'You are not allowed to post at the moment (muted or restricted).' using errcode = '42501';
  end if;
  perform public.enforce_rate_limit('discussion_edit', 10, interval '10 minutes');
  new.room_id := old.room_id; new.author_id := old.author_id; new.topic := old.topic;
  new.reply_count := old.reply_count; new.deleted_at := old.deleted_at; new.deleted_by := old.deleted_by;
  new.deletion_reason := old.deletion_reason; new.created_at := old.created_at; new.edited_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------- [M4] view counter abuse
-- Views are counted for signed-in users only (deduplicated per hour and rate limited).
revoke execute on function public.record_resource_view(uuid) from anon, public;
create or replace function public.record_resource_view(p_resource uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  if not exists (select 1 from public.resources where id = p_resource and status = 'published' and deleted_at is null) then
    return;
  end if;
  if exists (select 1 from public.resource_views
              where user_id = auth.uid() and resource_id = p_resource and viewed_at > now() - interval '1 hour') then
    update public.resource_views set viewed_at = now()
     where id = (select id from public.resource_views where user_id = auth.uid() and resource_id = p_resource
                 order by viewed_at desc limit 1);
    return;
  end if;
  perform public.enforce_rate_limit('resource_view', 120, interval '1 hour');
  insert into public.resource_views(resource_id, user_id) values (p_resource, auth.uid());
  perform set_config('sb.transition', 'on', true);
  update public.resources set view_count = view_count + 1 where id = p_resource;
  perform set_config('sb.transition', 'off', true);
end $$;
revoke execute on function public.record_resource_view(uuid) from anon, public;

-- ---------------------------------------------------------------- [M5] deleted lounge messages
drop policy admin_messages_read on public.admin_messages;
create policy admin_messages_read on public.admin_messages for select to authenticated
  using (public.is_admin_room_member(room_id) and (deleted_at is null or public.has_permission('admin_lounge.moderate')));

-- ---------------------------------------------------------------- [M6] owner access requires an active uploader role
drop policy resources_staff_read on public.resources;
create policy resources_staff_read on public.resources for select to authenticated
  using (public.has_permission('resources.view_all') or (uploaded_by = auth.uid() and public.has_permission('resources.create')));

drop policy resource_files_read on public.resource_files;
create policy resource_files_read on public.resource_files for select to authenticated
  using (public.has_permission('resources.view_all')
         or (public.has_permission('resources.create')
             and exists (select 1 from public.resources r where r.id = resource_id and r.uploaded_by = auth.uid())));

drop policy resource_versions_read on public.resource_versions;
create policy resource_versions_read on public.resource_versions for select to authenticated
  using (public.has_permission('resources.view_all')
         or (public.has_permission('resources.create')
             and exists (select 1 from public.resources r where r.id = resource_id and r.uploaded_by = auth.uid())));

drop policy resource_approvals_read on public.resource_approvals;
create policy resource_approvals_read on public.resource_approvals for select to authenticated
  using (public.has_permission('resources.view_all')
         or (public.has_permission('resources.create')
             and exists (select 1 from public.resources r where r.id = resource_id and r.uploaded_by = auth.uid())));

drop policy "originals staff read" on storage.objects;
create policy "originals staff read" on storage.objects for select to authenticated
  using (bucket_id = 'resource-originals'
    and (public.has_permission('resources.view_all')
         or (public.has_permission('resources.create')
             and exists (select 1 from public.resources r
                          where r.id::text = (storage.foldername(name))[1] and r.uploaded_by = auth.uid()))));

-- discussion reads require an active account
drop policy messages_read on public.discussion_messages;
create policy messages_read on public.discussion_messages for select to authenticated
  using ((deleted_at is null and exists (select 1 from public.profiles where id = auth.uid() and status = 'active'))
         or public.has_permission('discussion.moderate'));

-- ---------------------------------------------------------------- [L7] thumbnails: managers only
drop policy "thumbnails write" on storage.objects;
create policy "thumbnails write" on storage.objects for all to authenticated
  using (bucket_id = 'resource-thumbnails' and public.has_permission('resources.manage'))
  with check (bucket_id = 'resource-thumbnails' and public.has_permission('resources.manage'));

-- ---------------------------------------------------------------- [L8] public_profiles: active accounts only
create or replace view public.public_profiles as
  select p.id, p.full_name, p.avatar_url,
         (select r.name from public.user_roles ur join public.roles r on r.id = ur.role_id
           where ur.user_id = p.id order by r.rank desc limit 1) as role_name
  from public.profiles p
  where p.status = 'active';
revoke all on public.public_profiles from anon, public;
grant select on public.public_profiles to authenticated;

-- ---------------------------------------------------------------- [L9] anonymous visitors get public columns only
revoke select on public.resources from anon;
grant select (id, slug, title, description, keywords, education_level_id, board_id, university_id, college_id,
              degree_program_id, department_id, semester_id, subject_id, category_id, academic_year_id, status,
              published_at, file_format, file_size_bytes, view_count, download_count, search_vector, deleted_at, created_at)
  on public.resources to anon;

-- ---------------------------------------------------------------- [L10] server-managed columns on insert
create or replace function public.resource_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.status := 'draft';
    new.uploaded_by := auth.uid();
    new.view_count := 0; new.download_count := 0;
    new.original_file_id := null; new.published_file_id := null;
    new.published_at := null; new.reviewed_by := null; new.reviewed_at := null;
    new.submitted_at := null; new.rejection_reason := null; new.revision_notes := null;
    new.deleted_at := null; new.file_format := null; new.file_size_bytes := null;
    new.created_at := now();
  end if;
  if new.slug is null or new.slug = '' then
    new.slug := left(public.slugify(new.title), 80) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end if;
  return new;
end $$;

create or replace function public.deletion_request_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.user_id := auth.uid(); new.status := 'pending'; new.handled_by := null; new.handled_at := null; new.created_at := now();
  end if;
  return new;
end $$;
create trigger account_deletion_before_insert before insert on public.account_deletion_requests
  for each row execute function public.deletion_request_before_insert();

create or replace function public.report_resource_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.reporter_id := auth.uid();
  new.status := 'open'; new.handled_by := null; new.handled_at := null; new.resolution_note := null; new.created_at := now();
  perform public.enforce_rate_limit('resource_report', 10, interval '1 day');
  return new;
end $$;

create or replace function public.resource_request_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.requester_id := auth.uid();
  new.status := 'pending'; new.assigned_to := null; new.fulfilled_resource_id := null; new.created_at := now();
  if not exists (select 1 from public.profiles where id = auth.uid() and status = 'active') then
    raise exception 'Account is not active' using errcode = '42501';
  end if;
  perform public.enforce_rate_limit('resource_request', 10, interval '1 day');
  return new;
end $$;

-- ---------------------------------------------------------------- [L11] replies in locked rooms
create or replace function public.discussion_reply_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := auth.uid();
  new.deleted_at := null; new.deleted_by := null; new.created_at := now();
  if not public.can_post_discussion() then
    raise exception 'You are not allowed to post at the moment (muted or restricted).' using errcode = '42501';
  end if;
  if not exists (select 1 from public.discussion_messages m join public.discussion_rooms r on r.id = m.room_id
                  where m.id = new.message_id and m.deleted_at is null
                    and ((r.is_active and not r.is_locked) or public.is_staff())) then
    raise exception 'Message not found or room is locked' using errcode = '42501';
  end if;
  perform public.enforce_rate_limit('discussion_post', 5, interval '30 seconds');
  return new;
end $$;

-- ---------------------------------------------------------------- [L12] is_muted not exposed
revoke execute on function public.is_muted(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- [L13] moderation respects rank
-- [L14] respond_to_request validates assignee and linked resource
create or replace function public.moderation_rank_guard(p_target uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_target is null or public.has_role('super_admin') then return; end if;
  if public.role_rank(p_target) >= public.role_rank(auth.uid()) then
    raise exception 'You cannot moderate an account of equal or higher rank' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.moderation_rank_guard(uuid) from public, anon, authenticated;

create or replace function public.moderate(
  p_action text, p_user uuid, p_reason text,
  p_duration_minutes int default null,
  p_message uuid default null, p_reply uuid default null, p_report uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_exp timestamptz; v_target uuid := p_user; v_action text := p_action;
begin
  if not public.has_permission('discussion.moderate') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_action not in ('warn', 'mute', 'unmute', 'delete_message', 'delete_reply', 'restrict', 'unrestrict', 'suspend', 'unsuspend', 'dismiss_report') then
    raise exception 'Unknown moderation action' using errcode = 'P0001';
  end if;
  if p_action in ('suspend', 'unsuspend') and not public.has_permission('users.manage') then
    raise exception 'Suspending accounts requires users.manage' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required' using errcode = 'P0001'; end if;
  if p_duration_minutes is not null and (p_duration_minutes < 1 or p_duration_minutes > 525600) then
    raise exception 'Duration must be between 1 minute and 365 days' using errcode = 'P0001';
  end if;
  v_exp := case when p_duration_minutes is null then null else now() + make_interval(mins => p_duration_minutes) end;

  if p_action = 'delete_message' then
    select author_id into v_target from public.discussion_messages where id = p_message;
  elsif p_action = 'delete_reply' then
    select author_id into v_target from public.discussion_replies where id = p_reply;
  elsif p_action = 'dismiss_report' and v_target is null then
    select coalesce(m.author_id, r.author_id) into v_target from public.message_reports mr
      left join public.discussion_messages m on m.id = mr.message_id
      left join public.discussion_replies r on r.id = mr.reply_id where mr.id = p_report;
  end if;

  if v_target is null and p_action not in ('delete_message', 'delete_reply', 'dismiss_report') then
    raise exception 'Target user is required' using errcode = 'P0001';
  end if;
  if v_target = auth.uid() then raise exception 'You cannot moderate yourself' using errcode = '42501'; end if;
  if exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
              where ur.user_id = v_target and r.code = 'super_admin') then
    raise exception 'Super Admin accounts cannot be moderated' using errcode = '42501';
  end if;
  perform public.moderation_rank_guard(v_target);

  perform set_config('sb.moderation', 'on', true);
  if p_action = 'delete_message' then
    update public.discussion_messages set deleted_at = now(), deleted_by = auth.uid(), deletion_reason = p_reason
     where id = p_message and deleted_at is null;
  elsif p_action = 'delete_reply' then
    update public.discussion_replies set deleted_at = now(), deleted_by = auth.uid() where id = p_reply and deleted_at is null;
    v_action := 'delete_message';
  elsif p_action = 'mute' then
    insert into public.user_mutes(user_id, muted_by, reason, expires_at) values (v_target, auth.uid(), p_reason, v_exp);
    perform public.notify(v_target, 'mute', 'You have been muted in Academic Discussion',
      p_reason || coalesce(' (until ' || to_char(v_exp at time zone 'Asia/Karachi', 'DD Mon YYYY HH24:MI') || ' PKT)', ' (until lifted)'),
      '/discussion');
  elsif p_action = 'unmute' then
    update public.user_mutes set lifted_at = now(), lifted_by = auth.uid()
     where user_id = v_target and lifted_at is null and (expires_at is null or expires_at > now());
    update public.moderation_actions set status = 'revoked' where user_id = v_target and action = 'mute' and status = 'active';
  elsif p_action = 'warn' then
    perform public.notify(v_target, 'moderation_warning', 'Moderation warning', p_reason, '/guidelines');
  elsif p_action = 'restrict' then
    update public.profiles set discussion_restricted = true where id = v_target;
    perform public.notify(v_target, 'moderation_warning', 'Your discussion posting has been restricted', p_reason, '/guidelines');
  elsif p_action = 'unrestrict' then
    update public.profiles set discussion_restricted = false where id = v_target;
    update public.moderation_actions set status = 'revoked' where user_id = v_target and action = 'restrict' and status = 'active';
  elsif p_action = 'suspend' then
    update public.profiles set status = 'suspended', suspended_until = v_exp where id = v_target;
  elsif p_action = 'unsuspend' then
    update public.profiles set status = 'active', suspended_until = null where id = v_target;
    update public.moderation_actions set status = 'revoked' where user_id = v_target and action = 'suspend' and status = 'active';
  end if;
  perform set_config('sb.moderation', 'off', true);

  if p_report is not null then
    update public.message_reports set status = case when p_action = 'dismiss_report' then 'dismissed' else 'actioned' end,
           handled_by = auth.uid(), handled_at = now()
     where id = p_report;
  end if;

  insert into public.moderation_actions(moderator_id, user_id, action, reason, message_id, reply_id, report_id, expires_at, status)
  values (auth.uid(), v_target, v_action, p_reason, p_message, p_reply, p_report, v_exp,
          case when p_action in ('mute', 'restrict', 'suspend') then 'active' else 'completed' end)
  returning id into v_id;
  perform public.write_audit('moderation.' || p_action, 'profile', v_target,
                             jsonb_build_object('reason', p_reason, 'expires_at', v_exp, 'action_id', v_id));
  return v_id;
end $$;
revoke execute on function public.moderate(text, uuid, text, int, uuid, uuid, uuid) from public, anon;

create or replace function public.respond_to_request(
  p_request uuid, p_body text, p_status text default null, p_assign uuid default null, p_resource uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; r public.resource_requests;
begin
  if not public.has_permission('requests.manage') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('pending', 'in_progress', 'fulfilled', 'rejected') then
    raise exception 'Invalid status' using errcode = 'P0001';
  end if;
  if p_assign is not null and not exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                                           where ur.user_id = p_assign and ro.code <> 'student') then
    raise exception 'Requests can only be assigned to staff' using errcode = 'P0001';
  end if;
  if p_resource is not null and not exists (select 1 from public.resources where id = p_resource and status = 'published' and deleted_at is null) then
    raise exception 'Linked resource must be published' using errcode = 'P0001';
  end if;
  perform set_config('sb.request_update', 'on', true);
  update public.resource_requests set
    status = coalesce(p_status, status),
    assigned_to = coalesce(p_assign, assigned_to),
    fulfilled_resource_id = coalesce(p_resource, fulfilled_resource_id)
  where id = p_request returning * into r;
  perform set_config('sb.request_update', 'off', true);
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;

  insert into public.resource_request_responses(request_id, author_id, body, status_change)
  values (p_request, auth.uid(), coalesce(nullif(trim(p_body), ''), 'Status updated'), p_status)
  returning id into v_id;
  perform public.notify(r.requester_id, case when p_status is null then 'admin_response' else 'request_update' end,
    'Update on your request: ' || r.title,
    coalesce('Status: ' || replace(p_status, '_', ' ') || '. ', '') || left(coalesce(p_body, ''), 500),
    '/requests?id=' || r.id);
  perform public.write_audit('request.respond', 'resource_request', p_request, jsonb_build_object('status', p_status));
  return v_id;
end $$;
revoke execute on function public.respond_to_request(uuid, text, text, uuid, uuid) from public, anon;

-- ---------------------------------------------------------------- EXECUTE grants
-- Functions are executable by PUBLIC by default, so "revoke from anon" alone is not enough.
do $$
declare f text;
begin
  foreach f in array array[
    'public.admin_dashboard_stats()', 'public.admin_list_users(text, text, int, int)', 'public.analytics_daily(int)',
    'public.export_my_data()', 'public.touch_last_seen()', 'public.mark_all_notifications_read()',
    'public.record_resource_view(uuid)', 'public.transition_resource(uuid, text, text)',
    'public.moderate(text, uuid, text, int, uuid, uuid, uuid)', 'public.respond_to_request(uuid, text, text, uuid, uuid)',
    'public.delete_admin_message(uuid)', 'public.add_lounge_staff_to_room(uuid)']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
