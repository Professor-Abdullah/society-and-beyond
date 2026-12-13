import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Stamp } from 'lucide-react';
import { supabase, callFunction, friendlyError } from '@/lib/supabase';
import { RESOURCE_CARD_SELECT, type Resource, type ResourceStatus } from '@/lib/types';
import { formatBytes, formatDate, formatDateTime, pgSafe } from '@/lib/format';
import { useDebounce } from '@/hooks/data';
import { useAuth } from '@/context/AuthContext';
import { uploadWithProgress, ACCEPTED_RESOURCE_TYPES } from '@/lib/upload';
import { EmptyState, ErrorBox, Modal, PageHeader, Pagination, Spinner, StatusBadge, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';
import { ResourceForm, cleanDraft, resourceSchema, type ResourceDraft } from './ResourceForm';

const STATUSES: ResourceStatus[] = ['draft', 'pending_review', 'approved', 'rejected', 'published', 'unpublished', 'archived'];

export function useAdminResources(status: string, q: string, page: number, size = 20) {
  return useQuery({
    queryKey: ['admin-resources', status, q, page],
    placeholderData: (p) => p,
    queryFn: async () => {
      let query = supabase.from('resources').select(`${RESOURCE_CARD_SELECT}, uploaded_by, rejection_reason, revision_notes, original_file_id, published_file_id, submitted_at, reviewed_at`, { count: 'exact' })
        .is('deleted_at', null);
      if (status) query = query.eq('status', status);
      if (q) query = query.ilike('title', `%${q}%`);
      const { data, error, count } = await query.order('created_at', { ascending: false }).range((page - 1) * size, page * size - 1);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as Resource[], total: count ?? 0 };
    },
  });
}

/** Status transitions offered in the UI; the database (transition_resource) is the authority. */
export function transitionsFor(r: Resource, can: (p: string) => boolean, uid?: string): { to: ResourceStatus; label: string; needsNote?: boolean }[] {
  const owner = r.uploaded_by === uid && can('resources.create');
  const editor = owner || can('resources.manage');
  const rev = can('resources.approve');
  const out: { to: ResourceStatus; label: string; needsNote?: boolean }[] = [];
  if (['draft', 'rejected'].includes(r.status) && editor) out.push({ to: 'pending_review', label: 'Submit for review' });
  if (r.status === 'pending_review' && rev) out.push({ to: 'approved', label: 'Approve' }, { to: 'rejected', label: 'Reject', needsNote: true }, { to: 'draft', label: 'Request revision', needsNote: true });
  if (r.status === 'pending_review' && owner && !rev) out.push({ to: 'draft', label: 'Withdraw' });
  if (['approved', 'unpublished'].includes(r.status) && rev) out.push({ to: 'published', label: 'Publish' });
  if (r.status === 'published' && rev) out.push({ to: 'unpublished', label: 'Unpublish' });
  if (r.status !== 'archived' && rev) out.push({ to: 'archived', label: 'Archive' });
  if (r.status === 'archived' && rev) out.push({ to: 'draft', label: 'Restore to draft' });
  return out;
}

export function TransitionButtons({ r, onDone }: { r: Resource; onDone: () => void }) {
  const { can, user } = useAuth();
  const toast = useToast();
  const [note, setNote] = useState<{ to: ResourceStatus; label: string } | null>(null);
  const [text, setText] = useState('');
  const go = async (to: ResourceStatus, p_note: string | null = null) => {
    const { error } = await supabase.rpc('transition_resource', { p_resource: r.id, p_to: to, p_note });
    if (error) return toast('error', friendlyError(error));
    toast('success', `Status changed to ${to.replace('_', ' ')}`); setNote(null); setText(''); onDone();
  };
  const list = transitionsFor(r, can, user?.id);
  return (
    <>
      <div className="flex flex-wrap gap-1">
        {list.map((t) => (
          <button key={t.to + t.label} className={t.to === 'rejected' || t.to === 'archived' ? 'btn-secondary btn-sm text-red-700' : t.to === 'published' || t.to === 'approved' ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
            onClick={() => (t.needsNote ? setNote(t) : go(t.to))}>{t.label}</button>
        ))}
        {r.status === 'approved' && !r.published_file_id && can('watermark.manage') && (
          <Link to={`/admin/watermark?resource=${r.id}`} className="btn-secondary btn-sm"><Stamp className="h-3.5 w-3.5" aria-hidden /> Prepare published file</Link>
        )}
      </div>
      <Modal open={Boolean(note)} onClose={() => setNote(null)} title={note?.label ?? ''}>
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void go(note!.to, text.trim()); }} className="space-y-3">
          <label className="label" htmlFor="tn">{note?.to === 'rejected' ? 'Rejection reason (shown to the uploader)' : 'What needs to change?'}</label>
          <textarea id="tn" className="input" rows={4} required value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setNote(null)}>Cancel</button><button className="btn-primary">Confirm</button></div>
        </form>
      </Modal>
    </>
  );
}

