# Development status

Last updated: 2026-12-13

Status labels:
- **Tested locally**: covered by automated tests that passed in this repository (`npm test`).
- **Built**: implemented, typechecks and compiles, but not yet exercised against a live Supabase project or in a browser.
- **Production**: verified on the deployed site (none yet; nothing has been deployed).

## Environment used

Windows, Node.js 26.13.1, npm 11.20.0. Docker, the Supabase CLI, psql and Deno were **not** available. Database tests ran on PGlite 0.6.3, which is real PostgreSQL compiled to WASM, with Supabase's `auth` and `storage` schemas and API roles emulated (see `tests/db/harness.mjs`).

A live Supabase project is configured in `.env` (`ujbevalgyeejxhpwbzao.supabase.co`, publishable anon key). Only read-only, anon-key requests were made against it. No browser session was available to this environment.

## Latest results (2026-12-13)

| Check | Result |
|---|---|
| `npm test` (database + documents + frontend access logic + install bundle) | **91 passed, 0 failed** |
| `npm run typecheck` (frontend + Edge Functions) | pass |
| `npm run build` | pass |
| Migrations 0001–0014 apply cleanly; `supabase/setup/install.sql` installs 48 tables, 0 without RLS, refuses a second run | pass (PGlite) |
| Live project: Auth endpoint reachable, email provider on, email confirmation required | **checked live** (`/auth/v1/settings`) |
| Live project: database schema installed | **NO.** All tables return 404 / `PGRST205`. This is the reason no account can reach `/admin` |
| `npm run verify:live` against the live project | ran: stops at check 0 (`PGRST205 … platform_settings`) until the schema is installed |
| Production verification | **not done** |

## Platform-wide auth/authorization fix: migration 0015 (latest)

**Live diagnosis (read-only anon requests, 2026-12-13):** the schema is now installed on `ujbevalgyeejxhpwbzao`, but every API table request fails with `42501 permission denied for table …`. Examples: `platform_settings`, `education_levels`, `resource_categories`, `announcements`, `roles`, and `user_roles` / `profiles` at login. The only table that works is `resources`, which had an explicit column grant. Function EXECUTE works as intended.

**Root cause:** the migrations relied on Supabase's legacy default privileges, which newer projects no longer apply. The local harness emulated those defaults, so the gap was invisible in tests. It affected every visitor, student and staff account. It was not specific to any one account.

**Fix: migration `20250101000015_explicit_grants_and_access.sql`.** It is idempotent and deletes no data.
- Explicit least-privilege grants for every table:
  - `anon`: public reads plus the contact-form insert only.
  - `authenticated`: per-table operations, with column-level UPDATE on `profiles`, `resources`, `notifications`, `discussion_messages`, `resource_requests`, `admin_room_members` and others.
  - `service_role`: all (Edge Functions).
- The migration first revokes existing API grants, so legacy and strict projects end up with identical privileges. Future tables get nothing by default.
- Explicit EXECUTE on the RLS helper functions.
- `get_my_access()`: a single permission-resolution RPC for every role. It returns only the caller's data and repairs a missing profile or student role for the caller. The frontend uses it instead of three direct table queries, on login, refresh and token refresh.
- `handle_new_user()` is idempotent. Email changes in `auth.users` now sync to `profiles`.
- `guard_user_roles` got one narrow exception: an account with no role may receive **student** for itself (self-repair). It can never grant any other role; tested.
- All SECURITY DEFINER functions pin `search_path = public, pg_temp`.
- Existing accounts without a profile or role are repaired (student only). The existing Super Admin is untouched.

**Delivery:** `supabase/setup/upgrade-0015.sql` for the SQL Editor (prerequisite check, idempotent, records the migration), or `npx supabase db push`.

**Tests: 120 passed, 0 failed (local).** The harness now emulates a project *without* auto-grants, matching production.

