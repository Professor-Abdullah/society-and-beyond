# First Super Admin setup

This takes about 10 minutes. You need access to the Supabase Dashboard of the project in `.env` (`VITE_SUPABASE_URL`).

## Why `/admin` currently sends you to the login page

- Signed out: `/admin` always redirects to `/login?next=%2Fadmin`. This is intended.
- Signed in: the app loads your roles from `public.user_roles`. The full schema (migrations 0001–0017) is installed on the current project (`htaiduwyqrmkepenliix`), so after you register, confirm your email and run the bootstrap below, staff roles load normally.
- After the fix in this update, the app shows *"The database schema is not installed on this Supabase project yet"* instead of silently redirecting. Students see *"Dashboard access is for S&B staff"*.

## Step 1. Install the database schema (once)

Pick one option.

**Option A: SQL Editor (no CLI needed)**
1. Run `npm run setup:sql`. This regenerates `supabase/setup/install.sql` from the migrations.
2. Supabase Dashboard → **SQL Editor** → **New query**.
3. Open `supabase/setup/install.sql`, copy all of it, paste it and click **Run**.
4. The last result row must show `tables = 49` and `tables_without_rls = 0`.

The script runs in one transaction: if anything fails, nothing is applied and you can retry after fixing the cause. It refuses to run a second time on an installed project.

**Option B: Supabase CLI**
```bash
npx supabase login
npx supabase link --project-ref htaiduwyqrmkepenliix
npx supabase db push
```

Then deploy the Edge Functions (needed for uploads, watermarks and downloads, not for login):
```bash
npx supabase functions deploy documents
npx supabase functions deploy admin-users
npx supabase functions deploy secure-download --no-verify-jwt
npx supabase secrets set ALLOWED_ORIGINS="http://localhost:5173,https://<your-production-domain>"
```

### If you saw `ERROR: 42P01: relation "public.user_roles" does not exist`

You ran the bootstrap before Step 1. Nothing was changed, because the statement failed. Complete Step 1, then continue from Step 3.

To check what exists right now without changing anything, run `supabase/setup/inspect.sql` in the SQL Editor. Section 1 must show `user_roles_exists = true` before you bootstrap.

### Conflicts (install aborted)

If `install.sql` stops with `Install aborted, nothing was changed. These objects already exist: …`, the project already contains objects with the same names. Typical causes are an earlier partial setup or a different starter template, for example one with a `profiles` table, an `app_role` enum or a `has_role(uuid, app_role)` function.

The script does not drop, rename or replace anything. Options:
- If the listed objects are leftovers you do not need, remove them yourself after taking a backup, then rerun.
- If they belong to another app, use a separate Supabase project for S&B.
- Do **not** edit the install script to skip the check. Replacing an existing `handle_new_user()` or `has_role()` would change who gets which role.

## Step 2. Auth settings

Dashboard → **Authentication → URL Configuration**:
- Site URL: `http://localhost:5173` while developing; change it to the production domain later.
- Redirect URLs: add `http://localhost:5173/login` and `http://localhost:5173/reset-password`, plus the production equivalents later.

Email confirmation is ON for this project (`mailer_autoconfirm: false`), so every account must click the link in its confirmation email before it can sign in.

## Step 3. Create the owner account

1. `npm run dev` → open http://localhost:5173/register.
2. Register with the owner's real email address.
3. Open the confirmation email and click the link.

Accounts registered **before** Step 1 are repaired automatically: migration 0015 creates any missing profiles and student roles during the install, and `get_my_access()` repairs the signed-in user at login. `select public.backfill_profiles();` remains available and is harmless to run.

## Step 4. Grant Super Admin (SQL Editor)

Dashboard → **SQL Editor** → New query → run, replacing the email:

```sql
select public.bootstrap_super_admin('owner@example.com');
```

The expected result is: `Super Admin granted to owner@example.com (…). Sign out and sign in again.`

Possible errors:

| Message | Meaning / fix |
|---|---|
| `No registered account with email …` | Typo, or the account was not registered yet (Step 3) |
| `… has not confirmed its email yet` | Click the confirmation link first. Alternatively: Dashboard → Authentication → Users → the user → "Confirm email" |
| `Profile for … is missing` | Account created before Step 1: run `select public.backfill_profiles();` and retry |
| `A Super Admin already exists` | Bootstrap is single-use. Sign in as the existing Super Admin and use Dashboard → Admin Management |
| `function public.bootstrap_super_admin does not exist` | Step 1 was not completed |
| `permission denied for function bootstrap_super_admin` | You are calling it through the API. It only works in the SQL Editor |

### Why this is safe

- Registration always creates a **student** (`handle_new_user` trigger). No path assigns Super Admin automatically.
- `bootstrap_super_admin` cannot be executed by `anon`, `authenticated` or `service_role`. Only the database owner can run it, which is what the SQL Editor connects as. It also refuses to run when a Super Admin already exists.
- After bootstrap, roles can only be granted through `user_roles`, where RLS requires `roles.manage` and the `guard_user_roles` trigger blocks self-changes and non-Super-Admin grants of Super Admin.
- The service-role key is never used by the frontend. It exists only inside Edge Functions.
- Alternative without the helper (equivalent, but silently inserts nothing on a typo):
  ```sql
  insert into public.user_roles (user_id, role_id)
  select u.id, r.id from auth.users u join public.roles r on r.code = 'super_admin'
  where lower(u.email) = lower('owner@example.com')
  on conflict do nothing;
  ```

## Step 5. Sign in and open the dashboard

1. If the owner was signed in during Step 4, sign out first, because roles load at sign-in.
2. Open http://localhost:5173/admin. You are redirected to `/login?next=%2Fadmin`. Sign in.
3. You land on **/admin → Overview**. The sidebar lists all 20 sections.

## Step 6. Verify with real accounts (recommended)

Register a second account as the test student and confirm its email. Then run:

```powershell
$env:SB_STUDENT_EMAIL="student@…"; $env:SB_STUDENT_PASSWORD="…"
$env:SB_ADMIN_EMAIL="owner@…";     $env:SB_ADMIN_PASSWORD="…"
npm run verify:live
```

The script signs in with the anon key, exactly like the website, and checks against the live project:
- schema present;
- unauthenticated access and bad passwords are refused;
- the student has no staff role, cannot read or post to the Admin Lounge, and cannot get dashboard stats;
- the Super Admin role and stats load;
- Admin Lounge persistence and Realtime work, and the student gets no Lounge events;
- a student discussion post persists and arrives over Realtime;
- the session survives a reload, and the refresh token works.

It deletes its test messages at the end. Paste the output into DEVELOPMENT_STATUS.md.

Finally, check in a browser: refresh `/admin` (you should stay signed in), open `/admin/lounge` as the Super Admin, and open `/discussion` as the student.
