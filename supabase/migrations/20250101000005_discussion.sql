-- Open Academic Discussion and the private Admin Lounge

-- ---------------------------------------------------------------- open discussion
create table public.discussion_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 3 and 80),
  slug text not null unique,
  description text check (char_length(description) <= 500),
  education_level_id uuid references public.education_levels(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  is_locked boolean not null default false,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger discussion_rooms_updated before update on public.discussion_rooms
  for each row execute function public.set_updated_at();

create table public.discussion_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.discussion_rooms(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  topic text not null default 'question'
    check (topic in ('question', 'resource_request', 'guidance', 'suggestion', 'feedback', 'incorrect_material', 'information')),
  body text not null check (char_length(trim(body)) between 2 and 2000),
  reply_count int not null default 0,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id) on delete set null,
  deletion_reason text,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  search_vector tsvector generated always as (to_tsvector('simple', coalesce(body, ''))) stored
);
create index discussion_messages_room_idx on public.discussion_messages(room_id, created_at desc);
create index discussion_messages_author_idx on public.discussion_messages(author_id, created_at desc);
create index discussion_messages_search_idx on public.discussion_messages using gin(search_vector);

create table public.discussion_replies (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.discussion_messages(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  body text not null check (char_length(trim(body)) between 1 and 2000),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index discussion_replies_message_idx on public.discussion_replies(message_id, created_at);

create table public.discussion_reads (
  user_id uuid not null references public.profiles(id) on delete cascade,
  room_id uuid not null references public.discussion_rooms(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (user_id, room_id)
);

create table public.message_reports (
  id uuid primary key default gen_random_uuid(),
  message_id uuid references public.discussion_messages(id) on delete cascade,
  reply_id uuid references public.discussion_replies(id) on delete cascade,
  reporter_id uuid references public.profiles(id) on delete set null,
  reason text not null check (reason in ('off_topic', 'spam', 'abusive', 'misinformation', 'privacy', 'other')),
  details text check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  check (num_nonnulls(message_id, reply_id) = 1)
);
create index message_reports_status_idx on public.message_reports(status, created_at desc);
create unique index message_reports_once on public.message_reports(reporter_id, coalesce(message_id, reply_id));

create table public.user_mutes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  muted_by uuid references public.profiles(id) on delete set null,
  reason text not null check (char_length(reason) between 3 and 500),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,                         -- null = until lifted
  lifted_at timestamptz,
  lifted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (expires_at is null or expires_at > starts_at)
);
create index user_mutes_user_idx on public.user_mutes(user_id, expires_at);

create table public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  moderator_id uuid references public.profiles(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('warn', 'mute', 'unmute', 'delete_message', 'restrict', 'unrestrict',
                                          'suspend', 'unsuspend', 'dismiss_report')),
  reason text not null,
  message_id uuid references public.discussion_messages(id) on delete set null,
  reply_id uuid references public.discussion_replies(id) on delete set null,
  report_id uuid references public.message_reports(id) on delete set null,
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  status text not null default 'active' check (status in ('active', 'expired', 'revoked', 'completed')),
  created_at timestamptz not null default now()
);
create index moderation_actions_user_idx on public.moderation_actions(user_id, created_at desc);
create index moderation_actions_created_idx on public.moderation_actions(created_at desc);

-- discussion_restricted = "restrict posting" (no expiry until lifted)
alter table public.profiles add column discussion_restricted boolean not null default false;

-- Re-define the profile guard so users cannot clear their own restriction either.
create or replace function public.protect_profile_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;  -- service role / SQL editor
  if coalesce(current_setting('sb.moderation', true), '') = 'on' then return new; end if;
  if not public.has_permission('users.manage') then
    new.status := old.status;
    new.suspended_until := old.suspended_until;
    new.email := old.email;
    new.id := old.id;
    new.created_at := old.created_at;
    new.discussion_restricted := old.discussion_restricted;
  end if;
  return new;
end $$;

create or replace function public.is_muted(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_mutes
                  where user_id = p_user and lifted_at is null and starts_at <= now()
                    and (expires_at is null or expires_at > now()))
$$;

create or replace function public.can_post_discussion() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and exists (select 1 from public.profiles
                  where id = auth.uid() and status = 'active' and not discussion_restricted)
     and not public.is_muted(auth.uid())
$$;

create or replace function public.discussion_message_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := auth.uid();
  new.deleted_at := null; new.deleted_by := null; new.reply_count := 0; new.created_at := now();
  if not public.can_post_discussion() then
    raise exception 'You are not allowed to post at the moment (muted or restricted).' using errcode = '42501';
  end if;
  if exists (select 1 from public.discussion_rooms where id = new.room_id and (is_locked or not is_active)) and not public.is_staff() then
    raise exception 'This room is locked.' using errcode = '42501';
  end if;
  perform public.enforce_rate_limit('discussion_post', 5, interval '30 seconds');
  perform public.enforce_rate_limit('discussion_post_daily', 200, interval '1 day');
  -- duplicate-message spam check
  if exists (select 1 from public.discussion_messages where author_id = auth.uid()
               and body = new.body and created_at > now() - interval '10 minutes') then
    raise exception 'Duplicate message.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger discussion_messages_before_insert before insert on public.discussion_messages
  for each row execute function public.discussion_message_before_insert();

create or replace function public.discussion_reply_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := auth.uid();
  new.deleted_at := null; new.deleted_by := null; new.created_at := now();
  if not public.can_post_discussion() then
    raise exception 'You are not allowed to post at the moment (muted or restricted).' using errcode = '42501';
  end if;
  if not exists (select 1 from public.discussion_messages where id = new.message_id and deleted_at is null) then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;
  perform public.enforce_rate_limit('discussion_post', 5, interval '30 seconds');
  return new;
end $$;
create trigger discussion_replies_before_insert before insert on public.discussion_replies
  for each row execute function public.discussion_reply_before_insert();

create or replace function public.discussion_reply_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare m public.discussion_messages; rs text;
begin
  perform set_config('sb.moderation', 'on', true);
  update public.discussion_messages set reply_count = reply_count + 1 where id = new.message_id returning * into m;
  perform set_config('sb.moderation', 'off', true);
  select slug into rs from public.discussion_rooms where id = m.room_id;
  if m.author_id is distinct from new.author_id then
    perform public.notify(m.author_id, 'discussion_reply', 'New reply to your discussion post',
                          left(new.body, 140), '/discussion?room=' || rs || '&message=' || m.id);
  end if;
  return new;
end $$;
create trigger discussion_replies_after_insert after insert on public.discussion_replies
  for each row execute function public.discussion_reply_after_insert();

-- Authors may edit their own body within 15 minutes; nobody may edit other columns directly.
create or replace function public.discussion_message_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if coalesce(current_setting('sb.moderation', true), '') = 'on' then return new; end if;
  if old.author_id <> auth.uid() or old.deleted_at is not null or old.created_at < now() - interval '15 minutes' then
    raise exception 'Message can no longer be edited' using errcode = '42501';
  end if;
  new.room_id := old.room_id; new.author_id := old.author_id; new.topic := old.topic;
  new.reply_count := old.reply_count; new.deleted_at := old.deleted_at; new.deleted_by := old.deleted_by;
  new.created_at := old.created_at; new.edited_at := now();
  return new;
end $$;
create trigger discussion_messages_before_update before update on public.discussion_messages
  for each row execute function public.discussion_message_before_update();

create or replace function public.report_message_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.reporter_id := auth.uid(); new.status := 'open'; new.handled_by := null; new.handled_at := null;
  perform public.enforce_rate_limit('message_report', 20, interval '1 day');
  return new;
end $$;
create trigger message_reports_guard before insert on public.message_reports
  for each row execute function public.report_message_guard();

-- ---------------------------------------------------------------- moderation RPC
-- p_action: warn | mute | unmute | delete_message | delete_reply | restrict | unrestrict | suspend | unsuspend | dismiss_report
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
    perform set_config('sb.moderation', 'on', true);
    update public.discussion_messages set deleted_at = now(), deleted_by = auth.uid(), deletion_reason = p_reason
     where id = p_message and deleted_at is null;
    perform set_config('sb.moderation', 'off', true);
  elsif p_action = 'delete_reply' then
    select author_id into v_target from public.discussion_replies where id = p_reply;
    update public.discussion_replies set deleted_at = now(), deleted_by = auth.uid() where id = p_reply and deleted_at is null;
    v_action := 'delete_message';
  end if;

  if v_target is null then raise exception 'Target user is required' using errcode = 'P0001'; end if;
  if v_target = auth.uid() then raise exception 'You cannot moderate yourself' using errcode = '42501'; end if;
  if exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
              where ur.user_id = v_target and r.code = 'super_admin') then
    raise exception 'Super Admin accounts cannot be moderated' using errcode = '42501';
  end if;

  if p_action = 'mute' then
    insert into public.user_mutes(user_id, muted_by, reason, expires_at) values (v_target, auth.uid(), p_reason, v_exp);
    perform public.notify(v_target, 'mute', 'You have been muted in Academic Discussion',
      p_reason || coalesce(' (until ' || to_char(v_exp at time zone 'Asia/Karachi', 'DD Mon YYYY HH24:MI') || ' PKT)', ' (until lifted)'),
      '/discussion');
  elsif p_action = 'unmute' then
    update public.user_mutes set lifted_at = now(), lifted_by = auth.uid()
     where user_id = v_target and lifted_at is null and (expires_at is null or expires_at > now());
    update public.moderation_actions set status = 'revoked'
     where user_id = v_target and action = 'mute' and status = 'active';
  elsif p_action = 'warn' then
    perform public.notify(v_target, 'moderation_warning', 'Moderation warning', p_reason, '/guidelines');
  elsif p_action = 'restrict' then
    perform set_config('sb.moderation', 'on', true);
    update public.profiles set discussion_restricted = true where id = v_target;
    perform set_config('sb.moderation', 'off', true);
    perform public.notify(v_target, 'moderation_warning', 'Your discussion posting has been restricted', p_reason, '/guidelines');
  elsif p_action = 'unrestrict' then
    perform set_config('sb.moderation', 'on', true);
    update public.profiles set discussion_restricted = false where id = v_target;
    perform set_config('sb.moderation', 'off', true);
  elsif p_action = 'suspend' then
    update public.profiles set status = 'suspended', suspended_until = v_exp where id = v_target;
  elsif p_action = 'unsuspend' then
    update public.profiles set status = 'active', suspended_until = null where id = v_target;
  end if;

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

