-- Service-role helpers and scheduled maintenance.

create or replace function public.increment_download_count(p_resource uuid) returns void
language sql security definer set search_path = public as $$
  update public.resources set download_count = download_count + 1 where id = p_resource;
$$;
revoke execute on function public.increment_download_count(uuid) from public, anon, authenticated;
grant execute on function public.increment_download_count(uuid) to service_role;

-- Retention: processing previews older than 7 days are pruned from the table (storage objects
-- under resource-published/previews/ are removed by the same schedule via the storage API — see docs).
create or replace function public.prune_old_records() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.resource_files where kind = 'preview' and created_at < now() - interval '7 days'
    and id not in (select result_file_id from public.watermark_jobs where result_file_id is not null and created_at > now() - interval '7 days');
  delete from public.notifications where read_at is not null and created_at < now() - interval '180 days';
  delete from public.security_events where created_at < now() - interval '365 days' and severity = 'info';
  delete from public.rate_limit_hits where created_at < now() - interval '2 days';
end $$;
revoke execute on function public.prune_old_records() from public, anon, authenticated;

-- pg_cron is available on Supabase (enable under Database → Extensions). Skipped where unavailable.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('sb-deliver-announcements', '*/5 * * * *', 'select public.deliver_scheduled_announcements()');
    perform cron.schedule('sb-expire-moderation', '*/10 * * * *', 'select public.expire_moderation()');
    perform cron.schedule('sb-prune', '30 3 * * *', 'select public.prune_old_records()');
  end if;
exception when others then
  -- Never abort the schema install because of the optional scheduler; see docs/DEPLOYMENT.md.
  raise warning 'pg_cron setup skipped: %', sqlerrm;
end $$;
