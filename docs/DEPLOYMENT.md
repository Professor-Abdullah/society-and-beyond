# Deployment: GitHub → Supabase → Vercel

Follow the steps in order. Commands run from the project root.

## Environment variables

| Name | Where | Value | Secret? |
|---|---|---|---|
| `VITE_SUPABASE_URL` | Vercel (Production + Preview), local `.env` | `https://<project-ref>.supabase.co` | No (public) |
| `VITE_SUPABASE_ANON_KEY` | Vercel, local `.env` | Project Settings → API → `anon` `public` key | No (public; RLS protects data) |
| `ALLOWED_ORIGINS` | Supabase Edge Function secret | `https://your-domain.vercel.app,https://your-custom-domain` (comma-separated) | No |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Edge Functions | Injected automatically by Supabase — do not set manually | Service role: **yes** |

The service-role key must never be placed in Vercel, in any `VITE_` variable, or in Git.

## 1. GitHub

```bash
git add .
git commit -m "S&B — PU Affiliate Network"
# create an empty private repository on github.com first, then:
git branch -M main
git remote add origin https://github.com/<you>/sb-pu-affiliate-network.git
git push -u origin main
```

`.gitignore` already excludes `.env`, `node_modules`, `dist`, `backups/` and Supabase temp folders. Before pushing, check `git status` shows no `.env` file.

Recommended: enable branch protection on `main` and GitHub secret scanning.

## 2. Supabase project

1. Create a project at https://supabase.com/dashboard (choose the region closest to Pakistan, e.g. Mumbai `ap-south-1` or Singapore). Save the database password in a password manager.
2. Database → Extensions: confirm **pg_cron** is available (the migration enables it). If your plan does not offer it, scheduled announcement notifications and cleanup will not run automatically (visibility rules still work because they are time-based).
3. Link and push the schema:

```bash
npx supabase login
npx supabase link --project-ref <project-ref>      # asks for the database password
npx supabase db push                                # applies supabase/migrations/* in order
```

The migrations create every table, RLS policy, function, trigger, storage bucket and storage policy, the reference academic structure from the brief, default discussion rooms, admin rooms, watermark presets, platform settings, Realtime publication entries and cron jobs.

4. Verify in the SQL Editor:

```sql
select count(*) from pg_tables where schemaname = 'public';                       -- 49 tables
select tablename from pg_tables where schemaname = 'public' and not rowsecurity;  -- must return 0 rows
select id, public from storage.buckets order by id;                                -- 7 buckets
select jobname, schedule from cron.job;                                            -- 3 jobs (if pg_cron)
```

## 3. Edge Functions

```bash
npx supabase secrets set ALLOWED_ORIGINS="https://<your-vercel-domain>,http://localhost:5173"
npx supabase functions deploy documents
npx supabase functions deploy admin-users
npx supabase functions deploy secure-download --no-verify-jwt
```

`secure-download` is deployed without gateway JWT verification because public visitors may download published files; it authorises every request itself. The other two require a signed-in user's JWT and check permissions from the database.

Limits: Edge Functions have memory (~256 MB) and CPU-time limits. Watermarking runs in the background with `EdgeRuntime.waitUntil` and progress is shown in the UI. PDFs up to roughly 50 MB / a few hundred pages are expected to work. The local test processes a 150-page PDF in under 1 second, but production limits have not been measured yet. The upload limit is configurable in Platform Settings (default 50 MB, hard cap 100 MB).

## 4. Auth configuration

Dashboard → Authentication:

1. **URL Configuration**
   - Site URL: `https://<your-domain>`
   - Redirect URLs: `https://<your-domain>/login`, `https://<your-domain>/reset-password`, and the same for `http://localhost:5173` during development.
2. **Providers → Email**: enabled, **Confirm email** ON, **Secure email change** ON. Minimum password length 8.
3. **SMTP**: configure a custom SMTP provider (e.g. Resend, Brevo, Amazon SES). The built-in Supabase mailer sends only a few emails per hour and is not suitable for production sign-ups.
4. **Sessions**: JWT expiry 3600 s (default). Optionally set inactivity timeout (Pro plan).
5. **Rate limits / CAPTCHA**: consider enabling hCaptcha or Turnstile for sign-up if bot sign-ups appear.

## 5. First Super Admin

Register on the deployed site, confirm the email, then run the SQL in the README ("First Super Admin"). Then:

1. Dashboard → Platform Settings → upload the **original S&B logo**; fill contact details and official social links.
2. Review Departments & Programs, Subjects & Semesters and Universities & Colleges, and add the affiliated colleges.
3. Grant staff roles in Admin Management.

## 6. Vercel

1. https://vercel.com/new → Import the GitHub repository.
2. Framework preset: **Vite** (auto-detected). Build command `npm run build`, output directory `dist` (also set in `vercel.json`).
3. Environment variables: add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for **Production** and **Preview**.
4. Deploy. `vercel.json` provides SPA rewrites, long-term caching for hashed assets and security headers (CSP, HSTS, frame denial, nosniff).
5. Custom domain: Project → Settings → Domains. Then add the domain to Supabase Auth URL configuration and to `ALLOWED_ORIGINS`, and redeploy functions' secrets:
   `npx supabase secrets set ALLOWED_ORIGINS="https://your-domain,https://<project>.vercel.app"`

If you replace the hero photo with an image hosted elsewhere than Supabase Storage or images.unsplash.com, add that host to `img-src` in the CSP in `vercel.json`.

## 7. Post-deployment verification (production)

Run through this list on the live site and record results in DEVELOPMENT_STATUS.md under "Verified in production":

1. Register → verification email arrives → link signs in → profile created with role Student.
2. Wrong password shows "Incorrect email or password"; password reset email arrives and `/reset-password` updates the password.
3. As Content Manager: upload a PDF → progress bar → "Verifying" → resource appears as Pending in the Digital Library.
4. As Administrator: approve it; open Watermark Manager → Preview → Apply; Compare shows original vs watermarked; Remove watermark → published copy is the exact original (same size); Regenerate; Restore an older version.
5. Publish → resource visible on `/library` signed out; Preview and Download work; download counter increases.
6. As a student, open the browser console and run `await supabase.from('admin_messages').select('*')` (or use the REST URL with the student's JWT): result is an empty list. `select * from resources where status <> 'published'` returns nothing.
7. Discussion: post, reply (second account receives a notification in real time), report; as Moderator mute the student for 1 hour → the student sees the mute banner and posting fails; lift mute.
8. Admin Lounge: messages appear in real time for two staff accounts; a student account never sees `/admin/lounge` data.
9. Resource request: submit as student → respond as admin with status In Progress → the student receives a notification.
10. Announcement: publish → appears on the home page and `/updates`; schedule one 10 minutes ahead → appears after the time; notifications delivered by cron.
11. Check Supabase → Advisors (Security and Performance) and resolve any warnings.

## Updating

- Schema changes: add a new file in `supabase/migrations/` (never edit applied migrations), test with `npm run test:db`, then `npx supabase db push`. New tables need explicit `GRANT`s for `anon` / `authenticated` / `service_role`: the project does not auto-grant, and migration 0015 removes auto-grants for future tables on legacy projects too.
- Functions: `npx supabase functions deploy <name>`.
- Frontend: push to `main`; Vercel builds automatically. Preview deployments are created for other branches.
