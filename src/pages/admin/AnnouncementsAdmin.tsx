import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Paperclip, Pin } from 'lucide-react';
import { z } from 'zod';
import { supabase, friendlyError } from '@/lib/supabase';
import { useTaxonomy } from '@/hooks/data';
import { ANNOUNCEMENT_CATEGORIES, type Announcement } from '@/lib/types';
import { formatDateTime } from '@/lib/format';
import { EmptyState, ErrorBox, Field, Modal, PageHeader, Pagination, Spinner, StatusBadge, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';

const OPPORTUNITY = ['scholarships', 'admissions', 'educational_opportunities', 'merit_lists'];

const schema = z.object({
  title: z.string().trim().min(3, 'Title is required').max(200),
  summary: z.string().trim().max(400).optional(),
  body: z.string().trim().min(1, 'Write the announcement text').max(20000),
  category: z.string().min(1),
  external_url: z.string().trim().refine((v) => !v || /^https:\/\//i.test(v), 'Official links must start with https://').optional(),
});

const toLocal = (s: string | null) => (s ? new Date(new Date(s).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

export default function AnnouncementsAdmin({ opportunities = false }: { opportunities?: boolean }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Partial<Announcement> | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const cats = opportunities ? OPPORTUNITY : Object.keys(ANNOUNCEMENT_CATEGORIES);
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-announcements', opportunities, status, page],
    placeholderData: (p) => p,
    queryFn: async () => {
      let q = supabase.from('announcements').select('*', { count: 'exact' }).in('category', cats);
      if (status) q = q.eq('status', status);
      const { data, error, count } = await q.order('created_at', { ascending: false }).range((page - 1) * 20, page * 20 - 1);
      if (error) throw error;
      return { rows: (data ?? []) as Announcement[], total: count ?? 0 };
    },
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['admin-announcements'] }); void qc.invalidateQueries({ queryKey: ['announcements'] }); };
  const quick = async (a: Announcement, patch: Partial<Announcement>) => {
    const { error } = await supabase.from('announcements').update(patch).eq('id', a.id);
    if (error) return toast('error', friendlyError(error));
    refresh();
  };

  return (
    <RequirePermission perm="announcements.manage">
      <PageHeader title={opportunities ? 'Scholarships & Admissions' : 'Announcements'}
        description={opportunities ? 'Scholarships, admissions, merit lists and opportunities with eligibility, deadlines and official links.' : 'Date sheets, results, notices and other updates. Scheduled items go live automatically at their publish time.'}
        actions={<button className="btn-primary" onClick={() => setEditing({ category: cats[0], status: 'draft' })}>New {opportunities ? 'opportunity' : 'announcement'}</button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        {['', 'draft', 'scheduled', 'published', 'unpublished', 'archived'].map((s) => (
          <button key={s} className={status === s ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => { setStatus(s); setPage(1); }}>{s || 'All'}</button>
        ))}
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : !data?.rows.length ? <EmptyState title="Nothing yet" /> : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>Title</th><th>Category</th><th>Status</th><th>Publish</th><th>Expires</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((a) => (
                <tr key={a.id}>
                  <td><button className="text-left font-medium hover:underline" onClick={() => setEditing(a)}>{a.is_pinned && <Pin className="mr-1 inline h-3 w-3" aria-label="Pinned" />}{a.title}</button></td>
                  <td className="text-xs">{ANNOUNCEMENT_CATEGORIES[a.category]}</td>
                  <td><StatusBadge status={a.status} /></td>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(a.publish_at)}</td>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(a.expires_at)}</td>
                  <td className="whitespace-nowrap">
                    {a.status !== 'published' && <button className="btn-ghost btn-sm" onClick={() => quick(a, { status: 'published', publish_at: a.publish_at && new Date(a.publish_at) > new Date() ? null : a.publish_at })}>Publish now</button>}
                    {a.status === 'published' && <button className="btn-ghost btn-sm" onClick={() => quick(a, { status: 'unpublished' })}>Unpublish</button>}
                    <button className="btn-ghost btn-sm" onClick={() => quick(a, { is_pinned: !a.is_pinned })}>{a.is_pinned ? 'Unpin' : 'Pin'}</button>
                    {a.status !== 'archived' && <button className="btn-ghost btn-sm" onClick={() => quick(a, { status: 'archived' })}>Archive</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pageSize={20} total={data?.total ?? 0} onChange={setPage} />
      {editing && <Editor initial={editing} categories={cats} opportunities={opportunities} onClose={() => setEditing(null)} onSaved={refresh} />}
    </RequirePermission>
  );
}

function Editor({ initial, categories, opportunities, onClose, onSaved }: {
  initial: Partial<Announcement>; categories: string[]; opportunities: boolean; onClose: () => void; onSaved: () => void;
}) {
  const tax = useTaxonomy();
  const toast = useToast();
  const [a, setA] = useState<Partial<Announcement>>(initial);
  const [publishAt, setPublishAt] = useState(toLocal(initial.publish_at ?? null));
  const [expiresAt, setExpiresAt] = useState(toLocal(initial.expires_at ?? null));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const attachments = useQuery({
    queryKey: ['ann-attachments', a.id],
    enabled: Boolean(a.id),
    queryFn: async () => (await supabase.from('announcement_attachments').select('*').eq('announcement_id', a.id!).order('created_at')).data ?? [],
  });

  const save = async (status: string) => {
    const p = schema.safeParse({ ...a, summary: a.summary ?? '', external_url: a.external_url ?? '' });
    if (!p.success) return setErrors(Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])));
    const pub = publishAt ? new Date(publishAt).toISOString() : null;
    const exp = expiresAt ? new Date(expiresAt).toISOString() : null;
    if (status === 'scheduled' && (!pub || new Date(pub) <= new Date())) return setErrors({ publish_at: 'Choose a future publish time to schedule' });
    if (pub && exp && new Date(exp) <= new Date(pub)) return setErrors({ expires_at: 'Expiry must be after the publish time' });
    setErrors({}); setBusy(true); setErr(null);
    const payload = {
      title: p.data.title, summary: p.data.summary || null, body: p.data.body, category: p.data.category,
      external_url: p.data.external_url || null, status, publish_at: status === 'published' && !pub ? null : pub, expires_at: exp,
      target_education_level_id: a.target_education_level_id || null, target_department_id: a.target_department_id || null,
      eligibility: a.eligibility?.trim() || null, deadline: a.deadline || null, institution: a.institution?.trim() || null, is_pinned: Boolean(a.is_pinned),
    };
    const res = a.id ? await supabase.from('announcements').update(payload).eq('id', a.id).select('*').single()
      : await supabase.from('announcements').insert(payload).select('*').single();
    setBusy(false);
    if (res.error) return setErr(friendlyError(res.error));
    setA(res.data as Announcement); toast('success', 'Saved'); onSaved();
  };
  const upload = async (file: File) => {
    if (!a.id) return toast('error', 'Save the announcement before adding attachments');
    if (file.size > 25 * 1048576 || !['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return toast('error', 'PDF or image up to 25 MB');
    const path = `${a.id}/${crypto.randomUUID()}.${file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1]}`;
    const up = await supabase.storage.from('announcements').upload(path, file, { contentType: file.type });
    if (up.error) return toast('error', friendlyError(up.error));
    const { error } = await supabase.from('announcement_attachments').insert({ announcement_id: a.id, file_name: file.name.slice(0, 200), path, mime_type: file.type, size_bytes: file.size });
    if (error) return toast('error', friendlyError(error));
    void attachments.refetch();
  };
  const removeAttachment = async (id: string, path: string) => {
    await supabase.storage.from('announcements').remove([path]);
    await supabase.from('announcement_attachments').delete().eq('id', id);
    void attachments.refetch();
  };

  const t = tax.data;
  const set = (k: keyof Announcement, v: unknown) => setA({ ...a, [k]: v });
  return (
    <Modal open onClose={onClose} title={a.id ? 'Edit announcement' : 'New announcement'} wide>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2"><Field label="Title" required error={errors.title}>{(id, d) => <input id={id} aria-describedby={d} className="input" value={a.title ?? ''} onChange={(e) => set('title', e.target.value)} />}</Field></div>
          <Field label="Category">{(id) => <select id={id} className="input" value={a.category} onChange={(e) => set('category', e.target.value)}>{categories.map((c) => <option key={c} value={c}>{ANNOUNCEMENT_CATEGORIES[c]}</option>)}</select>}</Field>
        </div>
        <Field label="Summary" hint="Shown on cards and in notifications">{(id, d) => <input id={id} aria-describedby={d} className="input" maxLength={400} value={a.summary ?? ''} onChange={(e) => set('summary', e.target.value)} />}</Field>
        <Field label="Description" required error={errors.body}>{(id, d) => <textarea id={id} aria-describedby={d} className="input" rows={6} value={a.body ?? ''} onChange={(e) => set('body', e.target.value)} />}</Field>
        {(opportunities || ['scholarships', 'admissions', 'educational_opportunities'].includes(a.category ?? '')) && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Institution / provider">{(id) => <input id={id} className="input" value={a.institution ?? ''} onChange={(e) => set('institution', e.target.value)} />}</Field>
            <Field label="Deadline">{(id) => <input id={id} className="input" type="date" value={a.deadline ?? ''} onChange={(e) => set('deadline', e.target.value)} />}</Field>
            <div className="sm:col-span-3"><Field label="Eligibility">{(id) => <textarea id={id} className="input" rows={3} value={a.eligibility ?? ''} onChange={(e) => set('eligibility', e.target.value)} />}</Field></div>
          </div>
        )}
        <Field label="Official external link" error={errors.external_url} hint="https:// only">{(id, d) => <input id={id} aria-describedby={d} className="input" type="url" value={a.external_url ?? ''} onChange={(e) => set('external_url', e.target.value)} />}</Field>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Publish at" error={errors.publish_at} hint="Leave empty to publish immediately">{(id, d) => <input id={id} aria-describedby={d} className="input" type="datetime-local" value={publishAt} onChange={(e) => setPublishAt(e.target.value)} />}</Field>
          <Field label="Expires at" error={errors.expires_at}>{(id, d) => <input id={id} aria-describedby={d} className="input" type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />}</Field>
          <Field label="Target level">{(id) => <select id={id} className="input" value={a.target_education_level_id ?? ''} onChange={(e) => set('target_education_level_id', e.target.value)}><option value="">Everyone</option>{t?.levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</Field>
          <Field label="Target department">{(id) => <select id={id} className="input" value={a.target_department_id ?? ''} onChange={(e) => set('target_department_id', e.target.value)}><option value="">All departments</option>{t?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(a.is_pinned)} onChange={(e) => set('is_pinned', e.target.checked)} /> Pin to the top</label>
        <div>
          <p className="label">Attachments</p>
          <ul className="space-y-1 text-sm">{attachments.data?.map((f) => <li key={f.id} className="flex items-center gap-2"><Paperclip className="h-4 w-4" aria-hidden />{f.file_name}<button className="text-xs text-red-700 underline" onClick={() => removeAttachment(f.id, f.path)}>Remove</button></li>)}</ul>
          <label className={`btn-secondary btn-sm mt-2 cursor-pointer ${a.id ? '' : 'opacity-60'}`}>Add attachment<input type="file" className="sr-only" accept="application/pdf,image/png,image/jpeg,image/webp" disabled={!a.id} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>
          {!a.id && <p className="mt-1 text-xs">Save as draft first to add attachments.</p>}
        </div>
        <ErrorBox error={err} />
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          {a.status && <span className="mr-auto self-center"><StatusBadge status={a.status} /></span>}
          <button className="btn-secondary" disabled={busy} onClick={() => save('draft')}>Save draft</button>
          <button className="btn-secondary" disabled={busy} onClick={() => save('scheduled')}>Schedule</button>
          <button className="btn-primary" disabled={busy} onClick={() => save('published')}>Publish</button>
        </div>
      </div>
    </Modal>
  );
}
