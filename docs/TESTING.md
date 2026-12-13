# Testing

## Automated tests (`npm test`)

The test suite runs without Docker or a Supabase account.

- **Database tests** (`tests/db/`) apply every migration to a real PostgreSQL engine (PGlite 0.6.3, Postgres compiled to WebAssembly). They emulate the parts of Supabase the schema depends on: the `anon` / `authenticated` / `service_role` roles, `auth.users`, `auth.uid()` from `request.jwt.claims`, `storage.buckets` / `storage.objects` / `storage.foldername()` and Supabase's default grants. Each query runs exactly as PostgREST would run it: `SET LOCAL ROLE authenticated` with the caller's JWT claims. RLS, grants, triggers and SECURITY DEFINER functions are therefore exercised for real.
- **Document tests** (`tests/documents/`) run the same TypeScript modules the `documents` Edge Function uses (`watermark.ts`, `file-sniff.ts`, `documents-core.ts`). They use a PGlite-backed repository and an in-memory file store.

Last local run: **73 tests, 73 passed, 0 failed** (see DEVELOPMENT_STATUS.md for the date and environment).

### Coverage

| Area | Tests |
|---|---|
| Authentication / identity | sign-up creates profile + student role only; students cannot self-assign roles, change status, email or restriction; admins cannot grant Super Admin; nobody changes own roles; administrators cannot suspend or edit Super Admin / peer admins; profile privacy (`public_profiles` hides email, anon blocked) |
| Library workflow | forced draft on insert; direct status updates refused; submit requires a file; content manager cannot approve; reject requires reason; edit + resubmit; publish requires published file; unpublish / archive / restore; soft delete hides from public; forged counters / file pointers ignored; demoted uploader loses access |
| Student/admin separation | students and anon see no drafts, `resource_files`, `resource_versions` or storage objects; cannot upload originals; anon cannot read internal resource columns |
| Watermark | text watermark on every page with opacity; first/odd/even/custom pages; tiled; logo and logo+text; option clamping; non-encodable characters; invalid PDFs; content-based file type detection (disguised EXE rejected); upload path traversal; full cycle *upload → preview → apply → remove (byte-identical original, verified by SHA-256) → regenerate → restore version*; tampered original fails integrity check and job is marked failed; non-PDF publish-as-is; 150-page PDF performance |
| Admin Lounge | admins auto-joined and can post; students cannot list rooms/members/messages, post, join or delete; demoted admin loses access; staff cannot move membership into private rooms; deleted messages hidden from non-moderators; room sync limited to lounge managers |
| Discussion & moderation | author cannot be spoofed; reply notifications; rate limit (6th post in 30 s refused); students cannot moderate; mute blocks posting but not reading; mute expiry; editing while muted refused; moderators cannot target Super Admin, administrators or suspend; deleted messages hidden; restrict / unrestrict by moderator; replies refused in locked rooms; suspended staff lose permissions immediately |
| Requests | forced pending status and requester; private to requester; only staff respond; status + assignment + notification; requester edit locked after progress; assignee must be staff; daily rate limit |
| Announcements | draft hidden, publish visible, scheduled waits, expired hidden; students cannot create; scheduled delivery happens once; notification preferences respected |
| System | notifications cannot be forged, only `read_at` updatable; public vs private settings; audit/security logs hidden from students; dashboard stats from real rows; anonymous contact form; feedback rate limit; data export; account deletion cascade keeps posts anonymous; internal / service-only functions not callable; no SECURITY DEFINER RPC executable by anon except the RLS helper functions |

### Static checks

- `npm run typecheck`: strict TypeScript for the frontend (46 files) and Edge Functions (checked with a minimal Deno type shim).
- `npm run build`: production bundle, code-split per page.

## Not covered by automated tests

These need a live Supabase project and a browser. Use the checklist in DEPLOYMENT.md §7.

- Supabase Auth emails (verification, password reset), sessions and token refresh.
- The Edge Function HTTP layer on the Supabase runtime: CORS, JWT verification, `EdgeRuntime.waitUntil`, Storage uploads/downloads and signed URLs. The logic inside is tested; the Deno runtime wiring is not.
- Realtime subscriptions (chat, notifications) and how Realtime applies RLS.
- Rendering, responsive layouts, keyboard navigation and screen-reader behaviour in real browsers.
- Embedding signed PDF URLs in iframes under the production CSP.
- Load and performance against production data volumes.

## Manual accessibility checklist

- Tab through header, mobile menu, filters, modals (Escape closes, focus returns), discussion composer and dashboard sidebar.
- Every form field has a visible label; errors are announced (`role="alert"`) and linked with `aria-describedby`.
- Contrast: navy `#0B1F3A` on white is 16:1, and slate `#475569` on white is 7.6:1.
- Run Lighthouse / axe on Home, Library, Resource, Discussion and Dashboard pages.
