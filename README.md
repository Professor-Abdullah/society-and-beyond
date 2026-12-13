# S&B — PU Affiliate Network

**PU AFFILIATE NETWORK | S&B PLATFORM** — *Learn Better. Prepare Smarter. Achieve More.*

An academic support platform for University of the Punjab students, Punjab University affiliated college students, BS/ADP, Matric and Intermediate students: a reviewed digital library, academic updates, resource requests, an open academic discussion and a private Admin Lounge, with a reversible document watermark system.

S&B is an independent student platform; it does not claim any official university endorsement.

| | |
|---|---|
| Frontend | React 18, TypeScript, Vite 5, Tailwind CSS 3, TanStack Query, React Router |
| Backend | Supabase: PostgreSQL + RLS, Auth, Realtime, Storage, Edge Functions (Deno) |
| Documents | pdf-lib (server-side, in the `documents` Edge Function) |
| Hosting | Vercel (frontend), Supabase (backend) |

Further documentation:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): system design, data model, security model
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): GitHub, Supabase and Vercel setup, step by step
- [docs/BACKUP_AND_RECOVERY.md](docs/BACKUP_AND_RECOVERY.md): backups, restore procedures, maintenance
- [docs/TESTING.md](docs/TESTING.md): what the automated tests cover and the manual test checklist
- [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md): completed features, known issues, test results

## Project layout

```
src/
  components/        layout, UI primitives, resource cards, moderation helpers
  context/           AuthContext (session, profile, roles, permissions)
  hooks/data.ts      taxonomy + settings queries (cached), debounce
  lib/               supabase client, types, formatting, upload with progress
  pages/public/      home, levels, departments, library, resource, updates, static pages
  pages/auth/        login, register, forgot/reset password
  pages/student/     account, notifications, requests, discussion
  pages/admin/       20 dashboard sections
supabase/
  migrations/        schema, RLS, storage, reference data, cron, hardening (apply in order)
  functions/
    _shared/         watermark engine, file sniffing, document workflow core, HTTP helpers
    documents/       finalize upload, watermark preview/apply/regenerate/remove, versions, staff URLs
    secure-download/ short-lived signed URLs for published files, download logging
    admin-users/     account deletion (users.manage)
tests/
  db/                RLS / workflow tests on a real Postgres engine (PGlite)
  documents/         watermark engine + document workflow tests
```

## Local development

Requirements: Node.js 20+ and a Supabase project (free tier works for development).

```bash
npm install
cp .env.example .env          # set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev                   # http://localhost:5173
```

Apply the database and functions to your Supabase project as described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (steps 2–6). To run Supabase fully locally instead, install Docker and use `npx supabase start` (then `npx supabase db reset` applies all migrations).

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck + production build into `dist/` |
| `npm run typecheck` | Typecheck the frontend and Edge Functions |
| `npm test` | All automated tests (database + documents) |
| `npm run test:db` | RLS / security / workflow tests |
| `npm run test:documents` | Watermark engine and document workflow tests |

## First Super Admin (manual bootstrap)

Full guide with troubleshooting: **[docs/FIRST_SUPER_ADMIN.md](docs/FIRST_SUPER_ADMIN.md)**.

The role system lives in these tables, created by `supabase/migrations/20250101000001_identity_academic.sql`:

| Table | Columns | Keys / constraints |
|---|---|---|
| `public.roles` | `id`, `code`, `name`, `description`, `rank`, `created_at` | PK `id`; `code` unique, `^[a-z_]+$`. Seeded rows: `super_admin`, `administrator`, `content_manager`, `moderator`, `student` |
| `public.permissions` | `id`, `code`, `description`, `created_at` | PK `id`; `code` unique (e.g. `roles.manage`) |
| `public.role_permissions` | `role_id`, `permission_id` | PK (`role_id`, `permission_id`); FKs → `roles`, `permissions` (cascade) |
| `public.profiles` | `id`, `email`, `full_name`, …, `status` | PK `id` → `auth.users(id)` (cascade); created by the `on_auth_user_created` trigger |
| `public.user_roles` | `user_id`, `role_id`, `granted_by`, `created_at` | PK (`user_id`, `role_id`); `user_id` → `profiles(id)` (cascade); `role_id` → `roles(id)` (restrict) |

**These tables exist only after the migrations are installed.** `ERROR: 42P01: relation "public.user_roles" does not exist` means step 1 below has not been done yet.

