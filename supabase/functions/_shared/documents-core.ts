// Document workflow core: upload finalisation, watermark derivatives, restoration, version history.
// Storage and database access are injected so the same logic runs in the Edge Function
// (supabase-js, service role) and in the local test suite (PGlite + in-memory storage).
import { applyWatermark, countPdfPages, WatermarkError, type WatermarkOptions } from './watermark.ts';
import { sniffFile, sha256Hex, EXTENSION } from './file-sniff.ts';

export const ORIGINALS = 'resource-originals';
export const PUBLISHED = 'resource-published';

export interface FileRow {
  id: string; resource_id: string; kind: string; bucket: string; path: string;
  mime_type: string; size_bytes: number; sha256: string | null; page_count: number | null;
}
export interface ResourceRow {
  id: string; status: string; original_file_id: string | null; published_file_id: string | null;
}
export type VersionAction = 'original_uploaded' | 'published_original' | 'watermark_applied'
  | 'watermark_regenerated' | 'watermark_removed' | 'file_replaced' | 'version_restored';

export interface Store {
  download(bucket: string, path: string): Promise<Uint8Array>;
  upload(bucket: string, path: string, bytes: Uint8Array, mime: string): Promise<void>;
  remove(bucket: string, path: string): Promise<void>;
}
export interface Repo {
  getResource(id: string): Promise<ResourceRow | null>;
  getFile(id: string): Promise<FileRow | null>;
  insertFile(row: Omit<FileRow, 'id'> & { created_by: string | null }): Promise<string>;
  addVersion(v: { resource_id: string; file_id: string; action: VersionAction; preset: unknown; note: string | null; created_by: string | null }): Promise<number>;
  getVersion(id: string): Promise<{ id: string; resource_id: string; file_id: string; version_no: number } | null>;
  updateResource(id: string, patch: Record<string, unknown>): Promise<void>;
  updateJob(id: string, patch: Record<string, unknown>): Promise<void>;
  log(entry: { job_id: string | null; resource_id: string; level: 'info' | 'warning' | 'error'; message: string; details?: unknown; actor_id: string | null }): Promise<void>;
}
export interface Deps { store: Store; repo: Repo; now?: () => Date; uuid?: () => string; }

export class DocumentError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const uuid = (d: Deps) => (d.uuid ?? (() => crypto.randomUUID()))();

/** Verifies an uploaded original (content type, size, integrity) and records it. */
export async function finalizeOriginal(d: Deps, a: {
  resourceId: string; path: string; actorId: string; maxBytes: number;
}): Promise<{ fileId: string; mime: string; format: string; sha256: string; pageCount: number | null; versionNo: number }> {
  if (!a.path.startsWith(`${a.resourceId}/`) || a.path.includes('..')) {
    throw new DocumentError('Upload path must be inside the resource folder');
  }
  const res = await d.repo.getResource(a.resourceId);
  if (!res) throw new DocumentError('Resource not found', 404);

  const bytes = await d.store.download(ORIGINALS, a.path);
  const fail = async (msg: string) => {
    await d.store.remove(ORIGINALS, a.path);
    await d.repo.log({ job_id: null, resource_id: a.resourceId, level: 'error', message: msg, actor_id: a.actorId });
    throw new DocumentError(msg);
  };
  if (bytes.length === 0) await fail('The uploaded file is empty');
  if (bytes.length > a.maxBytes) await fail(`File exceeds the ${Math.round(a.maxBytes / 1048576)} MB limit`);
  const kind = sniffFile(bytes);
  if (!kind) return await fail('Unsupported or unrecognised file type');

  let pageCount: number | null = null;
  if (kind.mime === 'application/pdf') {
    try { pageCount = await countPdfPages(bytes); }
    catch (e) { await fail(/encrypt/i.test(String(e)) ? 'Encrypted / password-protected PDFs are not accepted' : 'The PDF is damaged and cannot be opened'); }
  }
  const sha = await sha256Hex(bytes);
  const fileId = await d.repo.insertFile({
    resource_id: a.resourceId, kind: 'original', bucket: ORIGINALS, path: a.path, mime_type: kind.mime,
    size_bytes: bytes.length, sha256: sha, page_count: pageCount, created_by: a.actorId,
  });
  const versionNo = await d.repo.addVersion({
    resource_id: a.resourceId, file_id: fileId, action: res.original_file_id ? 'file_replaced' : 'original_uploaded',
    preset: null, note: null, created_by: a.actorId,
  });
  await d.repo.updateResource(a.resourceId, {
    original_file_id: fileId, file_format: kind.format, file_size_bytes: bytes.length,
  });
  await d.repo.log({ job_id: null, resource_id: a.resourceId, level: 'info', message: 'Original verified and stored',
    details: { mime: kind.mime, size: bytes.length, sha256: sha, pages: pageCount }, actor_id: a.actorId });
  return { fileId, mime: kind.mime, format: kind.format, sha256: sha, pageCount, versionNo };
}

async function loadOriginal(d: Deps, resourceId: string) {
  const res = await d.repo.getResource(resourceId);
  if (!res) throw new DocumentError('Resource not found', 404);
  if (!res.original_file_id) throw new DocumentError('This resource has no original file yet');
  const file = await d.repo.getFile(res.original_file_id);
  if (!file) throw new DocumentError('Original file record is missing', 500);
  const bytes = await d.store.download(file.bucket, file.path);
  if (file.sha256 && (await sha256Hex(bytes)) !== file.sha256) {
    throw new DocumentError('Integrity check failed: the stored original does not match its checksum', 500);
  }
  return { res, file, bytes };
}

/**
 * Generates a watermarked derivative from the preserved original.
 * preview → stored as kind 'preview', resource unchanged.
 * apply / regenerate → becomes the published file and a new version.
 */
