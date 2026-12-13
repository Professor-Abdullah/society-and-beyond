import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Flag, FileText } from 'lucide-react';
import { supabase, friendlyError } from '@/lib/supabase';
import { RESOURCE_CARD_SELECT, type Resource } from '@/lib/types';
import { compact, formatBytes, formatDate } from '@/lib/format';
import { BookmarkButton, DownloadButton, ResourceGrid, getResourceUrl } from '@/components/resources';
import { ErrorBox, Modal, Spinner, EmptyState, useToast } from '@/components/ui';
import { useAuth } from '@/context/AuthContext';

const REPORT_REASONS: Record<string, string> = {
  incorrect: 'Incorrect content', incomplete: 'Incomplete or missing pages', wrong_category: 'Wrong subject or category',
  poor_quality: 'Poor scan quality', copyright: 'Copyright concern', other: 'Other',
};

export default function ResourceDetail() {
  const { slug } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [preview, setPreview] = useState<{ url: string; mime: string } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const { data: r, isLoading, error } = useQuery({
    queryKey: ['resource', slug],
    queryFn: async () => {
      const { data, error } = await supabase.from('resources')
        .select(`${RESOURCE_CARD_SELECT}, keywords, subject_id, department_id`)
        .eq('slug', slug!).eq('status', 'published').is('deleted_at', null).maybeSingle();
      if (error) throw error;
      return data as unknown as (Resource & { subject_id: string | null; department_id: string | null }) | null;
    },
  });

  const related = useQuery({
    queryKey: ['related', r?.id],
    enabled: Boolean(r && (r.subject_id || r.department_id)),
    queryFn: async () => {
      let q = supabase.from('resources').select(RESOURCE_CARD_SELECT).eq('status', 'published').is('deleted_at', null).neq('id', r!.id);
      q = r!.subject_id ? q.eq('subject_id', r!.subject_id) : q.eq('department_id', r!.department_id!);
      const { data } = await q.order('published_at', { ascending: false }).limit(3);
      return (data ?? []) as unknown as Resource[];
    },
  });

  // Views are counted for signed-in users (deduplicated hourly in the database).
  useEffect(() => { if (r?.id && user) void supabase.rpc('record_resource_view', { p_resource: r.id }); }, [r?.id, user]);

  const openPreview = async () => {
    if (!r) return;
    setLoadingPreview(true); setPreviewErr(null);
    try {
      const res = await getResourceUrl(r.id, 'preview');
      setPreview({ url: res.url, mime: res.mime_type });
    } catch (e) { setPreviewErr(friendlyError(e)); }
    setLoadingPreview(false);
  };

  if (isLoading) return <Spinner />;
  if (error) return <div className="container-page py-10"><ErrorBox error={error} /></div>;
  if (!r) return <div className="container-page py-16"><EmptyState title="Resource not found">It may have been unpublished. <Link className="underline" to="/library">Back to the library</Link></EmptyState></div>;

  const facts: [string, string | null | undefined][] = [
    ['Resource type', r.category?.name], ['Education level', r.education_level?.name], ['Department', r.department?.name],
    ['Semester / Class', r.semester?.name], ['Subject', r.subject?.name], ['College', r.college?.name],
    ['Academic year', r.academic_year?.label], ['File', `${r.file_format ?? '—'} · ${formatBytes(r.file_size_bytes)}`],
    ['Published', formatDate(r.published_at)], ['Views', compact(r.view_count)], ['Downloads', compact(r.download_count)],
  ];

  return (
    <div className="container-page py-10">
      <nav className="mb-4 text-sm" aria-label="Breadcrumb"><Link to="/library" className="hover:underline">Digital Library</Link> / <span className="text-navy">{r.title}</span></nav>
      <div className="grid gap-8 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <h1 className="text-2xl sm:text-3xl">{r.title}</h1>
          {r.description && <p className="mt-3 whitespace-pre-line">{r.description}</p>}
          <div className="mt-5 flex flex-wrap gap-2">
            <DownloadButton resource={r} />
            <button className="btn-secondary" onClick={openPreview} disabled={loadingPreview}><FileText className="h-4 w-4" aria-hidden /> {loadingPreview ? 'Loading…' : 'Preview'}</button>
            <BookmarkButton resourceId={r.id} />
            {user && <button className="btn-ghost" onClick={() => setReportOpen(true)}><Flag className="h-4 w-4" aria-hidden /> Report an issue</button>}
          </div>
          <div className="mt-6">
            <ErrorBox error={previewErr} />
            {preview && (preview.mime === 'application/pdf' ? (
              <iframe title={`Preview of ${r.title}`} src={`${preview.url}#toolbar=1&view=FitH`} className="h-[75vh] w-full rounded-xl border border-line" />
            ) : preview.mime.startsWith('image/') ? (
              <img src={preview.url} alt={r.title} className="max-h-[75vh] w-full rounded-xl border border-line object-contain" />
            ) : (
              <p className="card p-4 text-sm">Preview is available for PDF and image files. Please download this {r.file_format} file to open it.</p>
            ))}
          </div>
        </div>
        <aside className="card h-fit p-5">
          <h2 className="text-lg">Details</h2>
          <dl className="mt-3 divide-y divide-line text-sm">
            {facts.filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 py-2"><dt>{k}</dt><dd className="text-right font-medium text-navy">{v}</dd></div>
            ))}
          </dl>
        </aside>
      </div>

      {related.data && related.data.length > 0 && (
        <section className="mt-12">
          <h2 className="mb-4 text-xl">Related materials</h2>
          <ResourceGrid rows={related.data} />
        </section>
      )}

      <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} resourceId={r.id} onDone={() => toast('success', 'Thank you. The team will review this resource.')} />
    </div>
  );
}

function ReportModal({ open, onClose, resourceId, onDone }: { open: boolean; onClose: () => void; resourceId: string; onDone: () => void }) {
  const [reason, setReason] = useState('incorrect');
  const [details, setDetails] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    const { error } = await supabase.from('resource_reports').insert({ resource_id: resourceId, reason, details: details.trim() || null });
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    setDetails(''); onClose(); onDone();
  };
  return (
    <Modal open={open} onClose={onClose} title="Report an issue with this resource">
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="label" htmlFor="rr">Reason</label>
          <select id="rr" className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
            {Object.entries(REPORT_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="rd">Details (optional)</label>
          <textarea id="rd" className="input" rows={4} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
        </div>
        <ErrorBox error={err} />
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Submit report</button></div>
      </form>
    </Modal>
  );
}
