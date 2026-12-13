-- READ-ONLY inventory of a Supabase project. Changes nothing.
-- Paste into Dashboard → SQL Editor and Run. Each section returns a result set
-- (the SQL Editor shows the last one; run sections individually to see each, or read the combined row at the end).

-- 1. Is the S&B schema installed? (expect: user_roles_exists = true after installation)
select to_regclass('public.user_roles') is not null as user_roles_exists,
       to_regclass('public.roles')      is not null as roles_exists,
       to_regclass('public.profiles')   is not null as profiles_exists,
       (select count(*) from pg_tables where schemaname = 'public') as public_tables,
       (select count(*) from auth.users) as registered_accounts,
       (select count(*) from auth.users where email_confirmed_at is not null) as confirmed_accounts;

-- 2. Any existing tables/views in public (a different, pre-existing role system would show up here)
select table_name, table_type from information_schema.tables where table_schema = 'public' order by 1;

-- 3. Existing functions in public
select p.proname, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1;

-- 4. Custom enum types in public (e.g. an "app_role" enum from another template)
select t.typname, string_agg(e.enumlabel, ', ' order by e.enumsortorder) as labels
from pg_type t join pg_enum e on e.enumtypid = t.oid join pg_namespace n on n.oid = t.typnamespace
where n.nspname = 'public' group by 1;

-- 5. Triggers on auth.users
select tgname from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal;

-- 6. Storage buckets and storage policies
select id, public from storage.buckets order by 1;
select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' order by 1;

-- 7. Migration history recorded by the Supabase CLI / install.sql
select to_regclass('supabase_migrations.schema_migrations') is not null as migration_history_exists;
