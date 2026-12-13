import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { callFunction, friendlyError } from '@/lib/supabase';
import { formatBytes, formatDateTime } from '@/lib/format';
import { EmptyState, ErrorBox, PageHeader, Pagination, Spinner, StatusBadge, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';
import { TransitionButtons, useAdminResources } from './LibraryAdmin';
import { useAuthors } from '@/components/moderation';

export default function Approvals() {
  const [tab, setTab] = useState<'pending_review' | 'approved'>('pending_review');
  const [page, setPage] = useState(1);
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, error } = useAdminResources(tab, '', page);
  const authors = useAuthors((data?.rows ?? []).map((r) => r.uploaded_by));
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-resources'] });
  const preview = async (fileId: string | null) => {
    if (!fileId) return toast('error', 'No file attached');
    try { const { url } = await callFunction<{ url: string }>('documents', { action: 'signed_url', file_id: fileId }); window.open(url, '_blank', 'noopener'); }
    catch (e) { toast('error', friendlyError(e)); }
  };

  return (
    <RequirePermission perm="resources.approve">
      <PageHeader title="Pending Approvals" description="Review submitted resources. Approved resources need a published file (watermarked or original) before publishing." />
      <div className="mb-4 flex gap-2" role="tablist">
        <button role="tab" aria-selected={tab === 'pending_review'} className={tab === 'pending_review' ? 'btn-primary' : 'btn-secondary'} onClick={() => { setTab('pending_review'); setPage(1); }}>Awaiting review</button>
        <button role="tab" aria-selected={tab === 'approved'} className={tab === 'approved' ? 'btn-primary' : 'btn-secondary'} onClick={() => { setTab('approved'); setPage(1); }}>Approved, not published</button>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : !data?.rows.length ? <EmptyState title="Nothing waiting" /> : (
        <ul className="space-y-3">
          {data.rows.map((r) => (
            <li key={r.id} className="card p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0">
                  <p className="font-medium text-navy">{r.title}</p>
                  <p className="mt-0.5 text-xs">{r.category?.name} · {[r.education_level?.name, r.department?.name, r.semester?.name, r.subject?.name, r.academic_year?.label].filter(Boolean).join(' · ')}</p>
                  <p className="mt-0.5 text-xs">Uploaded by {authors.data?.get(r.uploaded_by ?? '')?.full_name ?? 'unknown'} · submitted {formatDateTime((r as unknown as { submitted_at: string }).submitted_at)} · {r.file_format} {formatBytes(r.file_size_bytes)}</p>
                  {r.description && <p className="mt-2 line-clamp-3 text-sm">{r.description}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-start gap-2 md:items-end">
                  <StatusBadge status={r.status} />
                  <div className="flex gap-1">
                    <button className="btn-secondary btn-sm" onClick={() => preview(r.original_file_id)}><Eye className="h-3.5 w-3.5" aria-hidden /> Original</button>
                    {r.published_file_id && <button className="btn-secondary btn-sm" onClick={() => preview(r.published_file_id)}><Eye className="h-3.5 w-3.5" aria-hidden /> Published copy</button>}
                  </div>
                  <TransitionButtons r={r} onDone={refresh} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pagination page={page} pageSize={20} total={data?.total ?? 0} onChange={setPage} />
    </RequirePermission>
  );
}
