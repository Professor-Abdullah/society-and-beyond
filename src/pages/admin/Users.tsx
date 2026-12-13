import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { supabase, callFunction, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useDebounce } from '@/hooks/data';
import { formatDate, formatDateTime, pgSafe } from '@/lib/format';
import { EmptyState, ErrorBox, Modal, PageHeader, Pagination, Spinner, StatusBadge, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';
import { ModerateModal, type ModAction } from '@/components/moderation';

export interface AdminUser {
  id: string; email: string; full_name: string | null; status: string; discussion_restricted: boolean;
  created_at: string; last_seen_at: string | null; roles: string[]; muted: boolean; total: number;
}

export function useUserList(search: string, role: string, page: number, size = 25) {
  return useQuery({
    queryKey: ['admin-users', search, role, page],
    placeholderData: (p) => p,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_users', { p_search: search || null, p_role: role || null, p_limit: size, p_offset: (page - 1) * size });
      if (error) throw error;
      const rows = (data ?? []) as AdminUser[];
      return { rows, total: rows[0]?.total ?? 0 };
    },
  });
}

export default function UsersAdmin() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const search = useDebounce(pgSafe(text), 300);
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useUserList(search, role, page);
  const [mod, setMod] = useState<{ action: ModAction; user: AdminUser } | null>(null);
  const [detail, setDetail] = useState<AdminUser | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-users'] });

  const deletions = useQuery({
    queryKey: ['deletion-requests'],
    enabled: can('users.manage'),
    queryFn: async () => (await supabase.from('account_deletion_requests').select('id, user_id, reason, created_at, profiles!account_deletion_requests_user_id_fkey(email, full_name)').eq('status', 'pending').order('created_at')).data ?? [],
  });
  const processDeletion = async (userId: string, requestId: string) => {
    if (!confirm('Permanently delete this account? This cannot be undone.')) return;
    try { await callFunction('admin-users', { action: 'delete_user', user_id: userId, request_id: requestId }); toast('success', 'Account deleted'); void deletions.refetch(); refresh(); }
    catch (e) { toast('error', friendlyError(e)); }
  };
  const rejectDeletion = async (id: string) => {
    const { error } = await supabase.from('account_deletion_requests').update({ status: 'rejected', handled_at: new Date().toISOString() }).eq('id', id);
    if (error) return toast('error', friendlyError(error));
    void deletions.refetch();
  };

  return (
    <RequirePermission perm="users.view">
      <PageHeader title="Users" description="Registered accounts. Suspended users cannot sign in to post or download while signed in; muted users can read but not post." />
      {can('users.manage') && (deletions.data?.length ?? 0) > 0 && (
        <section className="card mb-6 p-4">
          <h2 className="text-lg">Account deletion requests</h2>
          <ul className="mt-2 divide-y divide-line text-sm">
            {deletions.data!.map((d) => {
              const p = (d as unknown as { profiles: { email: string; full_name: string } | null }).profiles;
              return (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{p?.full_name ?? '—'} ({p?.email}) · {formatDate(d.created_at)}{d.reason && ` — “${d.reason}”`}</span>
                  <span className="flex gap-2"><button className="btn-danger btn-sm" onClick={() => processDeletion(d.user_id, d.id)}>Delete account</button><button className="btn-secondary btn-sm" onClick={() => rejectDeletion(d.id)}>Reject</button></span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <div className="card mb-4 flex flex-col gap-3 p-4 sm:flex-row">
        <label className="relative flex-1"><span className="sr-only">Search users</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className="input pl-8" type="search" placeholder="Search by name or email" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} /></label>
        <select className="input sm:w-48" aria-label="Role" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}>
          <option value="">All roles</option>
          {['student', 'moderator', 'content_manager', 'administrator', 'super_admin'].map((r) => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
        </select>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : !data?.rows.length ? <EmptyState title="No users found" /> : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th>Registered</th><th>Last seen</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((u) => (
                <tr key={u.id}>
                  <td><button className="font-medium hover:underline" onClick={() => setDetail(u)}>{u.full_name || '—'}</button></td>
                  <td className="text-xs">{u.email}</td>
                  <td className="text-xs capitalize">{u.roles.map((r) => r.replace('_', ' ')).join(', ')}</td>
                  <td className="space-x-1"><StatusBadge status={u.status} />{u.muted && <span className="badge bg-amber-100 text-amber-800">muted</span>}{u.discussion_restricted && <span className="badge bg-amber-100 text-amber-800">restricted</span>}</td>
                  <td className="whitespace-nowrap text-xs">{formatDate(u.created_at)}</td>
                  <td className="whitespace-nowrap text-xs">{u.last_seen_at ? formatDateTime(u.last_seen_at) : '—'}</td>
                  <td className="whitespace-nowrap">
                    {!u.roles.includes('super_admin') && can('discussion.moderate') && (
                      <>
                        <button className="btn-ghost btn-sm" onClick={() => setMod({ action: 'warn', user: u })}>Warn</button>
                        <button className="btn-ghost btn-sm" onClick={() => setMod({ action: u.muted ? 'unmute' : 'mute', user: u })}>{u.muted ? 'Unmute' : 'Mute'}</button>
                        <button className="btn-ghost btn-sm" onClick={() => setMod({ action: u.discussion_restricted ? 'unrestrict' : 'restrict', user: u })}>{u.discussion_restricted ? 'Unrestrict' : 'Restrict'}</button>
                      </>
                    )}
                    {!u.roles.includes('super_admin') && can('users.manage') && (
                      <button className="btn-ghost btn-sm text-red-700" onClick={() => setMod({ action: u.status === 'suspended' ? 'unsuspend' : 'suspend', user: u })}>{u.status === 'suspended' ? 'Reactivate' : 'Suspend'}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pageSize={25} total={data?.total ?? 0} onChange={setPage} />
      {mod && <ModerateModal open onClose={() => setMod(null)} action={mod.action} userId={mod.user.id} label={`${mod.action.replace('_', ' ')} — ${mod.user.full_name || mod.user.email}`} onDone={() => { toast('success', 'Action recorded'); refresh(); }} />}
      {detail && <UserDetail u={detail} onClose={() => setDetail(null)} />}
    </RequirePermission>
  );
}

function UserDetail({ u, onClose }: { u: AdminUser; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['user-detail', u.id],
    queryFn: async () => {
      const [p, actions] = await Promise.all([
        supabase.from('profiles').select('*, education_levels(name), colleges(name), departments(name), semesters(name), degree_programs(name)').eq('id', u.id).maybeSingle(),
        supabase.from('moderation_actions').select('id, action, reason, created_at, expires_at, status').eq('user_id', u.id).order('created_at', { ascending: false }).limit(20),
      ]);
      return { profile: p.data as Record<string, unknown> & Record<string, { name: string } | null>, actions: actions.data ?? [] };
    },
  });
  return (
    <Modal open onClose={onClose} title={u.full_name || u.email}>
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-2">
            <dt>Email</dt><dd className="text-navy">{u.email}</dd>
            {(['education_levels', 'degree_programs', 'departments', 'semesters', 'colleges'] as const).map((k) => (
              <Fragment key={k}><dt className="capitalize">{k.replace('_', ' ').replace(/s$/, '')}</dt><dd className="text-navy">{data.profile?.[k]?.name ?? '—'}</dd></Fragment>
            ))}
          </dl>
          <div><h3 className="text-base">Moderation history</h3>
            <ul className="mt-1 space-y-1 text-xs">{data.actions.map((a) => <li key={a.id}>{formatDateTime(a.created_at)} · {a.action} · {a.status}{a.expires_at && ` · until ${formatDateTime(a.expires_at)}`} — {a.reason}</li>)}
              {!data.actions.length && <li>None</li>}</ul></div>
        </div>
      )}
    </Modal>
  );
}
