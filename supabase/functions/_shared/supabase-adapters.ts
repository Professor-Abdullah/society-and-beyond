// Supabase implementations of the Store / Repo interfaces used by documents-core.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Repo, Store, FileRow } from './documents-core.ts';

function must<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

export function supabaseStore(admin: SupabaseClient): Store {
  return {
    async download(bucket, path) {
      const { data, error } = await admin.storage.from(bucket).download(path);
      if (error || !data) throw new Error(`Download failed: ${error?.message ?? 'no data'}`);
      return new Uint8Array(await data.arrayBuffer());
    },
    async upload(bucket, path, bytes, mime) {
      const { error } = await admin.storage.from(bucket).upload(path, bytes, { contentType: mime, upsert: false });
      if (error) throw new Error(`Upload failed: ${error.message}`);
    },
    async remove(bucket, path) {
      await admin.storage.from(bucket).remove([path]);
    },
  };
}

export function supabaseRepo(admin: SupabaseClient): Repo {
  return {
    async getResource(id) {
      const { data } = await admin.from('resources').select('id, status, original_file_id, published_file_id')
        .eq('id', id).is('deleted_at', null).maybeSingle();
      return data;
    },
    async getFile(id) {
      const { data } = await admin.from('resource_files').select('*').eq('id', id).maybeSingle();
      return data as FileRow | null;
    },
    async insertFile(row) {
      return (must(await admin.from('resource_files').insert(row).select('id').single(), 'insert file') as { id: string }).id;
    },
    async addVersion(v) {
      // retry on the rare unique-violation race between two concurrent jobs
      for (let attempt = 0; attempt < 3; attempt++) {
        const { data: last } = await admin.from('resource_versions').select('version_no')
          .eq('resource_id', v.resource_id).order('version_no', { ascending: false }).limit(1).maybeSingle();
        const version_no = (last?.version_no ?? 0) + 1;
        const { error } = await admin.from('resource_versions').insert({ ...v, version_no });
        if (!error) return version_no;
        if (error.code !== '23505') throw new Error(`insert version: ${error.message}`);
      }
      throw new Error('Could not allocate a version number');
    },
    async getVersion(id) {
      const { data } = await admin.from('resource_versions').select('id, resource_id, file_id, version_no').eq('id', id).maybeSingle();
      return data;
    },
    async updateResource(id, patch) {
      must(await admin.from('resources').update(patch).eq('id', id), 'update resource');
    },
    async updateJob(id, patch) {
      must(await admin.from('watermark_jobs').update(patch).eq('id', id), 'update job');
    },
    async log(e) {
      await admin.from('document_processing_logs').insert({ ...e, details: e.details ?? {} });
    },
  };
}