| Scenario | Result (local) |
|---|---|
| Production error reproduced before upgrade (`permission denied for table user_roles/profiles/platform_settings`) | pass |
| Upgrade from 0001–0014 + existing Super Admin: applies, idempotent, Super Admin kept, privileges identical to a fresh install | pass |
| A. Registration → profile + student → `get_my_access`; metadata cannot request a role | pass |
| B. Existing student login is stable; ordinary student actions work under explicit grants | pass |
| C. Moderator: exactly 4 permissions; can moderate; cannot upload | pass |
| D. Content Manager: exactly 4 permissions; uploads as draft; cannot moderate | pass |
| E. Administrator: exactly 17 permissions; no `roles.manage`; cannot assign roles | pass |
| F. Super Admin: all 22 permissions | pass |
| G. Grant / revoke reflected on next resolution; self-grant blocked; Super Admin assignment cannot be removed by others or by self | pass |
| H. Repeated resolution (login / reload / token refresh) is stateless; suspension removes permissions immediately | pass (DB level). Browser token-refresh timing: not tested |
| I. Missed trigger self-heals under 5 parallel requests (one profile, one role); duplicate events idempotent; 20 concurrent registrations → 20 profiles + 20 roles; self-heal cannot obtain staff roles | pass. PGlite serialises transactions, so this tests idempotency, not true parallel commits |
| Audit: no TRUNCATE/REFERENCES/TRIGGER for API roles; anon writes only `feedback_messages`; `rate_limit_hits` unexposed; protected columns not updatable; every exposed table has RLS; every SECURITY DEFINER function pins search_path; legacy = strict privilege matrix | pass |

**Live project:** `npm run verify:live` (anonymous mode) currently fails at check 0 with `42501 … platform_settings` and names migration 0015 as the fix. The upgrade has **not** been applied to the live project yet, so nothing is verified there.

## Bootstrap error `42P01: relation "public.user_roles" does not exist` (follow-up)

- **Cause:** the bootstrap SQL was run before the schema was installed. A read-only re-probe of the live project confirmed that `roles`, `permissions`, `role_permissions`, `user_roles`, `profiles`, `platform_settings` and `education_levels` all return `PGRST205`, and `my_permissions()` and `bootstrap_super_admin()` return `PGRST202`. **No migrations have been applied.**
- **Schema check:** the README SQL matches the local schema (`public.user_roles(user_id → profiles.id, role_id → roles.id)`, PK `(user_id, role_id)`). No other role system exists in the repository, and there is no `schema.sql` or `seed.sql`; seeds are in migration 0009.
- **Changes:**
  - README now documents the real role tables and the order install → backfill → bootstrap. A test runs every README SQL block against a freshly installed schema.
  - `install.sql` preflight now aborts, changing nothing, if any of its 48 tables, 1 view, 57 function names, 1 auth trigger, 10 storage policies or 7 buckets already exist.
  - The installer reloads the PostgREST schema cache after commit.
  - New read-only `supabase/setup/inspect.sql`.
- **Tests:** 94 passed locally, including: registered-before-install → install → `backfill_profiles()` → `bootstrap_super_admin()`; ordinary users stay students and cannot self-promote; second install refused with no duplicate roles or policies; install aborts on a pre-existing template `profiles` / `has_role(uuid, app_role)` / public `resource-originals` bucket.
- **Live status:** not yet installed or bootstrapped. Nothing has been verified on the live project.

## Admin access fix (previous update)

**Root causes found**
1. The schema was never applied to the live Supabase project, so `user_roles` and `profiles` do not exist there and nobody can have a staff role.
2. A client race condition: after `signInWithPassword`, the session was set immediately but roles loaded in a deferred callback, while `loading` was already `false`. `/admin` was then evaluated with `roles = []`, and even a Super Admin was redirected to `/account` without an explanation.
3. Role-load failures were silently treated as "student".
4. The README bootstrap `INSERT` was correct for the schema but silently inserted nothing on a typo or an unconfirmed account.

**Changes**
- `AuthContext`: `loading` stays true until the session is known **and** roles and permissions are loaded for that exact user. Stale results from an earlier user or request are ignored, and load errors are exposed as `error`. `INITIAL_SESSION` restores the session after a refresh.
- `RequireStaff`: shows a spinner while loading, redirects to `/login?next=…` when signed out, shows an error panel with Retry / Sign out when roles fail to load, and explains "Dashboard access is for S&B staff" to students instead of silently redirecting.
- `LoginPage`: redirects only after roles load, honours `next` (same-origin paths only), and shows distinct messages for wrong password, unconfirmed email, rate limit and network errors.
- Migration `0014`: `bootstrap_super_admin(email)` (SQL Editor only, single use, confirmed accounts only, audited) and `backfill_profiles()`. EXECUTE is revoked from anon, authenticated and service_role.
- pg_cron setup can no longer abort the schema install.
- `supabase/setup/install.sql` (`npm run setup:sql`): one-transaction install for the SQL Editor.
- `scripts/verify-live.mjs` (`npm run verify:live`): live checks of the 7 scenarios using real test accounts.
- Guide: `docs/FIRST_SUPER_ADMIN.md`.

**Scenario results**

