// Watermark engine + document workflow tests.
// Runs the same core code the Edge Function uses, against PGlite (real schema) and an in-memory store.
// Run: npm run test:documents
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { applyWatermark, selectPages, normalizeOptions, WatermarkError } from '../../supabase/functions/_shared/watermark.ts';
import { sniffFile, sha256Hex } from '../../supabase/functions/_shared/file-sniff.ts';
import {
  finalizeOriginal, runWatermarkJob, publishOriginalCopy, restoreVersion, DocumentError,
  type Deps, type Repo, type Store,
} from '../../supabase/functions/_shared/documents-core.ts';
// @ts-ignore - plain JS helper
import { createDb, createUser, grantRole, as } from '../db/harness.mjs';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function makePdf(pages = 3): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Original lecture notes page ${i + 1}`, { x: 50, y: 780, size: 14, font });
  }
  return doc.save();
}

/** Inflates every content stream so tests can look for drawn text and opacity states. */
function pdfText(bytes: Uint8Array): string {
  const s = Buffer.from(bytes).toString('latin1');
  let out = s;
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    try { out += inflateSync(Buffer.from(s.slice(start, end), 'latin1')).toString('latin1'); } catch { /* not flate */ }
  }
  return out;
}
const hex = (t: string) => Buffer.from(t, 'latin1').toString('hex').toUpperCase();

// ------------------------------------------------------------------ engine
test('text watermark is drawn on every page with the requested opacity', async () => {
  const src = await makePdf(3);
  const before = await sha256Hex(src);
  const out = await applyWatermark(src, { mode: 'text', text: 'S&B PLATFORM', opacity: 0.12, rotation: 45 });
  assert.equal(out.pageCount, 3);
  assert.equal(out.pagesMarked, 3);
  assert.equal(await sha256Hex(src), before, 'input bytes are not mutated');
  const content = pdfText(out.bytes);
  assert.equal(content.split(`<${hex('S&B PLATFORM')}>`).length - 1, 3);
  assert.match(content, /\/ca 0\.12/);
  assert.ok(content.includes('Original lecture notes page 1') || content.includes(hex('Original lecture notes page 1')));
});

test('page selection: first, odd, even, custom', () => {
  assert.deepEqual(selectPages(5, 'first', null), [0]);
  assert.deepEqual(selectPages(5, 'odd', null), [0, 2, 4]);
  assert.deepEqual(selectPages(5, 'even', null), [1, 3]);
  assert.deepEqual(selectPages(10, 'custom', '1-3,5,9-20'), [0, 1, 2, 4, 8, 9]);
  assert.throws(() => selectPages(5, 'custom', '1;DROP'), WatermarkError);
});

test('custom pages only marks the listed pages', async () => {
  const out = await applyWatermark(await makePdf(4), { mode: 'text', text: 'S&B', pages: 'custom', pageList: '2,4' });
  assert.equal(out.pagesMarked, 2);
});

test('tiled watermark repeats across the page', async () => {
  const out = await applyWatermark(await makePdf(1), { mode: 'text', text: 'S&B', size: 20, tiled: true, tileGap: 80 });
  const n = pdfText(out.bytes).split(`<${hex('S&B')}>`).length - 1;
  assert.ok(n > 10, `expected many tiles, got ${n}`);
});

test('logo and logo+text watermarks embed the image', async () => {
  for (const mode of ['logo', 'logo_text'] as const) {
    const out = await applyWatermark(await makePdf(1), { mode, text: 'S&B', position: 'bottom_right' },
      { bytes: PNG_1PX, mime: 'image/png' });
    const doc = await PDFDocument.load(out.bytes);
    const xobjects = doc.getPages()[0].node.Resources()?.toString() ?? '';
    assert.match(xobjects, /XObject/, `${mode} adds an image XObject`);
  }
  await assert.rejects(applyWatermark(await makePdf(1), { mode: 'logo' }, null), /logo has not been uploaded/);
});

test('options are validated and clamped', () => {
  const o = normalizeOptions({ mode: 'text', text: 'x', opacity: 5, size: 1000, rotation: 999, color: 'red' });
  assert.equal(o.opacity, 1);
  assert.equal(o.size, 200);
  assert.equal(o.rotation, 180);
  assert.equal(o.color, '#0B1F3A');
  assert.throws(() => normalizeOptions({ mode: 'text', text: '  ' }), WatermarkError);
});

test('non-encodable characters do not crash the engine', async () => {
  const out = await applyWatermark(await makePdf(1), { mode: 'text', text: 'S&B نوٹس' });
  assert.equal(out.pagesMarked, 1);
});

test('invalid PDFs are rejected with a clear error', async () => {
  await assert.rejects(applyWatermark(new TextEncoder().encode('%PDF-1.4 garbage'), { mode: 'text', text: 'x' }), WatermarkError);
});

test('file sniffing uses content, not names', async () => {
  assert.equal(sniffFile(await makePdf(1))?.mime, 'application/pdf');
  assert.equal(sniffFile(PNG_1PX)?.mime, 'image/png');
  assert.equal(sniffFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0]))?.mime, 'image/jpeg');
  assert.equal(sniffFile(new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0]))?.mime, undefined, 'EXE rejected');
  const fakeDocx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode('....word/document.xml')]);
  assert.equal(sniffFile(fakeDocx)?.format, 'DOCX');
});

// ------------------------------------------------------------------ workflow against the real schema
let db: any;
let cm: string;
let deps: Deps;
const files = new Map<string, Uint8Array>();

function pgRepo(): Repo {
  const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
  const setClause = (patch: Record<string, unknown>, from = 2) =>
    Object.keys(patch).map((k, i) => `${k} = $${i + from}`).join(', ');
  return {
    getResource: async (id) => (await q(`select id, status, original_file_id, published_file_id from resources where id = $1`, [id]))[0] ?? null,
    getFile: async (id) => {
      const r = (await q(`select * from resource_files where id = $1`, [id]))[0];
      return r ? { ...r, size_bytes: Number(r.size_bytes) } : null;
    },
    insertFile: async (row) => (await q(
      `insert into resource_files (resource_id, kind, bucket, path, mime_type, size_bytes, sha256, page_count, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [row.resource_id, row.kind, row.bucket, row.path, row.mime_type, row.size_bytes, row.sha256, row.page_count, row.created_by]))[0].id,
    addVersion: async (v) => (await q(
      `insert into resource_versions (resource_id, version_no, file_id, action, preset, note, created_by)
       values ($1, (select coalesce(max(version_no), 0) + 1 from resource_versions where resource_id = $1), $2, $3, $4, $5, $6)
       returning version_no`,
      [v.resource_id, v.file_id, v.action, v.preset ? JSON.stringify(v.preset) : null, v.note, v.created_by]))[0].version_no,
    getVersion: async (id) => (await q(`select id, resource_id, file_id, version_no from resource_versions where id = $1`, [id]))[0] ?? null,
    updateResource: async (id, patch) => { await q(`update resources set ${setClause(patch)} where id = $1`, [id, ...Object.values(patch)]); },
    updateJob: async (id, patch) => { await q(`update watermark_jobs set ${setClause(patch)} where id = $1`, [id, ...Object.values(patch)]); },
    log: async (e) => {
      await q(`insert into document_processing_logs (job_id, resource_id, level, message, details, actor_id) values ($1,$2,$3,$4,$5,$6)`,
        [e.job_id, e.resource_id, e.level, e.message, JSON.stringify(e.details ?? {}), e.actor_id]);
    },
  };
}
const memStore: Store = {
  download: async (b, p) => { const f = files.get(`${b}/${p}`); if (!f) throw new Error('not found'); return f; },
  upload: async (b, p, bytes) => { files.set(`${b}/${p}`, bytes); },
  remove: async (b, p) => { files.delete(`${b}/${p}`); },
};

