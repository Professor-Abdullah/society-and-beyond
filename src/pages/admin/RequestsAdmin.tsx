import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { REQUEST_STATUS, REQUEST_TYPES } from '@/lib/types';
import { formatDate, formatDateTime, pgSafe } from '@/lib/format';
import { useDebounce } from '@/hooks/data';
import { useAuthors } from '@/components/moderation';
import { EmptyState, ErrorBox, Modal, PageHeader, Pagination, Spinner, StatusBadge, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';

interface Row {
  id: string; title: string; description: string; request_type: string; status: string; created_at: string; requester_id: string | null;
  assigned_to: string | null; attachment_path: string | null; fulfilled_resource_id: string | null;
  subject: { name: string } | null; department: { name: string } | null; semester: { name: string } | null; education_level: { name: string } | null;
}

export default function RequestsAdmin() {
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Row | null>(null);
  const size = 20;
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-requests', status, page],
    placeholderData: (p) => p,
    queryFn: async () => {
      let q = supabase.from('resource_requests').select('*, subject:subjects(name), department:departments(name), semester:semesters(name), education_level:education_levels(name)', { count: 'exact' });
      if (status) q = q.eq('status', status);
      const { data, error, count } = await q.order('created_at', { ascending: status === 'pending' }).range((page - 1) * size, page * size - 1);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as Row[], total: count ?? 0 };
    },
  });
  const authors = useAuthors((data?.rows ?? []).flatMap((r) => [r.requester_id, r.assigned_to]));

  return (
    <RequirePermission perm="requests.manage">
      <PageHeader title="Resource Requests" description="Assign, respond to and fulfil student requests. Students are notified on every response and status change." />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {['pending', 'in_progress', 'fulfilled', 'rejected', ''].map((s) => (
          <button key={s} role="tab" aria-selected={status === s} className={status === s ? 'btn-primary' : 'btn-secondary'} onClick={() => { setStatus(s); setPage(1); }}>{s ? REQUEST_STATUS[s] : 'All'}</button>
        ))}
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : !data?.rows.length ? <EmptyState title="No requests" /> : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>Request</th><th>Type</th><th>Classification</th><th>Student</th><th>Assigned</th><th>Status</th><th>Date</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td><button className="text-left font-medium hover:underline" onClick={() => setOpen(r)}>{r.title}</button></td>
                  <td className="text-xs">{REQUEST_TYPES[r.request_type]}</td>
                  <td className="text-xs">{[r.education_level?.name, r.department?.name, r.semester?.name, r.subject?.name].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="text-xs">{authors.data?.get(r.requester_id ?? '')?.full_name ?? '—'}</td>
                  <td className="text-xs">{authors.data?.get(r.assigned_to ?? '')?.full_name ?? '—'}</td>
                  <td><StatusBadge status={r.status} /></td>
                  <td className="whitespace-nowrap text-xs">{formatDate(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pageSize={size} total={data?.total ?? 0} onChange={setPage} />
      {open && <RequestDetail r={open} onClose={() => setOpen(null)} />}
    </RequirePermission>
  );
}

function RequestDetail({ r, onClose }: { r: Row; onClose: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [status, setStatus] = useState('');
  const [assignMe, setAssignMe] = useState(!r.assigned_to);
  const [resText, setResText] = useState('');
  const [resourceId, setResourceId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const rq = useDebounce(pgSafe(resText), 300);
  const responses = useQuery({
    queryKey: ['request-responses', r.id],
    queryFn: async () => (await supabase.from('resource_request_responses').select('*').eq('request_id', r.id).order('created_at')).data ?? [],
  });
  const resources = useQuery({
    queryKey: ['fulfil-search', rq],
    enabled: rq.length >= 3,
    queryFn: async () => (await supabase.from('resources').select('id, title').eq('status', 'published').ilike('title', `%${rq}%`).limit(8)).data ?? [],
  });
  const authors = useAuthors((responses.data ?? []).map((x) => x.author_id));
  const openAttachment = async () => {
    const { data } = await supabase.storage.from('request-attachments').createSignedUrl(r.attachment_path!, 60);
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim() && !status) return setErr('Write a response or choose a new status');
    if (status === 'fulfilled' && !resourceId && !body.trim()) return setErr('Link the resource or explain how it was fulfilled');
    const { error } = await supabase.rpc('respond_to_request', {
      p_request: r.id, p_body: body.trim(), p_status: status || null, p_assign: assignMe ? user!.id : null, p_resource: resourceId || null,
    });
    if (error) return setErr(friendlyError(error));
    toast('success', 'Response sent'); setBody(''); setStatus(''); setErr(null);
    void responses.refetch(); void qc.invalidateQueries({ queryKey: ['admin-requests'] });
  };
  return (
    <Modal open onClose={onClose} title={r.title} wide>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} /><span>{REQUEST_TYPES[r.request_type]}</span><span>· {formatDateTime(r.created_at)}</span></div>
        <p className="whitespace-pre-line">{r.description}</p>
        {r.attachment_path && <button className="btn-secondary btn-sm" onClick={openAttachment}>Open attachment</button>}
        <ul className="space-y-2">
          {responses.data?.map((x) => (
            <li key={x.id} className="rounded-lg border border-line p-3">
              <p className="text-xs">{authors.data?.get(x.author_id)?.full_name ?? '—'} · {formatDateTime(x.created_at)}{x.status_change && <> · <StatusBadge status={x.status_change} /></>}</p>
              <p className="mt-1 whitespace-pre-line">{x.body}</p>
            </li>
          ))}
        </ul>
        <form onSubmit={submit} className="space-y-3 border-t border-line pt-4">
          <label className="label" htmlFor="resp">Response to the student</label>
          <textarea id="resp" className="input" rows={3} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="st">Change status</label>
              <select id="st" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Keep current</option>{Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <label className="mt-6 flex items-center gap-2"><input type="checkbox" checked={assignMe} onChange={(e) => setAssignMe(e.target.checked)} /> Assign to me</label>
          </div>
          {status === 'fulfilled' && (
            <div><label className="label" htmlFor="fr">Link published resource</label>
              <input id="fr" className="input" placeholder="Search published titles" value={resText} onChange={(e) => setResText(e.target.value)} />
              {resources.data && (
                <select className="input mt-2" aria-label="Resource" value={resourceId} onChange={(e) => setResourceId(e.target.value)}>
                  <option value="">—</option>{resources.data.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                </select>
              )}</div>
          )}
          <ErrorBox error={err} />
          <button className="btn-primary">Send response</button>
        </form>
      </div>
    </Modal>
  );
}
