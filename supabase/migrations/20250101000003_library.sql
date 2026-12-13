-- Digital library: categories, resources, files, versions, approvals, engagement, reports

create table public.resource_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  description text,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger resource_categories_updated before update on public.resource_categories
  for each row execute function public.set_updated_at();

create table public.resources (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null check (char_length(title) between 3 and 200),
  description text check (char_length(description) <= 4000),
  keywords text check (char_length(keywords) <= 500),
  education_level_id uuid references public.education_levels(id) on delete restrict,
  board_id uuid references public.boards(id) on delete restrict,
  university_id uuid references public.universities(id) on delete restrict,
  college_id uuid references public.colleges(id) on delete restrict,
  degree_program_id uuid references public.degree_programs(id) on delete restrict,
  department_id uuid references public.departments(id) on delete restrict,
  semester_id uuid references public.semesters(id) on delete restrict,
  subject_id uuid references public.subjects(id) on delete restrict,
  category_id uuid not null references public.resource_categories(id) on delete restrict,
  academic_year_id uuid references public.academic_years(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'pending_review', 'approved', 'rejected', 'published', 'unpublished', 'archived')),
  uploaded_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  rejection_reason text,
  revision_notes text,
  published_at timestamptz,
  original_file_id uuid,
  published_file_id uuid,
  file_format text,
  file_size_bytes bigint check (file_size_bytes >= 0),
  view_count bigint not null default 0,
  download_count bigint not null default 0,
  search_vector tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(keywords, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(description, '')), 'C')
  ) stored,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger resources_updated before update on public.resources
  for each row execute function public.set_updated_at();

create index resources_search_idx on public.resources using gin(search_vector);
create index resources_public_idx on public.resources(published_at desc) where status = 'published' and deleted_at is null;
create index resources_status_idx on public.resources(status, created_at desc);
create index resources_subject_idx on public.resources(subject_id);
create index resources_department_idx on public.resources(department_id);
create index resources_level_idx on public.resources(education_level_id);
create index resources_semester_idx on public.resources(semester_id);
create index resources_college_idx on public.resources(college_id);
create index resources_category_idx on public.resources(category_id);
create index resources_year_idx on public.resources(academic_year_id);
create index resources_views_idx on public.resources(view_count desc) where status = 'published';
create index resources_downloads_idx on public.resources(download_count desc) where status = 'published';
create index resources_uploader_idx on public.resources(uploaded_by);

create table public.resource_files (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  kind text not null check (kind in ('original', 'watermarked', 'restored', 'preview')),
  bucket text not null check (bucket in ('resource-originals', 'resource-published')),
  path text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text check (sha256 ~ '^[a-f0-9]{64}$'),
  page_count int,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (bucket, path)
);
create index resource_files_resource_idx on public.resource_files(resource_id, created_at desc);

alter table public.resources
  add constraint resources_original_file_fk foreign key (original_file_id) references public.resource_files(id) on delete set null,
  add constraint resources_published_file_fk foreign key (published_file_id) references public.resource_files(id) on delete set null;

create table public.resource_versions (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  version_no int not null,
  file_id uuid not null references public.resource_files(id) on delete restrict,
  action text not null check (action in ('original_uploaded', 'published_original', 'watermark_applied',
                                          'watermark_regenerated', 'watermark_removed', 'file_replaced', 'version_restored')),
  preset jsonb,
  note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (resource_id, version_no)
);

create table public.resource_approvals (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  from_status text not null,
  to_status text not null,
  note text,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index resource_approvals_resource_idx on public.resource_approvals(resource_id, created_at desc);

create table public.resource_bookmarks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, resource_id)
);

create table public.resource_views (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  viewed_at timestamptz not null default now()
);
create index resource_views_user_idx on public.resource_views(user_id, viewed_at desc);
create index resource_views_resource_idx on public.resource_views(resource_id, viewed_at desc);

