-- System: audit, settings, security events, notifications, privacy requests, feedback

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs(created_at desc);
create index audit_logs_entity_idx on public.audit_logs(entity_type, entity_id);
create index audit_logs_actor_idx on public.audit_logs(actor_id);

create or replace function public.write_audit(p_action text, p_entity text, p_entity_id uuid, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, details)
  values (auth.uid(), p_action, p_entity, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;
revoke execute on function public.write_audit(text, text, uuid, jsonb) from public, anon;

create table public.platform_settings (
  key text primary key check (key ~ '^[a-z_]+$'),
  value jsonb not null,
  is_public boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger platform_settings_updated before update on public.platform_settings
  for each row execute function public.set_updated_at();

create table public.security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  severity text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index security_events_created_idx on public.security_events(created_at desc);
create index security_events_user_type_idx on public.security_events(user_id, event_type, created_at desc);

create or replace function public.log_security_event(p_type text, p_severity text, p_details jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.security_events(user_id, event_type, severity, details)
  values (auth.uid(), p_type, p_severity, coalesce(p_details, '{}'::jsonb));
$$;
revoke execute on function public.log_security_event(text, text, jsonb) from public, anon;

-- Generic rate limiter backed by security_events ('rate_limited' rows are written on rejection).
create table public.rate_limit_hits (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  bucket text not null,
  created_at timestamptz not null default now()
);
create index rate_limit_hits_idx on public.rate_limit_hits(user_id, bucket, created_at desc);

create or replace function public.enforce_rate_limit(p_bucket text, p_max int, p_window interval)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then return; end if;
  if public.is_staff() then return; end if;
  select count(*) into n from public.rate_limit_hits
   where user_id = auth.uid() and bucket = p_bucket and created_at > now() - p_window;
  if n >= p_max then
    perform public.log_security_event('rate_limited', 'warning', jsonb_build_object('bucket', p_bucket));
    raise exception 'Rate limit reached. Please wait before trying again.' using errcode = 'P0001';
  end if;
  insert into public.rate_limit_hits(user_id, bucket) values (auth.uid(), p_bucket);
  delete from public.rate_limit_hits where created_at < now() - interval '2 days';
end $$;
revoke execute on function public.enforce_rate_limit(text, int, interval) from public, anon;

-- ---------------------------------------------------------------- notifications
create table public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  new_resources boolean not null default true,
  announcements boolean not null default true,
  request_updates boolean not null default true,
  discussion_replies boolean not null default true,
  moderation boolean not null default true,     -- cannot be disabled in UI; kept for completeness
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null check (type in ('new_resource', 'announcement', 'request_update', 'admin_response',
                                      'discussion_reply', 'moderation_warning', 'mute', 'resource_review', 'system')),
  title text not null,
  body text,
  link text check (link is null or link ~ '^/'),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications(user_id, created_at desc);
create index notifications_unread_idx on public.notifications(user_id) where read_at is null;

-- Respects preferences; moderation notices are always delivered.
create or replace function public.notify(p_user uuid, p_type text, p_title text, p_body text, p_link text)
returns void language plpgsql security definer set search_path = public as $$
declare pref public.notification_preferences;
begin
  if p_user is null then return; end if;
  select * into pref from public.notification_preferences where user_id = p_user;
  if found then
    if (p_type = 'new_resource' and not pref.new_resources)
       or (p_type = 'announcement' and not pref.announcements)
       or (p_type in ('request_update', 'admin_response') and not pref.request_updates)
       or (p_type = 'discussion_reply' and not pref.discussion_replies) then
      return;
    end if;
  end if;
  insert into public.notifications(user_id, type, title, body, link)
  values (p_user, p_type, left(p_title, 200), left(p_body, 1000), p_link);
end $$;
revoke execute on function public.notify(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.mark_all_notifications_read() returns void
language sql security definer set search_path = public as $$
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null;
$$;

-- ---------------------------------------------------------------- privacy & feedback
create table public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text check (char_length(reason) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'completed', 'rejected')),
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index account_deletion_one_pending on public.account_deletion_requests(user_id) where status = 'pending';

create table public.feedback_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 2 and 120),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 200),
  kind text not null default 'contact' check (kind in ('contact', 'feedback', 'suggestion')),
  subject text not null check (char_length(subject) between 3 and 200),
  message text not null check (char_length(message) between 10 and 4000),
  status text not null default 'new' check (status in ('new', 'read', 'resolved')),
  created_at timestamptz not null default now()
);
create index feedback_created_idx on public.feedback_messages(created_at desc);

create or replace function public.feedback_rate_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  new.status := 'new';
  if auth.uid() is not null then
    perform public.enforce_rate_limit('feedback', 5, interval '1 hour');
  end if;
  return new;
end $$;
create trigger feedback_before_insert before insert on public.feedback_messages
  for each row execute function public.feedback_rate_limit();

-- Anonymous contact form throttling: max 30 anonymous messages per hour globally.
create or replace function public.feedback_anon_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null and (select count(*) from public.feedback_messages
       where user_id is null and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many messages right now. Please try again later.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger feedback_anon_guard before insert on public.feedback_messages
  for each row execute function public.feedback_anon_guard();