| # | Scenario | Tested locally (automated) | Live project | Browser |
|---|---|---|---|---|
| 1 | Unauthenticated user opens `/admin` | pass: decision `login` → `/login?next=%2Fadmin` | n/a (no schema) | not run |
| 2 | Redirect to login and back via `next` | pass: `postLoginTarget`; open-redirect attempts rejected | invalid-password rejection: pending (`verify:live` stops at check 0) | not run |
| 3 | Student logs in, still cannot access `/admin` | pass: guard `forbidden`; DB: roles = [student], no permissions, dashboard RPC refused, 0 admin rooms/messages | pending | not run |
| 4 | Super Admin logs in and accesses `/admin` | pass: bootstrap grants super_admin + all permissions + lounge membership; guard `allow`; race state stays `loading`, never `forbidden` | pending | not run |
| 5 | Super Admin opens Admin Lounge | pass: lounge message persisted and readable by admin; student sees nothing (RLS) | pending (`verify:live` also tests Realtime) | not run |
| 6 | Student opens Open Academic Discussion | pass: post persisted, author enforced, reply notification | pending (Realtime in `verify:live`) | not run |
| 7 | Refresh preserves session | pass: guard waits while the session is being restored | pending (`verify:live` reloads the stored session + refresh token) | not run |

"Pending" means the check exists but cannot pass until the schema is installed (`docs/FIRST_SUPER_ADMIN.md` steps 1–4), and the test accounts must be created by the project owner. Bootstrap security tests (all pass locally): students and anon cannot execute the bootstrap; unknown and unconfirmed emails are rejected; the function is single-use; later sign-ups remain students.

**Dashboard sections present after login** (permission-filtered menu, all wired to real queries/RPCs): Overview, Users, Admin Management, Digital Library, Upload Resources, Pending Approvals, Resource Categories, Universities & Colleges (affiliate college management with activate/deactivate), Departments & Programs, Subjects & Semesters, Academic Discussion (rooms), Admin Lounge (`/admin/lounge`), Resource Requests, Announcements, Scholarships & Admissions, Reports & Moderation, Watermark Manager, Analytics, Audit Logs, Platform Settings. The Open Academic Discussion is at `/discussion`. These pages have been built and typechecked but not yet viewed in a browser against live data.
## Features

