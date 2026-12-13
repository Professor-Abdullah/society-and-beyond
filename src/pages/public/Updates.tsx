import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, ExternalLink, Paperclip } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { ANNOUNCEMENT_CATEGORIES, type Announcement } from '@/lib/types';
import { formatDate, safeExternalUrl } from '@/lib/format';
import { useDebounce } from '@/hooks/data';
import { AnnouncementItem, useAnnouncements } from '@/components/announcements';
import { EmptyState, ErrorBox, PageHeader, Pagination, Spinner } from '@/components/ui';

const OPPORTUNITIES = ['scholarships', 'admissions', 'educational_opportunities'];

export function UpdatesPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'opportunities' ? 'opportunities' : 'all';
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [text, setText] = useState('');
  const q = useDebounce(text.trim(), 350);
  const cats = category ? [category] : tab === 'opportunities' ? OPPORTUNITIES : undefined;
  const { data, isLoading, error } = useAnnouncements({ categories: cats, page, limit: 10, q: q || undefined });

  return (
    <div className="container-page py-10">
      <PageHeader title="Updates" description="Date sheets, examination updates, results, notices, admissions, scholarships and merit lists. Always confirm details on the official source linked in each update." />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'btn-primary' : 'btn-secondary'} onClick={() => { setParams({}); setCategory(''); setPage(1); }}>All updates</button>
        <button role="tab" aria-selected={tab === 'opportunities'} className={tab === 'opportunities' ? 'btn-primary' : 'btn-secondary'} onClick={() => { setParams({ tab: 'opportunities' }); setCategory(''); setPage(1); }}>Scholarships &amp; Admissions</button>
      </div>
      <div className="card mb-6 grid gap-3 p-4 sm:grid-cols-2">
        <input className="input" type="search" placeholder="Search updates" aria-label="Search updates" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} />
        <select className="input" aria-label="Category" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
          <option value="">All categories</option>
          {Object.entries(ANNOUNCEMENT_CATEGORIES).filter(([k]) => tab === 'all' || OPPORTUNITIES.includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : data?.rows.length ? (
        <>
          <div className="grid gap-3 md:grid-cols-2">{data.rows.map((a) => <AnnouncementItem key={a.id} a={a} />)}</div>
          <Pagination page={page} pageSize={10} total={data.total} onChange={setPage} />
        </>
      ) : <EmptyState title="No updates found" />}
    </div>
  );
}

export function UpdateDetail() {
  const { slug } = useParams();
  const { data, isLoading, error } = useQuery({
    queryKey: ['announcement', slug],
    queryFn: async () => {
      const { data, error } = await supabase.from('announcements')
        .select('*, announcement_attachments(id, file_name, path, size_bytes)').eq('slug', slug!).maybeSingle();
      if (error) throw error;
      return data as (Announcement & { announcement_attachments: { id: string; file_name: string; path: string }[] }) | null;
    },
  });
  const openAttachment = async (path: string) => {
    const { data } = await supabase.storage.from('announcements').createSignedUrl(path, 60);
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
  };

  if (isLoading) return <Spinner />;
  if (error) return <div className="container-page py-10"><ErrorBox error={error} /></div>;
  if (!data) return <div className="container-page py-16"><EmptyState title="Update not found"><Link className="underline" to="/updates">All updates</Link></EmptyState></div>;
  const ext = safeExternalUrl(data.external_url);
  return (
    <article className="container-page max-w-3xl py-10">
      <nav className="mb-3 text-sm"><Link className="hover:underline" to="/updates">Updates</Link></nav>
      <span className="badge bg-surface text-navy">{ANNOUNCEMENT_CATEGORIES[data.category]}</span>
      <h1 className="mt-3 text-3xl">{data.title}</h1>
      <p className="mt-2 text-sm">Published {formatDate(data.publish_at)}{data.expires_at && ` · Valid until ${formatDate(data.expires_at)}`}</p>
      {(data.institution || data.deadline) && (
        <div className="card mt-5 grid gap-2 p-4 text-sm sm:grid-cols-2">
          {data.institution && <p><span className="font-medium text-navy">Institution:</span> {data.institution}</p>}
          {data.deadline && <p className="flex items-center gap-1"><CalendarClock className="h-4 w-4" aria-hidden /><span className="font-medium text-navy">Deadline:</span> {formatDate(data.deadline)}</p>}
        </div>
      )}
      {data.summary && <p className="mt-5 text-lg text-navy">{data.summary}</p>}
      <div className="mt-4 whitespace-pre-line leading-relaxed">{data.body}</div>
      {data.eligibility && (<><h2 className="mt-6 text-xl">Eligibility</h2><p className="mt-2 whitespace-pre-line">{data.eligibility}</p></>)}
      {data.announcement_attachments?.length > 0 && (
        <div className="mt-6"><h2 className="text-lg">Attachments</h2>
          <ul className="mt-2 space-y-1">{data.announcement_attachments.map((f) => (
            <li key={f.id}><button className="inline-flex items-center gap-1 text-sm text-navy underline" onClick={() => openAttachment(f.path)}><Paperclip className="h-4 w-4" aria-hidden />{f.file_name}</button></li>
          ))}</ul>
        </div>
      )}
      {ext && <a href={ext} target="_blank" rel="noopener noreferrer" className="btn-primary mt-6">Open official source <ExternalLink className="h-4 w-4" aria-hidden /></a>}
    </article>
  );
}
