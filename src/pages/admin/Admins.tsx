import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { pgSafe } from '@/lib/format';
import { ErrorBox, PageHeader, Spinner, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';
import { useUserList } from './Users';

const STAFF_ROLES = ['super_admin', 'administrator', 'content_manager', 'moderator'];

export default function AdminsPage() {
  return (
    <RequirePermission perm="roles.manage">
      <PageHeader title="Admin Management" description="Grant or revoke staff roles for registered accounts and edit what each role can do. The database blocks self-promotion and only a Super Admin can grant Super Admin." />
      <div className="grid gap-6 xl:grid-cols-2">
        <StaffList />
        <GrantRole />
      </div>
      <RoleMatrix />
    </RequirePermission>
  );
}

function useRoles() {
  return useQuery({ queryKey: ['roles'], queryFn: async () => (await supabase.from('roles').select('id, code, name, rank').order('rank', { ascending: false })).data ?? [] });
}

function StaffList() {
  const { user } = useAuth();
  const roles = useRoles();
  const qc = useQueryClient();
  const toast = useToast();
  const staff = useQuery({
    queryKey: ['staff'],
    queryFn: async () => {
      const results = await Promise.all(STAFF_ROLES.map((r) => supabase.rpc('admin_list_users', { p_role: r, p_limit: 100 })));
      const map = new Map<string, { id: string; email: string; full_name: string | null; roles: string[] }>();
      for (const r of results) for (const u of (r.data ?? []) as { id: string; email: string; full_name: string | null; roles: string[] }[]) map.set(u.id, u);
      return [...map.values()];
    },
  });
  const revoke = async (userId: string, code: string) => {
    if (!confirm(`Revoke ${code.replace('_', ' ')}?`)) return;
    const roleId = roles.data?.find((r) => r.code === code)?.id;
    const { error } = await supabase.from('user_roles').delete().eq('user_id', userId).eq('role_id', roleId!);
    if (error) return toast('error', friendlyError(error));
    toast('success', 'Role revoked'); void qc.invalidateQueries({ queryKey: ['staff'] });
  };
  if (staff.isLoading) return <Spinner />;
  return (
    <section className="card p-5">
      <h2 className="text-lg">Current staff</h2>
      <ul className="mt-3 divide-y divide-line text-sm">
        {staff.data?.map((u) => (
          <li key={u.id} className="py-2">
            <p className="font-medium text-navy">{u.full_name || u.email} <span className="text-xs font-normal">{u.email}</span></p>
            <div className="mt-1 flex flex-wrap gap-1">
              {u.roles.filter((r) => r !== 'student').map((r) => (
                <span key={r} className="badge gap-1 bg-surface capitalize text-navy">{r.replace('_', ' ')}
                  {u.id !== user?.id && <button className="ml-1 text-red-700" aria-label={`Revoke ${r}`} onClick={() => revoke(u.id, r)}>×</button>}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function GrantRole() {
  const roles = useRoles();
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [role, setRole] = useState('moderator');
  const [err, setErr] = useState<string | null>(null);
  const q = pgSafe(text);
  const { data } = useUserList(q.length >= 3 ? q : '__none__', '', 1, 8);
  const grant = async () => {
    if (!selected) return setErr('Choose a user');
    const roleId = roles.data?.find((r) => r.code === role)?.id;
    const { error } = await supabase.from('user_roles').insert({ user_id: selected, role_id: roleId });
    if (error) return setErr(friendlyError(error));
    setErr(null); toast('success', 'Role granted'); setSelected(null); setText('');
    void qc.invalidateQueries({ queryKey: ['staff'] });
  };
  return (
    <section className="card space-y-3 p-5">
      <h2 className="text-lg">Grant a role</h2>
      <p className="text-sm">The person must first register a normal account.</p>
      <label className="label" htmlFor="gu">Find user (name or email, 3+ characters)</label>
      <input id="gu" className="input" type="search" value={text} onChange={(e) => { setText(e.target.value); setSelected(null); }} />
      {q.length >= 3 && (
        <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
          {data?.rows.map((u) => (
            <li key={u.id}><button className={`w-full px-3 py-2 text-left ${selected === u.id ? 'bg-navy text-white' : 'hover:bg-surface'}`} onClick={() => setSelected(u.id)}>
              {u.full_name || '—'} · {u.email} <span className="text-xs capitalize">({u.roles.join(', ').replace(/_/g, ' ')})</span></button></li>
          ))}
          {!data?.rows.length && <li className="px-3 py-2">No matches</li>}
        </ul>
      )}
      <label className="label" htmlFor="gr">Role</label>
      <select id="gr" className="input" value={role} onChange={(e) => setRole(e.target.value)}>
        {roles.data?.filter((r) => r.code !== 'student').map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}
      </select>
      <ErrorBox error={err} />
      <button className="btn-primary" onClick={grant}>Grant role</button>
    </section>
  );
}

function RoleMatrix() {
  const roles = useRoles();
  const qc = useQueryClient();
  const toast = useToast();
  const data = useQuery({
    queryKey: ['role-matrix'],
    queryFn: async () => {
      const [perms, rp] = await Promise.all([
        supabase.from('permissions').select('id, code, description').order('code'),
        supabase.from('role_permissions').select('role_id, permission_id'),
      ]);
      return { perms: perms.data ?? [], set: new Set((rp.data ?? []).map((x) => `${x.role_id}:${x.permission_id}`)) };
    },
  });
  const toggle = async (roleId: string, permId: string, on: boolean) => {
    const { error } = on
      ? await supabase.from('role_permissions').delete().eq('role_id', roleId).eq('permission_id', permId)
      : await supabase.from('role_permissions').insert({ role_id: roleId, permission_id: permId });
    if (error) return toast('error', friendlyError(error));
    void qc.invalidateQueries({ queryKey: ['role-matrix'] });
  };
  if (!data.data || !roles.data) return <Spinner />;
  const editable = roles.data.filter((r) => r.code !== 'super_admin');
  return (
    <section className="card mt-6 overflow-x-auto">
      <h2 className="p-4 pb-2 text-lg">Role permissions</h2>
      <p className="px-4 pb-3 text-sm">Super Admin always has every permission. Changes apply immediately to all holders of the role.</p>
      <table className="table-base">
        <thead><tr><th>Permission</th>{editable.map((r) => <th key={r.id}>{r.name}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">
          {data.data.perms.map((p) => (
            <tr key={p.id}>
              <td><span className="font-mono text-xs">{p.code}</span><span className="block text-xs text-slatetext">{p.description}</span></td>
              {editable.map((r) => {
                const on = data.data.set.has(`${r.id}:${p.id}`);
                return <td key={r.id} className="text-center"><input type="checkbox" aria-label={`${r.name}: ${p.code}`} checked={on} onChange={() => toggle(r.id, p.id, on)} /></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
