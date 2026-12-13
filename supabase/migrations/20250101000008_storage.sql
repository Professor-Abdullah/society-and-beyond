-- Storage buckets and policies.
-- resource-originals / resource-published: no student access at all; published files are
-- delivered through the secure-download Edge Function as 60-second signed URLs.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('resource-originals', 'resource-originals', false, 104857600, array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword', 'application/vnd.ms-powerpoint',
    'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'application/zip']),
  ('resource-published', 'resource-published', false, 104857600, null),
  ('resource-thumbnails', 'resource-thumbnails', true, 2097152, array['image/png', 'image/jpeg', 'image/webp']),
  ('announcements', 'announcements', false, 26214400, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
  ('profile-avatars', 'profile-avatars', true, 1048576, array['image/png', 'image/jpeg', 'image/webp']),
  ('platform-branding', 'platform-branding', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  ('request-attachments', 'request-attachments', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- originals: uploaders write into <resource_id>/..., staff read
create policy "originals upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'resource-originals'
    and (public.has_permission('resources.manage')
         or (public.has_permission('resources.create')
             and exists (select 1 from public.resources r
                          where r.id::text = (storage.foldername(name))[1]
                            and r.uploaded_by = auth.uid() and r.status in ('draft', 'rejected')))));
create policy "originals staff read" on storage.objects for select to authenticated
  using (bucket_id = 'resource-originals'
    and (public.has_permission('resources.view_all')
         or exists (select 1 from public.resources r
                     where r.id::text = (storage.foldername(name))[1] and r.uploaded_by = auth.uid())));

-- published derivatives: staff can read (preview/compare); writes only by Edge Functions (service role)
create policy "published staff read" on storage.objects for select to authenticated
  using (bucket_id = 'resource-published' and public.has_permission('resources.view_all'));

-- thumbnails
create policy "thumbnails write" on storage.objects for all to authenticated
  using (bucket_id = 'resource-thumbnails' and public.has_permission('resources.create'))
  with check (bucket_id = 'resource-thumbnails' and public.has_permission('resources.create'));

-- announcement attachments: readable when the announcement is live
create policy "announcement files read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'announcements'
    and exists (select 1 from public.announcement_attachments aa join public.announcements a on a.id = aa.announcement_id
                 where aa.path = storage.objects.name
                   and (public.announcement_is_live(a) or public.has_permission('announcements.manage'))));
create policy "announcement files write" on storage.objects for all to authenticated
  using (bucket_id = 'announcements' and public.has_permission('announcements.manage'))
  with check (bucket_id = 'announcements' and public.has_permission('announcements.manage'));

-- avatars: users manage files inside their own folder
create policy "avatars own" on storage.objects for all to authenticated
  using (bucket_id = 'profile-avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'profile-avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- branding: settings managers only (bucket is public-read for the logo)
create policy "branding write" on storage.objects for all to authenticated
  using (bucket_id = 'platform-branding' and public.has_permission('settings.manage'))
  with check (bucket_id = 'platform-branding' and public.has_permission('settings.manage'));

-- request attachments: requester's own folder; request managers read
create policy "request attachments own" on storage.objects for insert to authenticated
  with check (bucket_id = 'request-attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "request attachments read" on storage.objects for select to authenticated
  using (bucket_id = 'request-attachments'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.has_permission('requests.manage')));
