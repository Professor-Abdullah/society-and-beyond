-- S&B PU Affiliate Network — identity and academic structure
-- gen_random_uuid() is built into PostgreSQL 13+

-- ---------------------------------------------------------------- helpers
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.slugify(txt text) returns text
language sql immutable as $$
  select trim(both '-' from regexp_replace(lower(coalesce(txt, '')), '[^a-z0-9]+', '-', 'g'))
$$;

-- ---------------------------------------------------------------- identity
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z_]+$'),
  name text not null,
  description text,
  rank int not null default 0,            -- higher = more privileged
  created_at timestamptz not null default now()
);

create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z_]+\.[a-z_]+$'),
  description text,
  created_at timestamptz not null default now()
);

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text check (char_length(full_name) <= 120),
  avatar_url text check (char_length(avatar_url) <= 500),
  education_level_id uuid,
  board_id uuid,
  university_id uuid,
  college_id uuid,
  degree_program_id uuid,
  department_id uuid,
  semester_id uuid,
  status text not null default 'active' check (status in ('active', 'suspended', 'deactivated')),
  suspended_until timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();

create table public.user_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role_id uuid not null references public.roles(id) on delete restrict,
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, role_id)
);
create index user_roles_role_idx on public.user_roles(role_id);

-- ---------------------------------------------------------------- academic structure
create table public.education_levels (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  uses_semesters boolean not null default false,
  uses_university boolean not null default false,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.boards (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  city text,
  website_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.universities (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  short_name text,
  website_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.colleges (
  id uuid primary key default gen_random_uuid(),
  university_id uuid references public.universities(id) on delete restrict,
  name text not null,
  slug text not null unique,
  city text,
  address text,
  is_affiliated boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (university_id, name)
);
create index colleges_university_idx on public.colleges(university_id);

create table public.degree_programs (
  id uuid primary key default gen_random_uuid(),
  education_level_id uuid not null references public.education_levels(id) on delete restrict,
  name text not null,
  slug text not null unique,
  short_name text,
  duration_terms int check (duration_terms between 1 and 16),
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index degree_programs_level_idx on public.degree_programs(education_level_id);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  degree_program_id uuid references public.degree_programs(id) on delete restrict,
  name text not null,
  slug text not null unique,
  description text,
  is_active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index departments_program_idx on public.departments(degree_program_id);

-- semesters also models "classes" (Class 9, First Year) for school levels
create table public.semesters (
  id uuid primary key default gen_random_uuid(),
  education_level_id uuid not null references public.education_levels(id) on delete restrict,
  name text not null,
  slug text not null,
  number int not null check (number between 1 and 16),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (education_level_id, slug)
);

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  education_level_id uuid references public.education_levels(id) on delete restrict,
  department_id uuid references public.departments(id) on delete restrict,
  semester_id uuid references public.semesters(id) on delete restrict,
  name text not null,
  slug text not null unique,
  code text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index subjects_department_idx on public.subjects(department_id);
create index subjects_level_idx on public.subjects(education_level_id);
create index subjects_semester_idx on public.subjects(semester_id);

create table public.academic_years (
  id uuid primary key default gen_random_uuid(),
  label text not null unique check (label ~ '^[0-9]{4}(-[0-9]{2,4})?$'),
  start_year int not null check (start_year between 1990 and 2100),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['education_levels','boards','universities','colleges','degree_programs',
                           'departments','semesters','subjects']
  loop
    execute format('create trigger %I_updated before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

alter table public.profiles
  add constraint profiles_level_fk foreign key (education_level_id) references public.education_levels(id) on delete set null,
  add constraint profiles_board_fk foreign key (board_id) references public.boards(id) on delete set null,
  add constraint profiles_university_fk foreign key (university_id) references public.universities(id) on delete set null,
  add constraint profiles_college_fk foreign key (college_id) references public.colleges(id) on delete set null,
  add constraint profiles_program_fk foreign key (degree_program_id) references public.degree_programs(id) on delete set null,
  add constraint profiles_department_fk foreign key (department_id) references public.departments(id) on delete set null,
  add constraint profiles_semester_fk foreign key (semester_id) references public.semesters(id) on delete set null;

-- ---------------------------------------------------------------- authorization functions
create or replace function public.has_permission(p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_id = ur.role_id
    join public.permissions p on p.id = rp.permission_id
    join public.profiles pr on pr.id = ur.user_id
    where ur.user_id = auth.uid()
      and pr.status = 'active'
      and p.code = p_code
  )
$$;

create or replace function public.has_role(p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and r.code = p_code
  )
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    join public.profiles pr on pr.id = ur.user_id
    where ur.user_id = auth.uid() and r.code <> 'student' and pr.status = 'active'
  )
$$;

create or replace function public.my_permissions() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct p.code
  from public.user_roles ur
  join public.role_permissions rp on rp.role_id = ur.role_id
  join public.permissions p on p.id = rp.permission_id
  join public.profiles pr on pr.id = ur.user_id
  where ur.user_id = auth.uid() and pr.status = 'active'
$$;

-- ---------------------------------------------------------------- new user bootstrap
-- Every sign-up becomes a student. Metadata from the client is used only for display name.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, left(coalesce(new.raw_user_meta_data->>'full_name', ''), 120));
  insert into public.user_roles (user_id, role_id)
  select new.id, id from public.roles where code = 'student';
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users can edit their own descriptive fields only.
create or replace function public.protect_profile_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;  -- service role / SQL editor
  if not public.has_permission('users.manage') then
    new.status := old.status;
    new.suspended_until := old.suspended_until;
    new.email := old.email;
    new.id := old.id;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

create trigger profiles_protect before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- Role grants: only roles.manage, never self, super_admin only by super_admin.
create or replace function public.guard_user_roles() returns trigger
language plpgsql security definer set search_path = public as $$
declare target_role text;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  select code into target_role from public.roles where id = coalesce(new.role_id, old.role_id);
  if coalesce(new.user_id, old.user_id) = auth.uid() then
    raise exception 'You cannot change your own roles' using errcode = '42501';
  end if;
  if target_role = 'super_admin' and not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can grant or revoke Super Admin' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then new.granted_by := auth.uid(); end if;
  return coalesce(new, old);
end $$;

create trigger user_roles_guard before insert or update or delete on public.user_roles
  for each row execute function public.guard_user_roles();