| Feature | Status | Notes |
|---|---|---|
| Database schema, migrations, reference data | Tested locally | 13 migrations; all required entities plus `discussion_reads`, `rate_limit_hits`, `feedback_messages`, `account_deletion_requests` |
| RLS policies and role/permission model | Tested locally | 5 roles, 22 permissions, `has_permission()`; independent review findings fixed |
| Super Admin bootstrap | Tested locally (SQL path) | README "First Super Admin" |
| Auth UI: register, login, logout, verify, reset | Built | Uses Supabase Auth; emails need a live project + SMTP |
| Profiles: edit, avatar, academic details | Built (column protections tested locally) | |
| Homepage (hero, search, levels, recent resources, updates, scholarships, about, benefits, footer) | Built | All content from the database |
| Matric / Intermediate / BS & ADP pages, Departments | Built | Lists come from the database |
| Digital Library: search, filters, sort, pagination, bookmarks, history, related, preview, report | Built (queries' RLS tested locally) | Full-text search on `search_vector`, 12 per page |
| Upload with progress, MIME sniffing, size limit, SHA-256 | Tested locally (core) / Built (HTTP + Storage) | `documents` → `finalize` |
| Approval workflow (draft → review → approved/rejected → published, revision, archive, restore, soft delete) | Tested locally | `transition_resource()` |
| Watermark engine (text, logo, logo+text, position, opacity, size, rotation, tiling, font, colour, pages, preview) | Tested locally (engine + workflow) / Built (Edge runtime) | pdf-lib, server-side, background job + progress polling |
| Watermark removal by original restoration, regenerate, compare, version history, restore version, processing log | Tested locally (core) / Built (UI) | Restored copy is byte-identical to the original (SHA-256 test) |
| Secure downloads (signed URLs, 60 s default, download log + counter) | Built | `secure-download` function |
| Admin Lounge (rooms, realtime, replies, unread, search, delete) | Tested locally (RLS) / Built (UI, realtime) | |
| Open Academic Discussion (rooms, topics, realtime, replies, reports, search, unread) | Tested locally (RLS, triggers) / Built (UI, realtime) | |
| Moderation: delete, warn, mute 1 h / 24 h / 7 d / custom, restrict, suspend, reports, log | Tested locally | Server-side enforcement, rank checks |
| Anti-spam: rate limits, duplicate posts | Tested locally | Posts, replies, edits, requests, reports, feedback, views |
| Resource requests with attachments, responses, assignment, fulfilment, notifications | Tested locally (DB) / Built (UI) | |
| Announcements: categories, schedule, pin, expire, targeting, attachments, external links | Tested locally (visibility, delivery) / Built (UI) | |
| Scholarships & admissions (eligibility, deadline, institution) | Built | Same table as announcements |
| Notifications: centre, read/unread, mark all, preferences, realtime | Tested locally (DB) / Built (UI) | |
| Admin dashboard: 20 sections, permission-based menu, live stats | Built (stats RPC tested locally) | |
| Universities, colleges (activate/deactivate), boards, programs, departments, subjects, semesters, years, categories | Built | Generic CRUD; RLS tested |
| Analytics (daily views/downloads/sign-ups, top resources) | Built | |
| Audit logs, security events | Tested locally (writes and access) | |
| Platform settings, original logo upload | Built | |
| Privacy Policy, Terms, Academic Guidelines, data export, account deletion | Tested locally (export, deletion cascade) / Built (UI, admin-users function) | |
| Security headers (CSP, HSTS, frame denial) | Built | `vercel.json` |
| Backups and disaster recovery documentation | Done | docs/BACKUP_AND_RECOVERY.md |

## Security review

An independent review of all migrations and Edge Functions reported:

- **High:** 2. Fixed. An administrator could suspend a Super Admin through a direct profile update, and staff could move their own lounge membership into a private room.
- **Medium:** 4. Fixed. Editing messages while muted; anonymous view-count inflation; deleted lounge messages still readable; demoted uploaders kept access to their drafts.
- **Low:** 9. Fixed: thumbnail bucket scope, inactive accounts in `public_profiles`, anonymous column exposure on `resources`, forged insert columns, replies in locked rooms, `is_muted` exposure, moderation rank checks, request assignee and resource validation, deletion-request check. Partly fixed (documented below): the Edge Function rate limiter.

Every fix has a regression test (`tests/db/workflows.test.mjs`, tests tagged `[H1]`…`[L14]`). A follow-up check also found that `revoke … from anon` does not remove PostgreSQL's default `PUBLIC` execute grant. This is fixed, and a test now asserts that `anon` can execute only the RLS helper functions.

## Known issues and limitations

1. **Reference site and logo not inspected.** The preview URLs redirect to a Lovable login. The design follows the written brief, and the logo slot stays as text branding until the original logo is uploaded in Platform Settings.
2. **Nothing is deployed.** Auth emails, Realtime, Storage, Edge Function runtime behaviour and the browser UI are unverified against a live Supabase project (see DEPLOYMENT.md §7).
3. **Watermarking is PDF-only.** DOCX, PPTX, images and other formats can be published unmodified ("Publish original"). PDFs with a page `/Rotate` attribute get the watermark in unrotated page coordinates. Encrypted PDFs are rejected.
4. **Edge Function limits.** Very large PDFs may exceed Supabase Edge memory or CPU limits. Production limits have not been measured; locally, a 150-page PDF takes under 1 s.
5. **Anonymous download rate limit** is per Edge Function instance and keyed on `x-forwarded-for`. Signed-in users are limited in the database (30 per minute). The anonymous contact form has a global cap of 30 per hour, which a bot could exhaust.
6. **Views are counted for signed-in users only.** Downloads are counted for everyone.
7. **Realtime deletions.** When a lounge message is deleted, other members' open views keep showing it until they reload, because RLS stops the UPDATE event from reaching them.
8. **Thumbnails bucket** exists but the UI does not generate thumbnails yet. Cards show type, format and size.
9. **Admin room membership.** New rooms get every current lounge user, and future staff are auto-added to default rooms. There is no UI yet to remove one member from a room.
10. No end-to-end browser tests (Playwright or similar) yet.

## Pending tasks

- [ ] Create the Supabase project, push migrations, deploy functions, configure Auth and SMTP (DEPLOYMENT.md §2–4).
- [x] Install the schema on `ujbevalgyeejxhpwbzao` (done by the project owner; confirmed live: tables exist).
- [ ] Apply `supabase/setup/upgrade-0015.sql` on `ujbevalgyeejxhpwbzao`. **This is blocking login permissions for every account.**
- [ ] Register and confirm the owner, then run `select public.bootstrap_super_admin('…');` and upload the original logo.
- [ ] Run `npm run verify:live` with a test student and the owner; record the output above; then check refresh, `/admin/lounge` and `/discussion` in a browser.
- [ ] Deploy to Vercel and run the production checklist (DEPLOYMENT.md §7); record results below.
- [ ] Add Playwright end-to-end tests against a staging project.
- [ ] Measure Edge Function limits with real large PDFs.

## Verified in production

None yet.