before(async () => {
  db = await createDb();
  cm = await createUser(db, 'cm@example.test');
  await grantRole(db, cm, 'content_manager');
  deps = { store: memStore, repo: pgRepo() };
});

async function newResource(title: string) {
  return as(db, cm, async (tx: any) => (await tx.query(
    `insert into resources (title, category_id) values ($1, (select id from resource_categories where slug = 'notes')) returning id`,
    [title])).rows[0].id as string);
}
async function newJob(resourceId: string, action: string) {
  return (await db.query(`insert into watermark_jobs (resource_id, action, requested_by) values ($1, $2, $3) returning id`,
    [resourceId, action, cm])).rows[0].id as string;
}

test('finalize rejects disguised executables and removes them from storage', async () => {
  const id = await newResource('Disguised upload');
  files.set(`resource-originals/${id}/notes.pdf`, new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 0, 0, 0xff, 0xfe, 0, 1]));
  await assert.rejects(finalizeOriginal(deps, { resourceId: id, path: `${id}/notes.pdf`, actorId: cm, maxBytes: 1e6 }), DocumentError);
  assert.ok(!files.has(`resource-originals/${id}/notes.pdf`));
  await assert.rejects(finalizeOriginal(deps, { resourceId: id, path: `other/../${id}/x.pdf`, actorId: cm, maxBytes: 1e6 }), /resource folder/);
});

