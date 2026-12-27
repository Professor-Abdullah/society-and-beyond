import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { supabase, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { departmentsFor, useTaxonomy } from '@/hooks/data';
import { REQUEST_TYPES } from '@/lib/types';
import { formatDate, formatDateTime } from '@/lib/format';
import { EmptyState, ErrorBox, Field, PageHeader, Spinner, StatusBadge, useToast } from '@/components/ui';

const schema = z.object({
  title: z.string().trim().min(5, 'Title must be at least 5 characters').max(200),
  description: z.string().trim().min(10, 'Describe what you need (at least 10 characters)').max(3000),
  request_type: z.string(),
});

interface Req {
  id: string; title: string; description: string; request_type: string; status: string; created_at: string; attachment_path: string | null;
  subject: { name: string } | null; department: { name: string } | null; semester: { name: string } | null; education_level: { name: string } | null;
  fulfilled: { slug: string; title: string } | null;
  resource_request_responses: { id: string; body: string; status_change: string | null; created_at: string; author_id: string }[];
}

export default function RequestsPage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [open, setOpen] = useState<string | null>(params.get('id'));
  const { data, isLoading, error } = useQuery({
    queryKey: ['my-requests', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('resource_requests')
        .select('*, subject:subjects(name), department:departments(name), semester:semesters(name), education_level:education_levels(name), fulfilled:resources(slug, title), resource_request_responses(id, body, status_change, created_at, author_id)')
        .eq('requester_id', user!.id).order('created_at', { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []) as unknown as Req[];
    },
  });

  return (
    <div className="container-page grid gap-8 py-10 lg:grid-cols-5">
      <div className="lg:col-span-2">
        <PageHeader title="Request a resource" description="Ask for notes, books, past papers, assignments, slides or other academic material that is missing from the library." />
        <RequestForm />
      </div>
      <div className="lg:col-span-3">
        <h2 className="mb-4 text-xl">My requests</h2>
        <ErrorBox error={error} />
        {isLoading ? <Spinner /> : !data?.length ? <EmptyState title="You have not made any requests yet" /> : (
          <ul className="space-y-3">
            {data.map((r) => (
              <li key={r.id} className="card p-4">
                <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <span>
                    <span className="font-medium text-navy">{r.title}</span>
                    <span className="mt-0.5 block text-xs">{REQUEST_TYPES[r.request_type]} · {[r.education_level?.name, r.department?.name, r.semester?.name, r.subject?.name].filter(Boolean).join(' · ')} · {formatDate(r.created_at)}</span>
                  </span>
                  <StatusBadge status={r.status} />
                </button>
                {open === r.id && (
                  <div className="mt-3 border-t border-line pt-3 text-sm">
                    <p className="whitespace-pre-line">{r.description}</p>
                    {r.fulfilled && <p className="mt-2">Fulfilled with: <Link className="font-medium text-navy underline" to={`/resources/${r.fulfilled.slug}`}>{r.fulfilled.title}</Link></p>}
                    <ul className="mt-3 space-y-2">
                      {[...r.resource_request_responses].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((x) => (
                        <li key={x.id} className={`rounded-lg p-3 ${x.author_id === user!.id ? 'bg-surface' : 'border border-line'}`}>
                          <p className="text-xs">{x.author_id === user!.id ? 'You' : 'S&B team'} · {formatDateTime(x.created_at)}{x.status_change && <> · status → <StatusBadge status={x.status_change} /></>}</p>
                          <p className="mt-1 whitespace-pre-line">{x.body}</p>
                        </li>
                      ))}
                    </ul>
                    {['pending', 'in_progress'].includes(r.status) && <FollowUp requestId={r.id} />}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function RequestForm() {
  const { user } = useAuth();
  const tax = useTaxonomy();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', description: '', request_type: 'notes', education_level_id: '', department_id: '', semester_id: '', subject_id: '' });
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = tax.data;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = schema.safeParse(f);
    if (!p.success) return setErrors(Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])));
    if (file && (file.size > 10 * 1048576 || !['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
      return setErrors({ file: 'Attachment must be a PDF or image under 10 MB' });
    }
    setErrors({}); setBusy(true); setErr(null);
    let attachment_path: string | null = null;
    if (file) {
      attachment_path = `${user!.id}/${crypto.randomUUID()}.${file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'}`;
      const up = await supabase.storage.from('request-attachments').upload(attachment_path, file, { contentType: file.type });
      if (up.error) { setBusy(false); return setErr(friendlyError(up.error)); }
    }
    const { error } = await supabase.from('resource_requests').insert({
      ...p.data, attachment_path,
      education_level_id: f.education_level_id || null, department_id: f.department_id || null,
      semester_id: f.semester_id || null, subject_id: f.subject_id || null,
    });
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    toast('success', 'Request submitted. You will be notified about updates.');
    setF({ ...f, title: '', description: '' }); setFile(null);
    void qc.invalidateQueries({ queryKey: ['my-requests'] });
  };
  if (!t) return <Spinner />;
  const sel = (k: keyof typeof f, label: string, opts: { id: string; name: string }[]) => (
    <Field label={label}>{(id) => (
      <select id={id} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
        <option value="">Any / not sure</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>)}</Field>
  );
  return (
    <form onSubmit={submit} className="card space-y-4 p-5" noValidate>
      <Field label="What do you need?" required error={errors.title}>{(id, d) => <input id={id} aria-describedby={d} className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. OOP past papers 2023" />}</Field>
      <Field label="Type">{(id) => (
        <select id={id} className="input" value={f.request_type} onChange={(e) => setF({ ...f, request_type: e.target.value })}>
          {Object.entries(REQUEST_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>)}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {sel('education_level_id', 'Education level', t.levels)}
        {sel('department_id', 'Department', departmentsFor(t.departments))}
        {sel('semester_id', 'Semester / Class', t.semesters.filter((s) => !f.education_level_id || s.education_level_id === f.education_level_id))}
        {sel('subject_id', 'Subject', t.subjects.filter((s) => (!f.department_id || s.department_id === f.department_id) && (!f.education_level_id || !s.education_level_id || s.education_level_id === f.education_level_id)))}
      </div>
      <Field label="Details" required error={errors.description}>{(id, d) => <textarea id={id} aria-describedby={d} className="input" rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
      <Field label="Attachment (optional)" error={errors.file} hint="PDF or image, up to 10 MB">{(id, d) => <input id={id} aria-describedby={d} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
      <ErrorBox error={err} />
      <button className="btn-primary w-full" disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</button>
    </form>
  );
}

function FollowUp({ requestId }: { requestId: string }) {
  const [body, setBody] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    const { error } = await supabase.from('resource_request_responses').insert({ request_id: requestId, body: body.trim() });
    if (error) return toast('error', friendlyError(error));
    setBody(''); void qc.invalidateQueries({ queryKey: ['my-requests'] });
  };
  return (
    <form onSubmit={send} className="mt-3 flex gap-2">
      <label className="sr-only" htmlFor={`fu-${requestId}`}>Add a comment</label>
      <input id={`fu-${requestId}`} className="input" maxLength={3000} placeholder="Add more details…" value={body} onChange={(e) => setBody(e.target.value)} />
      <button className="btn-secondary">Send</button>
    </form>
  );
}
