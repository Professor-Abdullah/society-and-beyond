import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { formatDateTime } from '@/lib/format';
import { ModerateModal, useAuthors, type ModAction } from '@/components/moderation';
import { EmptyState, ErrorBox, PageHeader, Pagination, Spinner, StatusBadge, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';

const TABS = ['Message reports', 'Resource reports', 'Active mutes', 'Moderation log', 'Contact & feedback'] as const;

export default function ModerationAdmin() {
  const { can } = useAuth();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Message reports');
  const visible = TABS.filter((t) => t !== 'Contact & feedback' || can('feedback.manage'));
  return (
    <RequirePermission perm={['reports.manage', 'discussion.moderate']}>
      <PageHeader title="Reports & Moderation" description="Every action requires a reason and is recorded with the moderator, user, start and expiry." />
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-line" role="tablist">
        {visible.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === t ? 'border-navy text-navy' : 'border-transparent'}`}>{t}</button>)}
      </div>
      {tab === 'Message reports' && <MessageReports />}
      {tab === 'Resource reports' && <ResourceReports />}
      {tab === 'Active mutes' && <ActiveMutes />}
      {tab === 'Moderation log' && <ModLog />}
      {tab === 'Contact & feedback' && <Feedback />}
    </RequirePermission>
  );
}

interface MsgReport {
  id: string; reason: string; details: string | null; status: string; created_at: string; reporter_id: string | null; message_id: string | null; reply_id: string | null;
  message: { id: string; body: string; author_id: string | null; deleted_at: string | null } | null;
  reply: { id: string; body: string; author_id: string | null; deleted_at: string | null } | null;
}

function MessageReports() {
  const [status, setStatus] = useState('open');
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['msg-reports', status],
    queryFn: async () => {
      const { data, error } = await supabase.from('message_reports')
        .select('*, message:discussion_messages(id, body, author_id, deleted_at), reply:discussion_replies(id, body, author_id, deleted_at)')
        .eq('status', status).order('created_at', { ascending: status === 'open' }).limit(50);
      if (error) throw error;
      return (data ?? []) as unknown as MsgReport[];
    },
  });
  const authors = useAuthors((data ?? []).flatMap((r) => [r.reporter_id, r.message?.author_id, r.reply?.author_id]));
  const [act, setAct] = useState<{ action: ModAction; r: MsgReport } | null>(null);
  return (
    <>
      <div className="mb-3 flex gap-2">{['open', 'actioned', 'dismissed'].map((s) => <button key={s} className={status === s ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setStatus(s)}>{s}</button>)}</div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : !data?.length ? <EmptyState title="No reports" /> : (
        <ul className="space-y-3">
          {data.map((r) => {
            const target = r.message ?? r.reply;
            const author = target?.author_id;
            return (
              <li key={r.id} className="card p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs"><StatusBadge status={r.status} /><span className="badge bg-surface text-navy">{r.reason.replace('_', ' ')}</span>
                  <span>reported by {authors.data?.get(r.reporter_id ?? '')?.full_name ?? '—'} · {formatDateTime(r.created_at)}</span></div>
                <blockquote className="mt-2 border-l-4 border-line pl-3 text-navy">{target?.body ?? '(removed)'}{target?.deleted_at && <span className="ml-2 text-xs text-red-700">deleted</span>}</blockquote>
                <p className="mt-1 text-xs">Author: {authors.data?.get(author ?? '')?.full_name ?? '—'}</p>
                {r.details && <p className="mt-1 text-xs">Details: {r.details}</p>}
                {r.status === 'open' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {!target?.deleted_at && <button className="btn-danger btn-sm" onClick={() => setAct({ action: r.message ? 'delete_message' : 'delete_reply', r })}>Delete</button>}
                    <button className="btn-secondary btn-sm" onClick={() => setAct({ action: 'warn', r })}>Warn author</button>
                    <button className="btn-secondary btn-sm" onClick={() => setAct({ action: 'mute', r })}>Mute author</button>
                    <button className="btn-secondary btn-sm" onClick={() => setAct({ action: 'restrict', r })}>Restrict posting</button>
                    <button className="btn-ghost btn-sm" onClick={() => setAct({ action: 'dismiss_report', r })}>Dismiss</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {act && <ModerateModal open onClose={() => setAct(null)} action={act.action}
        userId={(act.r.message ?? act.r.reply)?.author_id} messageId={act.action === 'delete_message' ? act.r.message_id : null}
        replyId={act.action === 'delete_reply' ? act.r.reply_id : null} reportId={act.r.id}
        onDone={() => void qc.invalidateQueries({ queryKey: ['msg-reports'] })} />}
    </>
  );
}

function ResourceReports() {
  const toast = useToast();
  const [status, setStatus] = useState('open');
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['res-reports', status],
    queryFn: async () => (await supabase.from('resource_reports').select('*, resource:resources(title, slug, id)').eq('status', status).order('created_at').limit(50)).data ?? [],
  });
  const update = async (id: string, next: string) => {
    const note = next === 'resolved' || next === 'dismissed' ? prompt('Resolution note (optional)') : null;
    const { error } = await supabase.from('resource_reports').update({ status: next, handled_at: new Date().toISOString(), resolution_note: note }).eq('id', id);
    if (error) return toast('error', friendlyError(error));
    void refetch();
  };
  return (
    <>
      <div className="mb-3 flex gap-2">{['open', 'reviewing', 'resolved', 'dismissed'].map((s) => <button key={s} className={status === s ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setStatus(s)}>{s}</button>)}</div>
      {isLoading ? <Spinner /> : !data?.length ? <EmptyState title="No reports" /> : (
        <ul className="space-y-3">{data.map((r) => {
          const res = (r as unknown as { resource: { title: string; slug: string; id: string } | null }).resource;
          return (
            <li key={r.id} className="card p-4 text-sm">
              <p className="font-medium text-navy">{res?.title} <Link className="text-xs underline" to={`/admin/library?resource=${res?.id}`}>Edit</Link></p>
              <p className="text-xs">{r.reason.replace('_', ' ')} · {formatDateTime(r.created_at)}</p>
              {r.details && <p className="mt-1">{r.details}</p>}
              {r.resolution_note && <p className="mt-1 text-xs">Resolution: {r.resolution_note}</p>}
              <div className="mt-2 flex gap-2">
                {r.status === 'open' && <button className="btn-secondary btn-sm" onClick={() => update(r.id, 'reviewing')}>Start review</button>}
                {['open', 'reviewing'].includes(r.status) && <><button className="btn-primary btn-sm" onClick={() => update(r.id, 'resolved')}>Resolved</button><button className="btn-ghost btn-sm" onClick={() => update(r.id, 'dismissed')}>Dismiss</button></>}
              </div>
            </li>
          );
        })}</ul>
      )}
    </>
  );
}

function ActiveMutes() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['active-mutes'],
    queryFn: async () => {
      const now = new Date().toISOString();
      return (await supabase.from('user_mutes').select('*').is('lifted_at', null).or(`expires_at.is.null,expires_at.gt.${now}`).order('created_at', { ascending: false }).limit(100)).data ?? [];
    },
  });
  const authors = useAuthors((data ?? []).flatMap((m) => [m.user_id, m.muted_by]));
  const [unmute, setUnmute] = useState<string | null>(null);
  if (isLoading) return <Spinner />;
  if (!data?.length) return <EmptyState title="No active mutes" />;
  return (
    <div className="card overflow-x-auto">
      <table className="table-base">
        <thead><tr><th>User</th><th>Reason</th><th>Muted by</th><th>Started</th><th>Expires</th><th /></tr></thead>
        <tbody className="divide-y divide-line">{data.map((m) => (
          <tr key={m.id}><td>{authors.data?.get(m.user_id)?.full_name ?? '—'}</td><td className="text-xs">{m.reason}</td><td className="text-xs">{authors.data?.get(m.muted_by ?? '')?.full_name ?? '—'}</td>
            <td className="text-xs">{formatDateTime(m.starts_at)}</td><td className="text-xs">{m.expires_at ? formatDateTime(m.expires_at) : 'Until lifted'}</td>
            <td><button className="btn-secondary btn-sm" onClick={() => setUnmute(m.user_id)}>Lift mute</button></td></tr>
        ))}</tbody>
      </table>
      {unmute && <ModerateModal open onClose={() => setUnmute(null)} action="unmute" userId={unmute} onDone={() => void qc.invalidateQueries({ queryKey: ['active-mutes'] })} />}
    </div>
  );
}

function ModLog() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({
    queryKey: ['mod-log', page],
    placeholderData: (p) => p,
    queryFn: async () => {
      const { data, count } = await supabase.from('moderation_actions').select('*', { count: 'exact' }).order('created_at', { ascending: false }).range((page - 1) * 25, page * 25 - 1);
      return { rows: data ?? [], total: count ?? 0 };
    },
  });
  const authors = useAuthors((data?.rows ?? []).flatMap((a) => [a.user_id, a.moderator_id]));
  if (isLoading) return <Spinner />;
  return (
    <div className="card overflow-x-auto">
      <table className="table-base">
        <thead><tr><th>When</th><th>Moderator</th><th>User</th><th>Action</th><th>Reason</th><th>Expires</th><th>Status</th></tr></thead>
        <tbody className="divide-y divide-line">{data?.rows.map((a) => (
          <tr key={a.id}><td className="whitespace-nowrap text-xs">{formatDateTime(a.created_at)}</td><td className="text-xs">{authors.data?.get(a.moderator_id ?? '')?.full_name ?? '—'}</td>
            <td className="text-xs">{authors.data?.get(a.user_id ?? '')?.full_name ?? '—'}</td><td className="text-xs">{a.action.replace('_', ' ')}</td>
            <td className="text-xs">{a.reason}</td><td className="text-xs">{a.expires_at ? formatDateTime(a.expires_at) : '—'}</td><td><StatusBadge status={a.status} /></td></tr>
        ))}</tbody>
      </table>
      <div className="p-3"><Pagination page={page} pageSize={25} total={data?.total ?? 0} onChange={setPage} /></div>
    </div>
  );
}

function Feedback() {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['feedback'],
    queryFn: async () => (await supabase.from('feedback_messages').select('*').order('created_at', { ascending: false }).limit(50)).data ?? [],
  });
  const mark = async (id: string, status: string) => { await supabase.from('feedback_messages').update({ status }).eq('id', id); void refetch(); };
  if (isLoading) return <Spinner />;
  if (!data?.length) return <EmptyState title="No messages" />;
  return (
    <ul className="space-y-3">{data.map((m) => (
      <li key={m.id} className="card p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs"><StatusBadge status={m.status === 'new' ? 'open' : m.status} /><span className="capitalize">{m.kind}</span><span>{formatDateTime(m.created_at)}</span></div>
        <p className="mt-1 font-medium text-navy">{m.subject}</p>
        <p className="text-xs">{m.name} · <a className="underline" href={`mailto:${m.email}`}>{m.email}</a></p>
        <p className="mt-2 whitespace-pre-line">{m.message}</p>
        <div className="mt-2 flex gap-2">{m.status !== 'resolved' && <button className="btn-secondary btn-sm" onClick={() => mark(m.id, 'resolved')}>Mark resolved</button>}{m.status === 'new' && <button className="btn-ghost btn-sm" onClick={() => mark(m.id, 'read')}>Mark read</button>}</div>
      </li>
    ))}</ul>
  );
}
