import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, ExternalLink, Pin } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { ANNOUNCEMENT_CATEGORIES, type Announcement } from '@/lib/types';
import { formatDate, safeExternalUrl } from '@/lib/format';

export const ANNOUNCEMENT_SELECT =
  'id, slug, title, summary, category, is_pinned, publish_at, expires_at, external_url, eligibility, deadline, institution, created_at';

/** RLS returns only live announcements (published / due scheduled, not expired). */
export function useAnnouncements(opts: { categories?: string[]; limit?: number; page?: number; q?: string }) {
  const limit = opts.limit ?? 10;
  const page = opts.page ?? 1;
  return useQuery({
    queryKey: ['announcements', opts],
    placeholderData: (prev) => prev,
    queryFn: async () => {
      let q = supabase.from('announcements').select(ANNOUNCEMENT_SELECT, { count: 'exact' });
      if (opts.categories?.length) q = q.in('category', opts.categories);
      if (opts.q) q = q.textSearch('search_vector', opts.q, { type: 'websearch', config: 'simple' });
      const { data, error, count } = await q.order('is_pinned', { ascending: false }).order('publish_at', { ascending: false })
        .range((page - 1) * limit, page * limit - 1);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as Announcement[], total: count ?? 0 };
    },
  });
}

export function AnnouncementItem({ a }: { a: Announcement }) {
  const ext = safeExternalUrl(a.external_url);
  return (
    <article className="card p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="badge bg-surface text-navy">{ANNOUNCEMENT_CATEGORIES[a.category] ?? a.category}</span>
        {a.is_pinned && <span className="badge bg-navy text-white"><Pin className="mr-1 h-3 w-3" aria-hidden />Pinned</span>}
        <span>{formatDate(a.publish_at)}</span>
      </div>
      <h3 className="mt-2 font-serif text-base"><Link to={`/updates/${a.slug}`} className="hover:underline">{a.title}</Link></h3>
      {a.summary && <p className="mt-1 line-clamp-2 text-sm">{a.summary}</p>}
      {(a.deadline || a.institution) && (
        <p className="mt-2 flex flex-wrap items-center gap-3 text-xs">
          {a.institution && <span>{a.institution}</span>}
          {a.deadline && <span className="flex items-center gap-1 font-medium text-navy"><CalendarClock className="h-3.5 w-3.5" aria-hidden /> Deadline {formatDate(a.deadline)}</span>}
        </p>
      )}
      {ext && (
        <a className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-navy underline" href={ext} target="_blank" rel="noopener noreferrer">
          Official link <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      )}
    </article>
  );
}
