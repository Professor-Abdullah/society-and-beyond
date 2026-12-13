// POST /functions/v1/documents
// Privileged document operations: finalize upload, watermark preview/apply/regenerate,
// remove watermark (restore original), publish original, restore version, signed staff URLs.
import { adminClient, audit, getCaller, handleError, HttpError, json, corsHeaders, requirePermission } from '../_shared/http.ts';
import {
  finalizeOriginal, runWatermarkJob, publishOriginalCopy, restoreVersion, DocumentError, type Deps,
} from '../_shared/documents-core.ts';
import { supabaseRepo, supabaseStore } from '../_shared/supabase-adapters.ts';
import type { WatermarkOptions } from '../_shared/watermark.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown, name: string) => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, `${name} must be a UUID`);
  return v;
};

function readOptions(raw: Record<string, unknown> | undefined): WatermarkOptions {
  const o = raw ?? {};
  return {
    mode: (['text', 'logo', 'logo_text'].includes(o.mode as string) ? o.mode : 'text') as WatermarkOptions['mode'],
    text: typeof o.text === 'string' ? o.text.slice(0, 120) : null,
    font: o.font as WatermarkOptions['font'],
    color: typeof o.color === 'string' ? o.color : undefined,
    opacity: Number(o.opacity ?? 0.15),
    size: Number(o.size ?? 48),
    rotation: Number(o.rotation ?? 45),
    position: o.position as WatermarkOptions['position'],
    tiled: Boolean(o.tiled),
    tileGap: Number(o.tile_gap ?? o.tileGap ?? 180),
    pages: o.pages as WatermarkOptions['pages'],
    pageList: typeof (o.page_list ?? o.pageList) === 'string' ? String(o.page_list ?? o.pageList) : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);
  try {
    const caller = await getCaller(req);
    const actor = caller.user!.id;
    const body = await req.json().catch(() => { throw new HttpError(400, 'Invalid JSON body'); });
    const action = String(body.action ?? '');
    const admin = adminClient();
    const deps: Deps = { store: supabaseStore(admin), repo: supabaseRepo(admin) };

    const loadResource = async (id: string) => {
      const { data } = await admin.from('resources').select('id, status, uploaded_by, title').eq('id', id).is('deleted_at', null).maybeSingle();
      if (!data) throw new HttpError(404, 'Resource not found');
      return data;
    };
    // Changing the file students receive on a live resource needs approval rights.
    const guardLive = (r: { status: string }) => {
      if (r.status === 'published') requirePermission(caller, 'resources.approve');
    };

    switch (action) {
      case 'finalize': {
        const resourceId = uuid(body.resource_id, 'resource_id');
        const r = await loadResource(resourceId);
        const isOwner = r.uploaded_by === actor && caller.permissions.has('resources.create') && ['draft', 'rejected'].includes(r.status);
        if (!isOwner) requirePermission(caller, 'resources.manage');
        const { data: s } = await admin.from('platform_settings').select('value').eq('key', 'uploads').maybeSingle();
        const maxMb = Math.min(Number(s?.value?.max_file_mb ?? 50), 100);
        const result = await finalizeOriginal(deps, { resourceId, path: String(body.path ?? ''), actorId: actor, maxBytes: maxMb * 1048576 });
        await audit(admin, actor, 'resource.file_uploaded', 'resource', resourceId, { sha256: result.sha256, format: result.format });
        return json(req, result);
      }

      case 'preview':
      case 'apply':
      case 'regenerate': {
        requirePermission(caller, 'watermark.manage');
        const resourceId = uuid(body.resource_id, 'resource_id');
        const r = await loadResource(resourceId);
        if (action !== 'preview') guardLive(r);

        let options = readOptions(body.options);
        let presetId: string | null = null;
        let logoPath: string | null = null;
        if (body.preset_id) {
          presetId = uuid(body.preset_id, 'preset_id');
          const { data: p } = await admin.from('watermark_presets').select('*').eq('id', presetId).maybeSingle();
          if (!p) throw new HttpError(404, 'Preset not found');
          options = readOptions({ ...p, ...(body.options ?? {}) });
          logoPath = p.logo_path;
        }
        let logo: { bytes: Uint8Array; mime: string } | null = null;
        if (options.mode !== 'text') {
          if (!logoPath) {
            const { data: b } = await admin.from('platform_settings').select('value').eq('key', 'branding').maybeSingle();
            logoPath = b?.value?.logo_path ?? null;
          }
          if (logoPath) {
            const { data: blob } = await admin.storage.from('platform-branding').download(logoPath);
            if (blob) logo = { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type };
          }
        }

        const { data: job, error } = await admin.from('watermark_jobs').insert({
          resource_id: resourceId, action, preset_id: presetId, options, requested_by: actor,
        }).select('id').single();
        if (error) throw new Error(error.message);

        const work = runWatermarkJob(deps, { jobId: job.id, resourceId, action, options, logo, actorId: actor })
          .then(() => action === 'preview' ? null : audit(admin, actor, `watermark.${action}`, 'resource', resourceId, { job_id: job.id }))
          .catch((e) => console.error('watermark job failed', job.id, e?.message));
        // Large files are processed after the response is sent; the client polls watermark_jobs.
        if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work);
        else await work;
        return json(req, { job_id: job.id }, 202);
      }

      case 'remove':
      case 'publish_original': {
        requirePermission(caller, 'watermark.manage');
        const resourceId = uuid(body.resource_id, 'resource_id');
        guardLive(await loadResource(resourceId));
        const { data: job } = await admin.from('watermark_jobs').insert({
          resource_id: resourceId, action, requested_by: actor, status: 'processing', started_at: new Date().toISOString(),
        }).select('id').single();
        let result;
        try {
          result = await publishOriginalCopy(deps, { resourceId, actorId: actor, action, jobId: job?.id ?? null });
        } catch (e) {
          if (job?.id) {
            await admin.from('watermark_jobs').update({ status: 'failed', error: (e as Error).message, finished_at: new Date().toISOString() }).eq('id', job.id);
          }
          throw e;
        }
        await audit(admin, actor, action === 'remove' ? 'watermark.remove' : 'resource.publish_original', 'resource', resourceId,
          { version_no: result.versionNo });
        return json(req, result);
      }

      case 'restore_version': {
        requirePermission(caller, 'watermark.manage');
        const versionId = uuid(body.version_id, 'version_id');
        const { data: v } = await admin.from('resource_versions').select('resource_id').eq('id', versionId).maybeSingle();
        if (!v) throw new HttpError(404, 'Version not found');
        guardLive(await loadResource(v.resource_id));
        const result = await restoreVersion(deps, { versionId, actorId: actor });
        await audit(admin, actor, 'resource.version_restored', 'resource', v.resource_id, { version_id: versionId });
        return json(req, result);
      }

      case 'signed_url': {
        // Staff-only preview of originals / derivatives (e.g. comparison view).
        const fileId = uuid(body.file_id, 'file_id');
        const { data: f } = await admin.from('resource_files').select('bucket, path, resource_id, resources(uploaded_by)')
          .eq('id', fileId).maybeSingle();
        if (!f) throw new HttpError(404, 'File not found');
        const owner = (f as unknown as { resources: { uploaded_by: string } | null }).resources?.uploaded_by === actor
          && caller.permissions.has('resources.create');   // my_permissions() is empty for suspended accounts
        if (!owner) requirePermission(caller, 'resources.view_all');
        const { data, error } = await admin.storage.from(f.bucket).createSignedUrl(f.path, 120);
        if (error) throw new Error(error.message);
        return json(req, { url: data.signedUrl, expires_in: 120 });
      }

      default:
        throw new HttpError(400, 'Unknown action');
    }
  } catch (err) {
    if (err instanceof DocumentError) return json(req, { error: err.message }, err.status);
    return handleError(req, err);
  }
});
