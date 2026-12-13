import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, Download, Eye, FileText } from 'lucide-react';
import { supabase, callFunction, friendlyError } from '@/lib/supabase';
import { RESOURCE_CARD_SELECT, type Resource } from '@/lib/types';
import { compact, formatBytes, formatDate, pgSafe } from '@/lib/format';
import { useAuth } from '@/context/AuthContext';
import { useToast } from './ui';

export interface ResourceFilters {
  q?: string; level?: string; program?: string; department?: string; semester?: string; subject?: string;
  category?: string; year?: string; college?: string; sort?: 'latest' | 'views' | 'downloads';
}

export const PAGE_SIZE = 12;

/** Server-side filtered, paginated query. Never loads the whole library. */
export function useResourceSearch(f: ResourceFilters, page: number, pageSize = PAGE_SIZE) {
  return useQuery({
    queryKey: ['resources', f, page, pageSize],
    placeholderData: (prev) => prev,
    queryFn: async () => {
      let q = supabase.from('resources').select(RESOURCE_CARD_SELECT, { count: 'exact' })
        .eq('status', 'published').is('deleted_at', null);
      const text = f.q ? pgSafe(f.q) : '';
      if (text) q = q.textSearch('search_vector', text, { type: 'websearch', config: 'simple' });
      if (f.level) q = q.eq('education_level_id', f.level);
      if (f.program) q = q.eq('degree_program_id', f.program);
      if (f.department) q = q.eq('department_id', f.department);
      if (f.semester) q = q.eq('semester_id', f.semester);
      if (f.subject) q = q.eq('subject_id', f.subject);
      if (f.category) q = q.eq('category_id', f.category);
      if (f.year) q = q.eq('academic_year_id', f.year);
      if (f.college) q = q.eq('college_id', f.college);
      const order = f.sort === 'views' ? 'view_count' : f.sort === 'downloads' ? 'download_count' : 'published_at';
      q = q.order(order, { ascending: false }).order('id').range((page - 1) * pageSize, page * pageSize - 1);
      const { data, error, count } = await q;
      if (error) throw error;
      return { rows: (data ?? []) as unknown as Resource[], total: count ?? 0 };
    },
  });
}

export function useBookmarks() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['bookmark-ids', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase.from('resource_bookmarks').select('resource_id').eq('user_id', user!.id).limit(1000);
      if (error) throw error;
      return new Set((data ?? []).map((b) => b.resource_id as string));
    },
  });
}

export function BookmarkButton({ resourceId, small }: { resourceId: string; small?: boolean }) {
  const { user } = useAuth();
  const { data: ids } = useBookmarks();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const on = ids?.has(resourceId) ?? false;
  const toggle = async () => {
    setBusy(true);
    const { error } = on
      ? await supabase.from('resource_bookmarks').delete().eq('user_id', user.id).eq('resource_id', resourceId)
      : await supabase.from('resource_bookmarks').insert({ user_id: user.id, resource_id: resourceId });
    setBusy(false);
    if (error) return toast('error', friendlyError(error));
    void qc.invalidateQueries({ queryKey: ['bookmark-ids', user.id] });
    void qc.invalidateQueries({ queryKey: ['bookmarks', user.id] });
  };
  return (
    <button onClick={toggle} disabled={busy} className={small ? 'btn-ghost btn-sm' : 'btn-secondary'}
      aria-pressed={on} aria-label={on ? 'Remove bookmark' : 'Bookmark this resource'}>
      {on ? <BookmarkCheck className="h-4 w-4" aria-hidden /> : <Bookmark className="h-4 w-4" aria-hidden />}
      {!small && (on ? 'Bookmarked' : 'Bookmark')}
    </button>
  );
}

export async function getResourceUrl(resourceId: string, mode: 'preview' | 'download') {
  return callFunction<{ url: string; mime_type: string; expires_in: number }>('secure-download', { resource_id: resourceId, mode });
}

export function DownloadButton({ resource, className = 'btn-primary' }: { resource: Pick<Resource, 'id' | 'title'>; className?: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const { url } = await getResourceUrl(resource.id, 'download');
      const a = document.createElement('a');
      a.href = url; a.rel = 'noopener'; a.click();
      void qc.invalidateQueries({ queryKey: ['resource'] });
    } catch (e) {
      toast('error', friendlyError(e));
    } finally { setBusy(false); }
  };
  return (
    <button className={className} onClick={go} disabled={busy}>
      <Download className="h-4 w-4" aria-hidden /> {busy ? 'Preparing…' : 'Download'}
    </button>
  );
}

export function ResourceCard({ r }: { r: Resource }) {
  const meta = [r.subject?.name, r.department?.name, r.semester?.name].filter(Boolean).join(' · ');
  return (
    <article className="card flex h-full flex-col p-4 transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <span className="badge bg-surface text-navy">{r.category?.name ?? 'Resource'}</span>
        <span className="text-xs font-medium text-slatetext">{r.file_format ?? '—'} · {formatBytes(r.file_size_bytes)}</span>
      </div>
      <h3 className="mt-3 line-clamp-2 font-serif text-base leading-snug">
        <Link to={`/resources/${r.slug}`} className="hover:underline">{r.title}</Link>
      </h3>
      {r.description && <p className="mt-1 line-clamp-2 text-sm">{r.description}</p>}
      <dl className="mt-3 space-y-1 text-xs">
        {meta && <div><dt className="sr-only">Subject, department, semester</dt><dd>{meta}</dd></div>}
        {(r.education_level?.name || r.academic_year?.label) && (
          <div><dt className="sr-only">Level and year</dt><dd>{[r.education_level?.name, r.academic_year?.label].filter(Boolean).join(' · ')}</dd></div>
        )}
      </dl>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3 text-xs">
        <span>{formatDate(r.published_at)}</span>
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1" title="Views"><Eye className="h-3.5 w-3.5" aria-hidden /><span className="sr-only">Views</span>{compact(r.view_count)}</span>
          <span className="flex items-center gap-1" title="Downloads"><Download className="h-3.5 w-3.5" aria-hidden /><span className="sr-only">Downloads</span>{compact(r.download_count)}</span>
          <BookmarkButton resourceId={r.id} small />
        </span>
      </div>
      <div className="mt-3 flex gap-2">
        <Link to={`/resources/${r.slug}`} className="btn-secondary btn-sm flex-1"><FileText className="h-3.5 w-3.5" aria-hidden /> Preview</Link>
        <DownloadButton resource={r} className="btn-primary btn-sm flex-1" />
      </div>
    </article>
  );
}

export function ResourceGrid({ rows }: { rows: Resource[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((r) => <ResourceCard key={r.id} r={r} />)}
    </div>
  );
}
