# Backup, maintenance and disaster recovery

## What must be protected

| Asset | Where | Loss impact |
|---|---|---|
| PostgreSQL data (users, resources metadata, versions, chat, audit) | Supabase Postgres | Critical |
| Original documents | Storage bucket `resource-originals` | Critical: originals are the only source for watermark regeneration and removal |
| Published derivatives | `resource-published` | Medium: can be regenerated from originals and the presets stored in `resource_versions.preset` |
| Branding, avatars, announcement attachments, request attachments | `platform-branding`, `profile-avatars`, `announcements`, `request-attachments` | Low–medium |
| Code, migrations, Edge Functions | GitHub | Low (re-deployable) |

## Recovery objectives (targets)

- **RPO** (maximum data loss): 24 hours on the Supabase Pro plan's daily backups; minutes with Point-in-Time Recovery (PITR add-on).
- **RTO** (time to restore service): 4 hours.

## 1. Database backups

**Managed (recommended):** on the Pro plan, Supabase takes daily backups automatically (Dashboard → Database → Backups). Enable the **PITR** add-on for minute-level recovery. The Free plan has **no** downloadable automatic backups, so use the manual dump below at least weekly.

**Manual logical dump** (run from any machine with the Supabase CLI and Docker, or with `pg_dump` 15+):

```bash
# Connection string: Dashboard → Project Settings → Database → Connection string (URI, session pooler)
export DB_URL="postgresql://postgres.[ref]:[password]@aws-0-[region].pooler.supabase.com:5432/postgres"

mkdir -p backups/$(date +%F)
npx supabase db dump --db-url "$DB_URL" -f backups/$(date +%F)/schema.sql
npx supabase db dump --db-url "$DB_URL" -f backups/$(date +%F)/data.sql --data-only --use-copy
npx supabase db dump --db-url "$DB_URL" -f backups/$(date +%F)/roles.sql --role-only
# auth users (needed to restore accounts)
npx supabase db dump --db-url "$DB_URL" -f backups/$(date +%F)/auth.sql --data-only --schema auth
```

Store dumps encrypted (e.g. `gpg -c`) in a location outside Supabase (separate cloud account). Never commit them; `backups/` is git-ignored. Keep 7 daily, 4 weekly and 6 monthly copies.

## 2. File backups (Storage)

Supabase database backups do **not** include Storage objects. Back up buckets separately using the S3-compatible endpoint (Dashboard → Storage → Settings → S3 Connection → create access keys):

```bash
# rclone remote "sb" configured with: provider = Other, endpoint = https://[ref].supabase.co/storage/v1/s3,
# region = your project region, access_key_id / secret_access_key from the dashboard.
rclone sync sb:resource-originals  backup-remote:sb/resource-originals  --checksum
rclone sync sb:resource-published  backup-remote:sb/resource-published --checksum
rclone sync sb:platform-branding   backup-remote:sb/platform-branding
rclone sync sb:announcements       backup-remote:sb/announcements
rclone sync sb:request-attachments backup-remote:sb/request-attachments
rclone sync sb:profile-avatars     backup-remote:sb/profile-avatars
```

Run daily (cron / GitHub Actions with secrets). `resource-originals` is the priority. The S3 keys bypass RLS: store them only in the backup runner's secret store.

**Integrity check:** each original has its SHA-256 in `resource_files.sha256`. After a restore, verify with:

```sql
select r.title, f.path, f.sha256 from resource_files f join resources r on r.id = f.resource_id
where f.kind = 'original' order by f.created_at desc;
```

and compare against `sha256sum` of the restored files. The `documents` function also refuses to watermark an original whose checksum does not match.

## 3. Restore procedures

### A. Accidental data change (rows deleted or edited)
1. With PITR: Dashboard → Database → Backups → Point in time → choose a time before the incident → restore (the project is briefly unavailable).
2. Without PITR: restore the latest dump into a **new** project, export the affected rows with `COPY`, and re-insert them in production.
3. Resources are soft-deleted (`deleted_at`). To undo a "Move to trash": `update resources set deleted_at = null where id = '…';`

### B. Lost or corrupted original files
1. `rclone copy backup-remote:sb/resource-originals sb:resource-originals --checksum`
2. Verify checksums as above.
3. Regenerate published copies from the Watermark Manager (or restore `resource-published` the same way).

### C. Full project loss
1. Create a new Supabase project in the same region.
2. `npx supabase link --project-ref NEW_REF`, then `npx supabase db push` (schema from migrations).
3. Restore data: `psql "$NEW_DB_URL" -f auth.sql` then `psql "$NEW_DB_URL" -f data.sql` (disable triggers during the data load: `psql … -c "set session_replication_role = replica;" -f data.sql`).
4. Restore all buckets with rclone.
5. Redeploy Edge Functions and secrets (see DEPLOYMENT.md), update `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` in Vercel and redeploy.
6. Update Auth → URL Configuration with the production domain.
7. Run the post-deployment checks in DEPLOYMENT.md.

### D. Compromised admin account
1. Suspend it: Admin → Users → Suspend (or SQL: `update profiles set status = 'suspended' where email = '…';`). Suspended accounts lose all permissions immediately because `has_permission()` requires `status = 'active'`.
2. Revoke roles in Admin Management.
3. Dashboard → Authentication → Users → the user → "Sign out user" / reset password.
4. Review `audit_logs` and `security_events` for that `actor_id`.
5. If the service-role key may have leaked: Dashboard → Project Settings → API → roll the JWT secret / API keys, then update Edge Function secrets and Vercel env.

## 4. Routine maintenance

| Frequency | Task |
|---|---|
| Automatic every 5–10 min | `pg_cron` jobs: scheduled announcement delivery, mute/suspension expiry |
| Automatic daily | `prune_old_records()`: old previews, read notifications > 180 days, info security events > 1 year |
| Daily | Storage backup (rclone); check the Supabase dashboard for failed Edge Function invocations |
| Weekly | Manual DB dump if not on Pro; review open reports, pending approvals and deletion requests |
| Monthly | Test-restore a dump into a scratch project; review staff roles; `npm audit` and dependency updates; run Supabase Advisors (Dashboard → Advisors) |
| Quarterly | Full disaster-recovery drill (procedure C) on a scratch project |

Preview files under `resource-published/previews/` can be removed with:
```bash
rclone delete sb:resource-published/previews --min-age 7d
```
