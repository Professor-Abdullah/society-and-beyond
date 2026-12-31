-- Column- and table-level grants for objects introduced in 0016 so API column privileges match a
-- fresh full install exactly, whichever install path (CLI migrations, install.sql or upgrade bundle)
-- was used. Idempotent and additive; no RLS or policy is changed.
grant select (google_place_id) on public.colleges to anon, authenticated;
grant insert (google_place_id), update (google_place_id) on public.colleges to authenticated;
grant all on public.college_verification_usage to service_role;
