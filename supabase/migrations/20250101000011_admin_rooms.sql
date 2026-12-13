-- Adds every user who currently holds admin_lounge.access to an admin room.
create or replace function public.add_lounge_staff_to_room(p_room uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.has_permission('admin_lounge.manage') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  insert into public.admin_room_members (room_id, user_id, added_by)
  select distinct p_room, ur.user_id, auth.uid()
  from public.user_roles ur
  join public.role_permissions rp on rp.role_id = ur.role_id
  join public.permissions p on p.id = rp.permission_id
  where p.code = 'admin_lounge.access'
  on conflict do nothing;
  get diagnostics n = row_count;
  perform public.write_audit('admin_lounge.room_sync', 'admin_room', p_room, jsonb_build_object('added', n));
  return n;
end $$;
revoke execute on function public.add_lounge_staff_to_room(uuid) from public, anon;