export default function LibraryAdmin() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const [page, setPage] = useState(1);
  const [text, setText] = useState('');
  const q = useDebounce(pgSafe(text), 300);
  const qc = useQueryClient();
  const { data, isLoading, error } = useAdminResources(status, q, page);
  const [editing, setEditing] = useState<string | null>(params.get('resource'));
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-resources'] });

  return (
    <RequirePermission perm="resources.view_all">
      <PageHeader title="Digital Library" description="Every resource in every state. Students only see published resources." actions={<Link to="/admin/upload" className="btn-primary">Upload resource</Link>} />
      <div className="card mb-4 flex flex-col gap-3 p-4 sm:flex-row">
        <label className="relative flex-1"><span className="sr-only">Search titles</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className="input pl-8" type="search" placeholder="Search titles" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} /></label>
        <select className="input sm:w-56" aria-label="Status" value={status} onChange={(e) => { setParams(e.target.value ? { status: e.target.value } : {}); setPage(1); }}>
          <option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : !data?.rows.length ? <EmptyState title="No resources" /> : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>Title</th><th>Type</th><th>Classification</th><th>Status</th><th>File</th><th>Created</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="max-w-xs"><button className="text-left font-medium hover:underline" onClick={() => setEditing(r.id)}>{r.title}</button>
                    {r.rejection_reason && r.status === 'rejected' && <p className="mt-1 text-xs text-red-700">Rejected: {r.rejection_reason}</p>}
                    {r.revision_notes && r.status === 'draft' && <p className="mt-1 text-xs text-amber-800">Revision: {r.revision_notes}</p>}</td>
                  <td>{r.category?.name}</td>
                  <td className="text-xs">{[r.education_level?.name, r.department?.name, r.semester?.name, r.subject?.name].filter(Boolean).join(' · ') || '—'}</td>
                  <td><StatusBadge status={r.status} />{r.status === 'approved' && !r.published_file_id && <p className="mt-1 text-xs">needs published file</p>}</td>
                  <td className="whitespace-nowrap text-xs">{r.file_format ?? 'no file'} {formatBytes(r.file_size_bytes)}</td>
                  <td className="whitespace-nowrap text-xs">{formatDate(r.created_at)}</td>
                  <td><TransitionButtons r={r} onDone={refresh} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pageSize={20} total={data?.total ?? 0} onChange={setPage} />
      {editing && <EditResource id={editing} onClose={() => { setEditing(null); setParams(status ? { status } : {}); }} onSaved={refresh} />}
    </RequirePermission>
  );
}

function EditResource({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const { can, user } = useAuth();
  const toast = useToast();
  const [draft, setDraft] = useState<ResourceDraft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const { data: r, refetch } = useQuery({
    queryKey: ['admin-resource', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('resources').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      return data as Resource | null;
    },
  });
  const history = useQuery({
    queryKey: ['resource-history', id],
    queryFn: async () => (await supabase.from('resource_approvals').select('*').eq('resource_id', id).order('created_at', { ascending: false }).limit(30)).data ?? [],
  });
  useEffect(() => { if (r) setDraft(r); }, [r]);
  if (!r || !draft) return <Modal open onClose={onClose} title="Resource"><Spinner /></Modal>;
  const editable = can('resources.manage') || (r.uploaded_by === user?.id && ['draft', 'rejected'].includes(r.status));

  const save = async () => {
    const p = resourceSchema.safeParse({ ...draft, category_id: draft.category_id || '' });
    if (!p.success) return setErrors(Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({});
    const { error } = await supabase.from('resources').update(cleanDraft(draft)).eq('id', id);
    if (error) return setErr(friendlyError(error));
    toast('success', 'Saved'); onSaved(); void refetch();
  };
  const replaceFile = async (file: File) => {
    setErr(null); setProgress(0);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const path = `${id}/${crypto.randomUUID()}.${ext}`;
      await uploadWithProgress('resource-originals', path, file, setProgress);
      await callFunction('documents', { action: 'finalize', resource_id: id, path });
      toast('success', 'File uploaded and verified'); void refetch(); onSaved();
    } catch (e) { setErr(friendlyError(e)); }
    setProgress(null);
  };
  const softDelete = async () => {
    if (!confirm('Move this resource to trash? It will disappear from the library. Files are kept.')) return;
    const { error } = await supabase.from('resources').update({ deleted_at: new Date().toISOString() }).eq('id', id);
    if (error) return toast('error', friendlyError(error));
    onSaved(); onClose();
  };

  return (
    <Modal open onClose={onClose} title={r.title} wide>
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge status={r.status} /> <span>{r.file_format ?? 'No file yet'} {formatBytes(r.file_size_bytes)}</span>
        {r.status === 'published' && <Link className="underline" to={`/resources/${r.slug}`} target="_blank">View public page</Link>}
        {can('watermark.manage') && <Link className="underline" to={`/admin/watermark?resource=${r.id}`}>Watermark &amp; versions</Link>}
      </div>
      <fieldset disabled={!editable}><ResourceForm value={draft} onChange={setDraft} errors={errors} error={err} /></fieldset>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="flex flex-wrap gap-2">
          {editable && <button className="btn-primary" onClick={save}>Save changes</button>}
          {editable && (
            <label className="btn-secondary cursor-pointer">{r.original_file_id ? 'Replace original file' : 'Upload file'}
              <input type="file" className="sr-only" accept={ACCEPTED_RESOURCE_TYPES} onChange={(e) => e.target.files?.[0] && replaceFile(e.target.files[0])} /></label>
          )}
          {can('resources.manage') && <button className="btn-ghost text-red-700" onClick={softDelete}>Move to trash</button>}
        </div>
        <TransitionButtons r={r} onDone={() => { void refetch(); void history.refetch(); onSaved(); }} />
      </div>
      {progress !== null && <p className="mt-2 text-xs" role="status">Uploading… {progress}%</p>}
      <h3 className="mt-6 text-base">Review history</h3>
      <ul className="mt-2 space-y-1 text-xs">
        {(history.data ?? []).map((h) => <li key={h.id}>{formatDateTime(h.created_at)} · {h.from_status} → <strong>{h.to_status}</strong>{h.note && ` — ${h.note}`}</li>)}
        {!history.data?.length && <li>No status changes yet.</li>}
      </ul>
    </Modal>
  );
}
