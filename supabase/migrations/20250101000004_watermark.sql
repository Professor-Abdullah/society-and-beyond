-- Watermark presets, processing jobs and logs

create table public.watermark_presets (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 2 and 80),
  mode text not null default 'text' check (mode in ('text', 'logo', 'logo_text')),
  text text check (char_length(text) <= 120),
  font text not null default 'helvetica_bold'
    check (font in ('helvetica', 'helvetica_bold', 'times', 'times_bold', 'courier', 'courier_bold')),
  color text not null default '#0B1F3A' check (color ~* '^#[0-9a-f]{6}$'),
  opacity numeric(3,2) not null default 0.15 check (opacity between 0.02 and 1),
  size int not null default 48 check (size between 8 and 200),          -- font size in pt / logo width in % of page *2
  rotation int not null default 45 check (rotation between -180 and 180),
  position text not null default 'center'
    check (position in ('center', 'top_left', 'top_center', 'top_right', 'bottom_left', 'bottom_center', 'bottom_right')),
  tiled boolean not null default false,
  tile_gap int not null default 180 check (tile_gap between 60 and 600),
  pages text not null default 'all' check (pages in ('all', 'first', 'odd', 'even', 'custom')),
  page_list text check (page_list is null or page_list ~ '^[0-9]+(-[0-9]+)?(,[0-9]+(-[0-9]+)?)*$'),
  logo_path text,                              -- object path in platform-branding; null = platform logo setting
  is_default boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (mode = 'logo' or coalesce(char_length(text), 0) > 0)
);
create unique index watermark_presets_one_default on public.watermark_presets(is_default) where is_default;
create trigger watermark_presets_updated before update on public.watermark_presets
  for each row execute function public.set_updated_at();

create table public.watermark_jobs (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  action text not null check (action in ('preview', 'apply', 'regenerate', 'remove', 'publish_original')),
  source_file_id uuid references public.resource_files(id) on delete set null,
  preset_id uuid references public.watermark_presets(id) on delete set null,
  options jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  progress int not null default 0 check (progress between 0 and 100),
  result_file_id uuid references public.resource_files(id) on delete set null,
  error text,
  requested_by uuid references public.profiles(id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index watermark_jobs_resource_idx on public.watermark_jobs(resource_id, created_at desc);
create index watermark_jobs_status_idx on public.watermark_jobs(status, created_at);

create table public.document_processing_logs (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.watermark_jobs(id) on delete cascade,
  resource_id uuid references public.resources(id) on delete cascade,
  level text not null default 'info' check (level in ('info', 'warning', 'error')),
  message text not null,
  details jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index document_processing_logs_resource_idx on public.document_processing_logs(resource_id, created_at desc);