-- Marks expired mutes; called by pg_cron (see README) and safe to call any time.
create or replace function public.expire_moderation() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.moderation_actions set status = 'expired'
   where status = 'active' and (
     (action = 'mute' and not public.is_muted(user_id))
     or (action <> 'mute' and expires_at is not null and expires_at <= now()));
  get diagnostics n = row_count;
  update public.profiles set discussion_restricted = false
   where discussion_restricted and id in (select user_id from public.moderation_actions
     where action = 'restrict' and status = 'expired' and expires_at <= now());
  update public.profiles set status = 'active', suspended_until = null
   where status = 'suspended' and suspended_until is not null and suspended_until <= now();
  return n;
end $$;
revoke execute on function public.expire_moderation() from public, anon, authenticated;

-- ---------------------------------------------------------------- admin lounge
create table public.admin_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 2 and 80),
  description text,
  is_default boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.admin_room_members (
  room_id uuid not null references public.admin_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index admin_room_members_user_idx on public.admin_room_members(user_id);

create table public.admin_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.admin_rooms(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  reply_to_id uuid references public.admin_messages(id) on delete set null,
  body text not null check (char_length(trim(body)) between 1 and 4000),
  attachment_path text,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  search_vector tsvector generated always as (to_tsvector('simple', coalesce(body, ''))) stored
);
create index admin_messages_room_idx on public.admin_messages(room_id, created_at desc);
create index admin_messages_search_idx on public.admin_messages using gin(search_vector);

create or replace function public.is_admin_room_member(p_room uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission('admin_lounge.access')
     and exists (select 1 from public.admin_room_members where room_id = p_room and user_id = auth.uid())
$$;

create or replace function public.admin_message_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_id := auth.uid(); new.deleted_at := null; new.deleted_by := null; new.created_at := now();
  return new;
end $$;
create trigger admin_messages_before_insert before insert on public.admin_messages
  for each row execute function public.admin_message_before_insert();

-- Soft delete only: author or holder of admin_lounge.moderate
create or replace function public.delete_admin_message(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.admin_messages;
begin
  select * into m from public.admin_messages where id = p_id;
  if not found or not public.is_admin_room_member(m.room_id) then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if m.author_id <> auth.uid() and not public.has_permission('admin_lounge.moderate') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  update public.admin_messages set deleted_at = now(), deleted_by = auth.uid() where id = p_id;
  perform public.write_audit('admin_lounge.delete_message', 'admin_message', p_id, '{}'::jsonb);
end $$;
revoke execute on function public.delete_admin_message(uuid) from public, anon;

-- When a user gains a role holding admin_lounge.access, add them to default admin rooms.
create or replace function public.sync_admin_room_membership() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
                where rp.role_id = new.role_id and p.code = 'admin_lounge.access') then
      insert into public.admin_room_members(room_id, user_id)
      select id, new.user_id from public.admin_rooms where is_default
      on conflict do nothing;
    end if;
    return new;
  else
    -- remove membership if no remaining role grants lounge access
    if not exists (select 1 from public.user_roles ur join public.role_permissions rp on rp.role_id = ur.role_id
                    join public.permissions p on p.id = rp.permission_id
                    where ur.user_id = old.user_id and p.code = 'admin_lounge.access' and ur.role_id <> old.role_id) then
      delete from public.admin_room_members where user_id = old.user_id;
    end if;
    return old;
  end if;
end $$;
create trigger user_roles_admin_rooms after insert or delete on public.user_roles
  for each row execute function public.sync_admin_room_membership();