create table public.resource_downloads (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  file_id uuid references public.resource_files(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  downloaded_at timestamptz not null default now()
);
create index resource_downloads_resource_idx on public.resource_downloads(resource_id, downloaded_at desc);
create index resource_downloads_time_idx on public.resource_downloads(downloaded_at desc);

create table public.resource_reports (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  reporter_id uuid references public.profiles(id) on delete set null,
  reason text not null check (reason in ('incorrect', 'incomplete', 'wrong_category', 'poor_quality', 'copyright', 'other')),
  details text check (char_length(details) <= 2000),
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now()
);
create index resource_reports_status_idx on public.resource_reports(status, created_at desc);

-- ---------------------------------------------------------------- lifecycle
-- Status may only change through transition_resource(); direct updates of status are refused.
create or replace function public.guard_resource_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;   -- service role (edge functions)
  if new.status is distinct from old.status and coalesce(current_setting('sb.transition', true), '') <> 'on' then
    raise exception 'Use transition_resource() to change status' using errcode = '42501';
  end if;
  if coalesce(current_setting('sb.transition', true), '') <> 'on' then
    -- workflow / counter / file columns are system-managed
    new.uploaded_by := old.uploaded_by;
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
    new.published_at := old.published_at;
    new.submitted_at := old.submitted_at;
    new.view_count := old.view_count;
    new.download_count := old.download_count;
    new.original_file_id := old.original_file_id;
    new.published_file_id := old.published_file_id;
    new.file_format := old.file_format;
    new.file_size_bytes := old.file_size_bytes;
    new.rejection_reason := old.rejection_reason;
  end if;
  return new;
end $$;
create trigger resources_guard before update on public.resources
  for each row execute function public.guard_resource_update();

create or replace function public.resource_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.status := 'draft';
    new.uploaded_by := auth.uid();
    new.view_count := 0;
    new.download_count := 0;
    new.original_file_id := null;
    new.published_file_id := null;
    new.published_at := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
  end if;
  if new.slug is null or new.slug = '' then
    new.slug := left(public.slugify(new.title), 80) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end if;
  return new;
end $$;
create trigger resources_before_insert before insert on public.resources
  for each row execute function public.resource_before_insert();

create or replace function public.transition_resource(p_resource uuid, p_to text, p_note text default null)
returns public.resources
language plpgsql security definer set search_path = public as $$
declare
  r public.resources;
  can_review boolean := public.has_permission('resources.approve');
  can_edit boolean := public.has_permission('resources.manage');
  is_owner boolean;
  allowed boolean := false;
  v_from text;
begin
  select * into r from public.resources where id = p_resource and deleted_at is null for update;
  if not found then raise exception 'Resource not found' using errcode = 'P0002'; end if;
  v_from := r.status;
  is_owner := r.uploaded_by = auth.uid() and public.has_permission('resources.create');

  allowed := case
    when r.status in ('draft', 'rejected') and p_to = 'pending_review' then is_owner or can_edit
    when r.status = 'rejected' and p_to = 'draft' then is_owner or can_edit
    when r.status = 'pending_review' and p_to in ('approved', 'rejected') then can_review
    when r.status = 'pending_review' and p_to = 'draft' then is_owner or can_review   -- withdraw / request revision
    when r.status in ('approved', 'unpublished') and p_to = 'published' then can_review
    when r.status = 'published' and p_to = 'unpublished' then can_review
    when r.status <> 'archived' and p_to = 'archived' then can_review
    when r.status = 'archived' and p_to = 'draft' then can_review                      -- restore
    else false
  end;
  if not allowed then
    raise exception 'Transition % -> % is not permitted', r.status, p_to using errcode = '42501';
  end if;
  if p_to = 'pending_review' and r.original_file_id is null then
    raise exception 'Upload a file before submitting for review' using errcode = 'P0001';
  end if;
  if p_to = 'published' and r.published_file_id is null then
    raise exception 'Generate a published version (watermarked or original) before publishing' using errcode = 'P0001';
  end if;
  if p_to = 'rejected' and coalesce(trim(p_note), '') = '' then
    raise exception 'A rejection reason is required' using errcode = 'P0001';
  end if;

  perform set_config('sb.transition', 'on', true);
  update public.resources set
    status = p_to,
    submitted_at = case when p_to = 'pending_review' then now() else submitted_at end,
    reviewed_by = case when p_to in ('approved', 'rejected', 'published') then auth.uid() else reviewed_by end,
    reviewed_at = case when p_to in ('approved', 'rejected', 'published') then now() else reviewed_at end,
    rejection_reason = case when p_to = 'rejected' then p_note when p_to = 'pending_review' then null else rejection_reason end,
    revision_notes = case when p_to = 'draft' and v_from = 'pending_review' then p_note else revision_notes end,
    published_at = case when p_to = 'published' then coalesce(published_at, now()) else published_at end
  where id = p_resource
  returning * into r;
  perform set_config('sb.transition', 'off', true);

  insert into public.resource_approvals(resource_id, from_status, to_status, note, actor_id)
  values (p_resource, v_from, p_to, p_note, auth.uid());
  perform public.write_audit('resource.' || p_to, 'resource', p_resource, jsonb_build_object('note', p_note));

  if p_to in ('approved', 'rejected', 'published') or (p_to = 'draft' and p_note is not null) then
    perform public.notify(r.uploaded_by, 'resource_review', 'Resource ' || replace(p_to, '_', ' ') || ': ' || r.title,
                          p_note, '/admin/library?resource=' || r.id);
  end if;
  return r;
end $$;
revoke execute on function public.transition_resource(uuid, text, text) from public, anon;

-- Notify interested students when a resource becomes published for the first time.
create or replace function public.notify_resource_published() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'published' and old.status is distinct from 'published' and old.published_at is null then
    insert into public.notifications(user_id, type, title, body, link)
    select p.id, 'new_resource', left('New resource: ' || new.title, 200), null, '/resources/' || new.slug
    from public.profiles p
    left join public.notification_preferences np on np.user_id = p.id
    where p.status = 'active'
      and coalesce(np.new_resources, true)
      and p.id is distinct from new.uploaded_by
      and (
        (new.subject_id is not null and exists (select 1 from public.resource_bookmarks b
              join public.resources r2 on r2.id = b.resource_id
              where b.user_id = p.id and r2.subject_id = new.subject_id))
        or (new.department_id is not null and p.department_id = new.department_id)
        or (new.department_id is null and new.education_level_id is not null and p.education_level_id = new.education_level_id)
      );
  end if;
  return new;
end $$;
create trigger resources_notify_published after update of status on public.resources
  for each row execute function public.notify_resource_published();

-- ---------------------------------------------------------------- engagement RPCs
create or replace function public.record_resource_view(p_resource uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.resources where id = p_resource and status = 'published' and deleted_at is null) then
    return;
  end if;
  -- one counted view per signed-in user per resource per hour
  if auth.uid() is not null and exists (select 1 from public.resource_views
       where user_id = auth.uid() and resource_id = p_resource and viewed_at > now() - interval '1 hour') then
    update public.resource_views set viewed_at = now()
     where id = (select id from public.resource_views where user_id = auth.uid() and resource_id = p_resource
                 order by viewed_at desc limit 1);
    return;
  end if;
  insert into public.resource_views(resource_id, user_id) values (p_resource, auth.uid());
  perform set_config('sb.transition', 'on', true);
  update public.resources set view_count = view_count + 1 where id = p_resource;
  perform set_config('sb.transition', 'off', true);
end $$;

create or replace function public.report_resource_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.reporter_id := auth.uid();
  new.status := 'open';
  new.handled_by := null;
  new.handled_at := null;
  perform public.enforce_rate_limit('resource_report', 10, interval '1 day');
  return new;
end $$;
create trigger resource_reports_guard before insert on public.resource_reports
  for each row execute function public.report_resource_guard();