test('full cycle: upload → watermark → remove (exact original) → regenerate → restore version', async () => {
  const id = await newResource('Statistics Notes');
  const original = await makePdf(2);
  const originalSha = await sha256Hex(original);
  files.set(`resource-originals/${id}/orig.pdf`, original);

  const fin = await finalizeOriginal(deps, { resourceId: id, path: `${id}/orig.pdf`, actorId: cm, maxBytes: 50 * 1048576 });
  assert.equal(fin.sha256, originalSha);
  assert.equal(fin.pageCount, 2);
  assert.equal(fin.versionNo, 1);

  // preview does not change the published file
  const pj = await newJob(id, 'preview');
  await runWatermarkJob(deps, { jobId: pj, resourceId: id, action: 'preview', options: { mode: 'text', text: 'S&B' }, logo: null, actorId: cm });
  assert.equal((await deps.repo.getResource(id))!.published_file_id, null);
  assert.equal((await db.query(`select status, progress from watermark_jobs where id = $1`, [pj])).rows[0].status, 'completed');

  // apply
  const aj = await newJob(id, 'apply');
  const applied = await runWatermarkJob(deps, { jobId: aj, resourceId: id, action: 'apply',
    options: { mode: 'text', text: 'S&B — PU AFFILIATE NETWORK', opacity: 0.15 }, logo: null, actorId: cm });
  let res = await deps.repo.getResource(id);
  assert.equal(res!.published_file_id, applied.fileId);
  const wmFile = await deps.repo.getFile(applied.fileId);
  const wmBytes = files.get(`${wmFile!.bucket}/${wmFile!.path}`)!;
  assert.notEqual(await sha256Hex(wmBytes), originalSha);
  assert.equal(files.get(`resource-originals/${id}/orig.pdf`), original, 'original untouched');
  assert.equal(await sha256Hex(files.get(`resource-originals/${id}/orig.pdf`)!), originalSha);

  // remove watermark → byte-identical copy of the original is published
  const removed = await publishOriginalCopy(deps, { resourceId: id, actorId: cm, action: 'remove', jobId: null });
  res = await deps.repo.getResource(id);
  assert.equal(res!.published_file_id, removed.fileId);
  const restored = await deps.repo.getFile(removed.fileId);
  assert.equal(restored!.kind, 'restored');
  assert.equal(await sha256Hex(files.get(`${restored!.bucket}/${restored!.path}`)!), originalSha);

  // regenerate with different style
  const rj = await newJob(id, 'regenerate');
  await runWatermarkJob(deps, { jobId: rj, resourceId: id, action: 'regenerate',
    options: { mode: 'text', text: 'S&B', position: 'bottom_center', rotation: 0, opacity: 0.5 }, logo: null, actorId: cm });

  // restore the first watermarked version
  const v = (await db.query(`select id from resource_versions where resource_id = $1 and action = 'watermark_applied'`, [id])).rows[0];
  await restoreVersion(deps, { versionId: v.id, actorId: cm });
  res = await deps.repo.getResource(id);
  assert.equal(res!.published_file_id, applied.fileId);

  const history = (await db.query(`select version_no, action from resource_versions where resource_id = $1 order by version_no`, [id])).rows;
  assert.deepEqual(history.map((h: any) => h.action),
    ['original_uploaded', 'watermark_applied', 'watermark_removed', 'watermark_regenerated', 'version_restored']);
  const logs = Number((await db.query(`select count(*) n from document_processing_logs where resource_id = $1`, [id])).rows[0].n);
  assert.ok(logs >= 6);
});

test('tampered original fails the integrity check and the job is marked failed', async () => {
  const id = await newResource('Tamper test');
  files.set(`resource-originals/${id}/o.pdf`, await makePdf(1));
  await finalizeOriginal(deps, { resourceId: id, path: `${id}/o.pdf`, actorId: cm, maxBytes: 1e7 });
  files.set(`resource-originals/${id}/o.pdf`, await makePdf(2));
  const j = await newJob(id, 'apply');
  await assert.rejects(runWatermarkJob(deps, { jobId: j, resourceId: id, action: 'apply', options: { mode: 'text', text: 'S&B' }, logo: null, actorId: cm }), /Integrity/);
  const job = (await db.query(`select status, error from watermark_jobs where id = $1`, [j])).rows[0];
  assert.equal(job.status, 'failed');
  assert.match(job.error, /Integrity/);
});

test('non-PDF originals can be published as-is but not watermarked', async () => {
  const id = await newResource('Diagram image');
  files.set(`resource-originals/${id}/d.png`, PNG_1PX);
  const fin = await finalizeOriginal(deps, { resourceId: id, path: `${id}/d.png`, actorId: cm, maxBytes: 1e7 });
  assert.equal(fin.format, 'PNG');
  const j = await newJob(id, 'apply');
  await assert.rejects(runWatermarkJob(deps, { jobId: j, resourceId: id, action: 'apply', options: { mode: 'text', text: 'S&B' }, logo: null, actorId: cm }), /PDF/);
  const r = await publishOriginalCopy(deps, { resourceId: id, actorId: cm, action: 'publish_original', jobId: null });
  assert.equal((await deps.repo.getResource(id))!.published_file_id, r.fileId);
});

test('large PDF (150 pages) processes within a reasonable time', async () => {
  const big = await makePdf(150);
  const t0 = Date.now();
  const out = await applyWatermark(big, { mode: 'text', text: 'S&B', tiled: true, size: 24 });
  const ms = Date.now() - t0;
  assert.equal(out.pagesMarked, 150);
  assert.ok(ms < 15000, `took ${ms} ms`);
});