1. **Install the schema (once).** Either run `npx supabase link --project-ref <ref>` followed by `npx supabase db push`, or run `npm run setup:sql` and paste `supabase/setup/install.sql` into Dashboard → SQL Editor. The SQL Editor bundle is one transaction. It aborts without changing anything if any object it would create already exists, so it never duplicates tables, role rows, policies or buckets.
2. **Register** the owner account on the website and confirm the email. Accounts registered *before* step 1 are repaired in step 3.
3. In Dashboard → **SQL Editor**, check that the schema is installed and repair accounts created before it existed. The `backfill_profiles()` call gives them a profile and the **student** role only:

```sql
select to_regclass('public.user_roles') is not null as schema_installed;
select public.backfill_profiles();
```

4. Still in the SQL Editor, grant Super Admin to **one** account (replace the email):

```sql
select public.bootstrap_super_admin('owner@example.com');
```

   `bootstrap_super_admin` works only from the SQL Editor (EXECUTE is revoked from `anon`, `authenticated` and `service_role`), only while no Super Admin exists, and only for an existing account with a confirmed email. It raises a clear error otherwise.
5. Sign out and back in, then open `/admin`.
6. Optional: run `npm run verify:live` with a test student and the owner account to check access rules and Realtime on the live project.

Public registration always creates a **student**. From then on, grant roles from **Dashboard → Admin Management**: RLS requires `roles.manage`, nobody can change their own roles, and only a Super Admin can grant Super Admin. The SQL Editor runs as the database owner, so keep dashboard access limited to the project owner.
## Authentication and authorization model

| Layer | Mechanism |
|---|---|
| Registration | Trigger `on_auth_user_created` → `handle_new_user()` creates the profile and assigns **student** only. It is idempotent (`ON CONFLICT DO NOTHING`), so duplicate events and retries are safe. Client metadata is used for the display name only |
| Access resolution | One RPC, `get_my_access()`, returns the caller's own `{ profile, roles, permissions, is_staff }`. The frontend calls it after login, on page refresh (restored session) and on every token refresh. If the caller's profile or default role is missing, it creates them (student only) |
| Permissions | `role_permissions` → `has_permission(code)`, used inside RLS policies and RPCs. Suspended accounts resolve to no permissions |
| Role changes | `user_roles` writes require `roles.manage` (RLS). The `guard_user_roles` trigger blocks self-changes and non-Super-Admin grants of Super Admin. Changes apply on the next token refresh (≤ 1 h by default) or after signing in again |
| Table privileges | **Declared explicitly** in migration `0015`, least-privilege, column-level for protected tables (e.g. users can update only the descriptive columns of their own profile). Nothing depends on Supabase's project default grants, which newer projects no longer apply |

**Adding a table in a future migration:** also add `GRANT` statements for `anon` / `authenticated` (and `service_role`), plus RLS policies. Otherwise the API answers `42501 permission denied`. The audit tests in `tests/db/lifecycle.test.mjs` check that every exposed table has RLS.

### Upgrading a project installed before migration 0015

If users see `permission denied for table …` (code `42501`) at login, or visitors can't load the home page, the project needs migration 0015:

1. `npm run setup:sql` (regenerates `supabase/setup/upgrade-0015.sql`).
2. Dashboard → SQL Editor → paste `supabase/setup/upgrade-0015.sql` → Run.
   - It is idempotent and changes only privileges and functions.
   - It keeps the existing Super Admin and every role assignment, and adds a profile plus student role to accounts that have none.
   - The last row must read `true, true, false, 0`.
3. CLI alternative: `npx supabase db push` applies `20250101000015_explicit_grants_and_access.sql`.
4. `npm run verify:live` (anonymous checks run without credentials).

## Branding

The reference site could not be inspected (it redirects to a Lovable login), so the original logo file was not available. The site shows clean text branding until a Super Admin uploads the **original S&B logo** in **Dashboard → Platform Settings → Original S&B logo**. Use a PNG or JPEG if it should also be used for PDF logo watermarks.

## Roles

| Role | Main permissions |
|---|---|
| Super Admin | Everything, including roles, settings, audit logs, security events |
| Administrator | Users (suspend, deletion requests), all resources, approvals, watermarks, academic structure, announcements, requests, moderation, Admin Lounge, analytics |
| Content Manager | Upload resources, edit own drafts, submit for review, watermark operations, Admin Lounge |
| Moderator | Reports, delete messages, warn, mute, restrict, Admin Lounge |
| Student | Browse, download, bookmark, request resources, discussion, feedback |

Role→permission mappings are editable in Admin Management. Every check happens in the database (`has_permission()` inside RLS policies and RPCs) or in Edge Functions that read permissions from the database; the UI menu only mirrors them.
