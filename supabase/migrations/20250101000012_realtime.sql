-- Enable Supabase Realtime (postgres_changes) for chat and notifications.
-- Realtime applies each table's RLS SELECT policies per subscriber, so students never receive
-- admin_messages events and users only receive their own notifications.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['discussion_messages', 'discussion_replies', 'admin_messages', 'notifications'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