export async function runWatermarkJob(d: Deps, a: {
  jobId: string; resourceId: string; action: 'preview' | 'apply' | 'regenerate';
  options: WatermarkOptions; logo: { bytes: Uint8Array; mime: string } | null; actorId: string;
}): Promise<{ fileId: string; versionNo: number | null }> {
  const now = (d.now ?? (() => new Date()))();
  await d.repo.updateJob(a.jobId, { status: 'processing', started_at: now.toISOString(), progress: 10 });
  try {
    const { file, bytes } = await loadOriginal(d, a.resourceId);
    if (file.mime_type !== 'application/pdf') {
      throw new DocumentError('Watermarking is available for PDF files. Publish the original for other formats.');
    }
    await d.repo.updateJob(a.jobId, { progress: 30 });
    const out = await applyWatermark(bytes, a.options, a.logo);
    await d.repo.updateJob(a.jobId, { progress: 70 });

    const isPreview = a.action === 'preview';
    const path = isPreview ? `previews/${a.resourceId}/${a.jobId}.pdf` : `${a.resourceId}/${uuid(d)}-watermarked.pdf`;
    await d.store.upload(PUBLISHED, path, out.bytes, 'application/pdf');
    const fileId = await d.repo.insertFile({
      resource_id: a.resourceId, kind: isPreview ? 'preview' : 'watermarked', bucket: PUBLISHED, path,
      mime_type: 'application/pdf', size_bytes: out.bytes.length, sha256: await sha256Hex(out.bytes),
      page_count: out.pageCount, created_by: a.actorId,
    });
    let versionNo: number | null = null;
    if (!isPreview) {
      versionNo = await d.repo.addVersion({
        resource_id: a.resourceId, file_id: fileId, action: a.action === 'apply' ? 'watermark_applied' : 'watermark_regenerated',
        preset: a.options, note: null, created_by: a.actorId,
      });
      await d.repo.updateResource(a.resourceId, { published_file_id: fileId });
    }
    await d.repo.updateJob(a.jobId, {
      status: 'completed', progress: 100, result_file_id: fileId, finished_at: new Date().toISOString(),
    });
    await d.repo.log({ job_id: a.jobId, resource_id: a.resourceId, level: 'info',
      message: isPreview ? 'Preview generated' : `Watermark ${a.action === 'apply' ? 'applied' : 'regenerated'}`,
      details: { pages: out.pageCount, pagesMarked: out.pagesMarked, size: out.bytes.length, versionNo }, actor_id: a.actorId });
    return { fileId, versionNo };
  } catch (err) {
    const message = err instanceof DocumentError || err instanceof WatermarkError ? err.message : 'Processing failed';
    await d.repo.updateJob(a.jobId, { status: 'failed', error: message, finished_at: new Date().toISOString() });
    await d.repo.log({ job_id: a.jobId, resource_id: a.resourceId, level: 'error', message,
      details: { error: String((err as Error)?.message ?? err) }, actor_id: a.actorId });
    throw err;
  }
}

/**
 * Removes the platform watermark by publishing an exact copy of the preserved original
 * (no pixel erasure). Also used to publish non-PDF files without a watermark.
 */
export async function publishOriginalCopy(d: Deps, a: {
  resourceId: string; actorId: string; action: 'remove' | 'publish_original'; jobId: string | null;
}): Promise<{ fileId: string; versionNo: number }> {
  const { file, bytes } = await loadOriginal(d, a.resourceId);
  const ext = EXTENSION[file.mime_type] ?? 'bin';
  const path = `${a.resourceId}/${uuid(d)}-original.${ext}`;
  await d.store.upload(PUBLISHED, path, bytes, file.mime_type);
  const fileId = await d.repo.insertFile({
    resource_id: a.resourceId, kind: 'restored', bucket: PUBLISHED, path, mime_type: file.mime_type,
    size_bytes: bytes.length, sha256: file.sha256, page_count: file.page_count, created_by: a.actorId,
  });
  const versionNo = await d.repo.addVersion({
    resource_id: a.resourceId, file_id: fileId, action: a.action === 'remove' ? 'watermark_removed' : 'published_original',
    preset: null, note: null, created_by: a.actorId,
  });
  await d.repo.updateResource(a.resourceId, { published_file_id: fileId });
  if (a.jobId) {
    await d.repo.updateJob(a.jobId, { status: 'completed', progress: 100, result_file_id: fileId, finished_at: new Date().toISOString() });
  }
  await d.repo.log({ job_id: a.jobId, resource_id: a.resourceId, level: 'info',
    message: a.action === 'remove' ? 'Watermark removed: original restored' : 'Original published without watermark',
    details: { versionNo, sha256: file.sha256 }, actor_id: a.actorId });
  return { fileId, versionNo };
}

/** Re-publishes the file of an earlier version (e.g. an earlier watermark style). */
export async function restoreVersion(d: Deps, a: { versionId: string; actorId: string }) {
  const v = await d.repo.getVersion(a.versionId);
  if (!v) throw new DocumentError('Version not found', 404);
  const file = await d.repo.getFile(v.file_id);
  if (!file || file.bucket !== PUBLISHED) throw new DocumentError('Only published derivatives can be restored as the live file');
  const versionNo = await d.repo.addVersion({
    resource_id: v.resource_id, file_id: v.file_id, action: 'version_restored', preset: null,
    note: `Restored version ${v.version_no}`, created_by: a.actorId,
  });
  await d.repo.updateResource(v.resource_id, { published_file_id: v.file_id });
  await d.repo.log({ job_id: null, resource_id: v.resource_id, level: 'info', message: `Version ${v.version_no} restored`,
    details: { versionNo }, actor_id: a.actorId });
  return { fileId: v.file_id, versionNo };
}
