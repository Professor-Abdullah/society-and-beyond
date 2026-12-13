-- Resource requests and announcements

create table public.resource_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid references public.profiles(id) on delete set null,
  title text not null check (char_length(title) between 5 and 200),
  description text not null check (char_length(description) between 10 and 3000),
  request_type text not null default 'notes'
    check (request_type in ('notes', 'books', 'past_papers', 'assignments', 'slides', 'subject_material', 'other')),
  education_level_id uuid references public.education_levels(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  semester_id uuid references public.semesters(id) on delete set null,
  subject_id uuid references public.subjects(id) on delete set null,
  attachment_path text,
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'fulfilled', 'rejected')),
  assigned_to uuid references public.profiles(id) on delete set null,
  fulfilled_resource_id uuid references public.resources(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index resource_requests_requester_idx on public.resource_requests(requester_id, created_at desc);
create index resource_requests_status_idx on public.resource_requests(status, created_at desc);
create trigger resource_requests_updated before update on public.resource_requests
  for each row execute function public.set_updated_at();

create table public.resource_request_responses (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.resource_requests(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  body text not null check (char_length(body) between 1 and 3000),
  status_change text check (status_change in ('pending', 'in_progress', 'fulfilled', 'rejected')),
  created_at timestamptz not null default now()
);
create index resource_request_responses_request_idx on public.resource_request_responses(request_id, created_at);

create or replace function public.resource_request_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.requester_id := auth.uid();
  new.status := 'pending'; new.assigned_to := null; new.fulfilled_resource_id := null;
  if not exists (select 1 from public.profiles where id = auth.uid() and status = 'active') then
    raise exception 'Account is not active' using errcode = '42501';
  end if;
  perform public.enforce_rate_limit('resource_request', 10, interval '1 day');
  return new;
end $$;
create trigger resource_requests_before_insert before insert on public.resource_requests
  for each row execute function public.resource_request_before_insert();

-- Requesters can only edit text of their own pending requests; staff changes go through respond_to_request().
create or replace function public.resource_request_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce(current_setting('sb.request_update', true), '') = 'on' then return new; end if;
  if old.requester_id <> auth.uid() or old.status <> 'pending' then
    raise exception 'Request can no longer be edited' using errcode = '42501';
  end if;
  new.status := old.status; new.assigned_to := old.assigned_to; new.fulfilled_resource_id := old.fulfilled_resource_id;
  new.requester_id := old.requester_id;
  return new;
end $$;
create trigger resource_requests_before_update before update on public.resource_requests
  for each row execute function public.resource_request_before_update();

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

-- ---------------------------------------------------------------- announcements
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null check (char_length(title) between 3 and 200),
  summary text check (char_length(summary) <= 400),
  body text not null check (char_length(body) <= 20000),
  category text not null check (category in ('date_sheets', 'examination_updates', 'results', 'university_notices',
                                             'admissions', 'scholarships', 'merit_lists', 'educational_opportunities',
                                             'student_notices')),
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'published', 'unpublished', 'archived')),
  is_pinned boolean not null default false,
  publish_at timestamptz,
  expires_at timestamptz,
  target_education_level_id uuid references public.education_levels(id) on delete set null,
  target_department_id uuid references public.departments(id) on delete set null,
  external_url text check (external_url is null or external_url ~* '^https://'),
  -- scholarships & admissions
  eligibility text check (char_length(eligibility) <= 2000),
  deadline date,
  institution text check (char_length(institution) <= 200),
  notified_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(summary, '') || ' ' || coalesce(body, '')), 'B')
  ) stored,
  check (expires_at is null or publish_at is null or expires_at > publish_at),
  check (status <> 'scheduled' or publish_at is not null)
);
create index announcements_public_idx on public.announcements(is_pinned desc, publish_at desc) where status in ('published', 'scheduled');
create index announcements_category_idx on public.announcements(category, publish_at desc);
create index announcements_search_idx on public.announcements using gin(search_vector);
create trigger announcements_updated before update on public.announcements
  for each row execute function public.set_updated_at();

create table public.announcement_attachments (
  id uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  file_name text not null,
  path text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Visible = published, or scheduled and its time has come; not expired.
create or replace function public.announcement_is_live(a public.announcements) returns boolean
language sql stable as $$
  select a.status in ('published', 'scheduled')
     and (a.publish_at is null or a.publish_at <= now())
     and (a.expires_at is null or a.expires_at > now())
$$;

create or replace function public.announcement_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    if new.slug is null or new.slug = '' then
      new.slug := left(public.slugify(new.title), 80) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    end if;
  end if;
  new.updated_by := auth.uid();
  if new.status = 'published' and new.publish_at is null then new.publish_at := now(); end if;
  return new;
end $$;
create trigger announcements_before_write before insert or update on public.announcements
  for each row execute function public.announcement_before_write();

-- Fan-out notifications once an announcement goes live (immediately, or via deliver_scheduled_announcements()).
create or replace function public.deliver_announcement(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.announcements;
begin
  select * into a from public.announcements where id = p_id and notified_at is null for update;
  if not found or not public.announcement_is_live(a) then return; end if;
  insert into public.notifications(user_id, type, title, body, link)
  select p.id, 'announcement', left(a.title, 200), left(a.summary, 500), '/updates/' || a.slug
  from public.profiles p
  left join public.notification_preferences np on np.user_id = p.id
  where p.status = 'active' and coalesce(np.announcements, true)
    and (a.target_education_level_id is null or p.education_level_id = a.target_education_level_id)
    and (a.target_department_id is null or p.department_id = a.target_department_id);
  update public.announcements set notified_at = now() where id = p_id;
end $$;
revoke execute on function public.deliver_announcement(uuid) from public, anon, authenticated;

create or replace function public.announcement_after_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.notified_at is null and public.announcement_is_live(new) then
    perform public.deliver_announcement(new.id);
  end if;
  perform public.write_audit('announcement.' || lower(tg_op), 'announcement', new.id, jsonb_build_object('status', new.status));
  return null;
end $$;
create trigger announcements_after_write after insert or update of status, publish_at, expires_at on public.announcements
  for each row execute function public.announcement_after_write();

create or replace function public.deliver_scheduled_announcements() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from public.announcements
            where notified_at is null and status = 'scheduled' and publish_at <= now()
              and (expires_at is null or expires_at > now())
  loop
    perform public.deliver_announcement(r.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.deliver_scheduled_announcements() from public, anon, authenticated;
