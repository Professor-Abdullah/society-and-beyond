# S&B — PU Affiliate Network: Architecture

## 1. Reference inspection

Both reference URLs (`…lovable.app/` and `…lovable.app/admin`) answer with an HTTP 302 to
`lovable.dev/auth-bridge`, meaning the preview is private and cannot be inspected without a
Lovable login. The design is therefore built from the written brief: navy/white palette, serif
headings, sans-serif body, rounded cards, subtle shadows.

**Logo:** the original logo could not be retrieved. Following the brief, the platform uses clean
text branding ("S&B" + "PU AFFILIATE NETWORK") until a Super Admin uploads the original logo in
*Admin → Platform Settings*. The uploaded file goes to the `platform-branding` bucket; its URL is
stored in `platform_settings.branding.logo_url` and is then used by the header, footer, login pages,
dashboard and the watermark engine.

## 2. System overview

```
Browser (React + TS + Vite + Tailwind, deployed on Vercel)
   │  supabase-js (anon key + user JWT)
   ▼
Supabase
   ├─ Auth            email/password, verification, reset
   ├─ PostgreSQL      single source of truth, RLS on every table
   ├─ Realtime        postgres_changes on discussion_messages, admin_messages, notifications (RLS-filtered)
   ├─ Storage         private buckets; access through RLS or short-lived signed URLs
   └─ Edge Functions  privileged work (service role stays server-side)
        ├─ watermark          apply / remove / regenerate watermark (background via EdgeRuntime.waitUntil)
        ├─ secure-download    authorise, log, return 60-second signed URL
        └─ admin-users        role assignment, suspension (Super Admin / users.manage)
```

The browser never receives the service-role key. All privileged writes are either
(a) checked by RLS using `public.has_permission()` or (b) executed in an Edge Function that
re-verifies the caller's JWT and permissions from the database.

## 3. Routes

Public: `/`, `/matric`, `/intermediate`, `/bs-programs`, `/departments`, `/departments/:slug`,
`/library`, `/resources/:slug`, `/updates`, `/updates/:slug`, `/about`, `/contact`, `/privacy`,
`/terms`, `/guidelines`.

Auth: `/login`, `/register`, `/forgot-password`, `/reset-password`.

Student (signed in): `/account` (profile, bookmarks, history, data export, deletion request),
`/discussion`, `/requests`, `/notifications`.

Admin (`/admin/*`, permission-gated menu and RLS-gated data): overview, users, admins,
library, upload, approvals, categories, institutions, programs, subjects, discussion, lounge,
requests, announcements, scholarships, moderation, watermark, analytics, audit, settings.

## 4. Database

See `supabase/migrations/*.sql` for the exact DDL. Summary:

| Area | Tables |
|---|---|
| Identity | profiles, roles, permissions, user_roles, role_permissions |
| Academic | education_levels, boards, universities, colleges, degree_programs, departments, semesters, subjects, academic_years |
| Library | resource_categories, resources, resource_files, resource_versions, resource_approvals, resource_bookmarks, resource_views, resource_downloads, resource_reports |
| Watermark | watermark_presets, watermark_jobs, document_processing_logs |
| Discussion | discussion_rooms, discussion_messages, discussion_replies, discussion_reads, message_reports, user_mutes, moderation_actions |
| Admin chat | admin_rooms, admin_room_members (holds last_read_at), admin_messages |
| Support | resource_requests, resource_request_responses, feedback_messages |
| Updates | announcements, announcement_attachments, notifications, notification_preferences |
| System | audit_logs, platform_settings, security_events, rate_limit_hits, account_deletion_requests |

Conventions: UUID PKs (`gen_random_uuid()`), `created_at/updated_at` with trigger, soft delete
(`deleted_at`) on user content, `ON DELETE RESTRICT` for academic structure referenced by resources,
`CHECK` constraints for enumerated states, GIN full-text index on `resources.search_vector`.

Academic hierarchy (optional links where a level does not need them):
`education_level → board | university → college → degree_program → department → semester → subject → resource_category → resource`.

### Resource lifecycle

`draft → pending_review → approved | rejected → published → (unpublished | archived)`;
`rejected → draft` (edit and resubmit). A trigger validates transitions, stamps reviewer/time,
writes `resource_approvals` and `audit_logs`, and notifies the uploader.

### File/version model (reversible watermark)

- `resource_files` — every physical file. `kind ∈ {original, watermarked, restored}`, bucket, path,
  sha256, size, mime.
- The **original** is uploaded to the private `resource-originals` bucket and never modified.
- `resource_versions` — a numbered history: `(resource_id, version_no, file_id, action, preset snapshot, created_by)`.
- `resources.published_file_id` points to the file students receive.
- *Apply / Regenerate*: Edge Function reads the original, renders the watermark with pdf-lib,
  writes a new derivative to `resource-published`, adds a version, repoints `published_file_id`.
- *Remove*: copies the untouched original into `resource-published` (kind `restored`), adds a
  version, repoints. No pixel erasure is ever attempted, and only the platform's own derivatives
  are affected.

## 5. Security model

- RLS enabled on every table; default deny.
- `has_permission(code)`, `has_any_role()`, `is_staff()` are `SECURITY DEFINER` SQL functions with a
  fixed `search_path`, reading `user_roles` / `role_permissions`.
- `user_roles` writes are allowed only for holders of `roles.manage`; a trigger also blocks granting
  `super_admin` unless the caller is a Super Admin and blocks self-modification.
- `profiles` update policy + trigger prevent users from changing `status`, `email` or privileged columns.
- Students read only `resources` with `status='published'` and `deleted_at is null`.
- `resource-originals` bucket: no student policy at all. Staff with `resources.manage` only.
- `resource-published`: no direct select policy for students; downloads go through `secure-download`,
  which checks publication status and issues a 60-second signed URL.
- Admin Lounge: `admin_*` tables require `has_permission('admin_lounge.access')` *and* room membership.
  Realtime `postgres_changes` applies the same RLS, so students receive no events.
- Mutes and suspension: discussion insert policy calls `can_post_discussion()`; a trigger enforces
  rate limits (5 messages / 30 s, 10 resource requests / 24 h) and logs `security_events`.
- Account status, restriction and email can only change through `moderate()` (with rank checks: nobody
  moderates an equal or higher role; Super Admins cannot be moderated) or by `users.manage` holders on
  lower-ranked accounts. Email always mirrors `auth.users`.
- Anonymous visitors get column-level SELECT on `resources` (no uploader/reviewer/file-pointer columns).
  Views are counted for signed-in users only (deduplicated hourly); downloads are counted by `secure-download`.
- Functions are executable by `PUBLIC` by default in PostgreSQL, so every privileged RPC revokes `PUBLIC`
  and grants `authenticated` explicitly; a test asserts no other SECURITY DEFINER RPC is callable by `anon`.
- An independent review of the migrations found 2 high, 4 medium and 9 low issues; all high/medium and most
  low findings are fixed in `20250101000013_hardening.sql` with regression tests (see DEVELOPMENT_STATUS.md).
- Inputs validated with zod in the browser and with CHECK constraints / length limits in SQL.
  React escapes output; no `dangerouslySetInnerHTML` is used.
- First Super Admin: manual SQL bootstrap (see README). Registration always creates a `student`.

## 6. Roadmap

Phases 1–9 from the brief. Progress, test results and known gaps are tracked in
`DEVELOPMENT_STATUS.md`.
