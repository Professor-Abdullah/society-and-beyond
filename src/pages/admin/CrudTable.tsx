import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search } from 'lucide-react';
import { supabase, friendlyError } from '@/lib/supabase';
import { pgSafe } from '@/lib/format';
import { useDebounce } from '@/hooks/data';
import { EmptyState, ErrorBox, Modal, Pagination, Spinner, useToast } from '@/components/ui';

export interface Column {
  key: string; label: string; type?: 'text' | 'number' | 'bool' | 'select' | 'textarea' | 'url';
  options?: { id: string; name: string }[]; required?: boolean; hideInTable?: boolean; nullable?: boolean;
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Generic, paginated CRUD for academic structure tables. Writes are permitted by RLS only for
 * holders of academic.manage (or the permission guarding the given table).
 */
export function CrudTable({ table, title, columns, orderBy = 'name', hasSlug = true, defaults = {}, searchKey = 'name', canDelete = false }: {
  table: string; title: string; columns: Column[]; orderBy?: string; hasSlug?: boolean; defaults?: Record<string, unknown>; searchKey?: string; canDelete?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [text, setText] = useState('');
  const q = useDebounce(pgSafe(text), 300);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const size = 20;

  const { data, isLoading, error } = useQuery({
    queryKey: ['crud', table, page, q],
    placeholderData: (p) => p,
    queryFn: async () => {
      let query = supabase.from(table).select('*', { count: 'exact' });
      if (q) query = query.ilike(searchKey, `%${q}%`);
      const { data, error, count } = await query.order(orderBy).range((page - 1) * size, page * size - 1);
      if (error) throw error;
      return { rows: (data ?? []) as Record<string, unknown>[], total: count ?? 0 };
    },
  });

  const save = async (row: Record<string, unknown>) => {
    const payload: Record<string, unknown> = {};
    for (const c of columns) {
      let v = row[c.key];
      if (c.type === 'number') v = v === '' || v == null ? null : Number(v);
      if ((c.type === 'select' || c.nullable) && v === '') v = null;
      payload[c.key] = v;
    }
    if (hasSlug) payload.slug = (row.slug as string) || slugify(String(row.name ?? row.label ?? ''));
    const { error } = row.id
      ? await supabase.from(table).update(payload).eq('id', row.id as string)
      : await supabase.from(table).insert({ ...defaults, ...payload });
    if (error) throw error;
    toast('success', `${title}: saved`);
    void qc.invalidateQueries({ queryKey: ['crud', table] });
    void qc.invalidateQueries({ queryKey: ['taxonomy'] });
  };
  const remove = async (row: Record<string, unknown>) => {
    if (!confirm('Delete this item permanently? Items that are in use cannot be deleted; deactivate them instead.')) return;
    const { error } = await supabase.from(table).delete().eq('id', row.id as string);
    if (error) return toast('error', friendlyError(error));
    void qc.invalidateQueries({ queryKey: ['crud', table] });
    void qc.invalidateQueries({ queryKey: ['taxonomy'] });
  };
  const toggleActive = async (row: Record<string, unknown>) => {
    const { error } = await supabase.from(table).update({ is_active: !row.is_active }).eq('id', row.id as string);
    if (error) return toast('error', friendlyError(error));
    void qc.invalidateQueries({ queryKey: ['crud', table] });
    void qc.invalidateQueries({ queryKey: ['taxonomy'] });
  };
  const display = (c: Column, v: unknown) => {
    if (c.type === 'bool') return v ? 'Yes' : 'No';
    if (c.type === 'select') return c.options?.find((o) => o.id === v)?.name ?? '—';
    return v == null || v === '' ? '—' : String(v);
  };
  const hasActive = columns.some((c) => c.key === 'is_active');

  return (
    <section className="card">
      <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg">{title}</h2>
        <div className="flex gap-2">
          <label className="relative">
            <span className="sr-only">Search {title}</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input className="input pl-8" type="search" placeholder="Search" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} />
          </label>
          <button className="btn-primary" onClick={() => setEditing({ ...Object.fromEntries(columns.map((c) => [c.key, c.type === 'bool' ? c.key === 'is_active' : ''])), ...defaults })}>
            <Plus className="h-4 w-4" aria-hidden /> Add
          </button>
        </div>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : !data?.rows.length ? <div className="p-4"><EmptyState title="Nothing here yet" /></div> : (
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead><tr>{columns.filter((c) => !c.hideInTable).map((c) => <th key={c.key} scope="col">{c.label}</th>)}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((r) => (
                <tr key={r.id as string} className={r.is_active === false ? 'opacity-60' : ''}>
                  {columns.filter((c) => !c.hideInTable).map((c) => <td key={c.key}>{display(c, r[c.key])}</td>)}
                  <td className="whitespace-nowrap text-right">
                    {hasActive && <button className="btn-ghost btn-sm" onClick={() => toggleActive(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>}
                    <button className="btn-ghost btn-sm" onClick={() => setEditing(r)} aria-label="Edit"><Pencil className="h-4 w-4" /></button>
                    {canDelete && <button className="btn-ghost btn-sm text-red-700" onClick={() => remove(r)}>Delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="px-4 pb-4"><Pagination page={page} pageSize={size} total={data?.total ?? 0} onChange={setPage} /></div>
      {editing && <EditModal title={title} columns={columns} row={editing} hasSlug={hasSlug} onClose={() => setEditing(null)} onSave={save} />}
    </section>
  );
}

function EditModal({ title, columns, row, hasSlug, onClose, onSave }: {
  title: string; columns: Column[]; row: Record<string, unknown>; hasSlug: boolean; onClose: () => void; onSave: (r: Record<string, unknown>) => Promise<void>;
}) {
  const [v, setV] = useState<Record<string, unknown>>(row);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const missing = columns.find((c) => c.required && (v[c.key] === '' || v[c.key] == null));
    if (missing) return setErr(`${missing.label} is required`);
    setBusy(true); setErr(null);
    try { await onSave(v); onClose(); } catch (e2) { setErr(friendlyError(e2)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${row.id ? 'Edit' : 'Add'} — ${title}`}>
      <form onSubmit={submit} className="space-y-3">
        {columns.map((c) => {
          const id = `crud-${c.key}`;
          const val = v[c.key];
          if (c.type === 'bool') return (
            <label key={c.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(val)} onChange={(e) => setV({ ...v, [c.key]: e.target.checked })} /> {c.label}</label>
          );
          return (
            <div key={c.key}>
              <label className="label" htmlFor={id}>{c.label}{c.required && ' *'}</label>
              {c.type === 'select' ? (
                <select id={id} className="input" value={(val as string) ?? ''} onChange={(e) => setV({ ...v, [c.key]: e.target.value })}>
                  <option value="">—</option>{c.options?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              ) : c.type === 'textarea' ? (
                <textarea id={id} className="input" rows={3} value={(val as string) ?? ''} onChange={(e) => setV({ ...v, [c.key]: e.target.value })} />
              ) : (
                <input id={id} className="input" type={c.type === 'number' ? 'number' : c.type === 'url' ? 'url' : 'text'} value={(val as string) ?? ''} onChange={(e) => setV({ ...v, [c.key]: e.target.value })} />
              )}
            </div>
          );
        })}
        {hasSlug && (
          <div><label className="label" htmlFor="crud-slug">URL slug</label>
            <input id="crud-slug" className="input" placeholder="auto-generated from name" value={(v.slug as string) ?? ''} onChange={(e) => setV({ ...v, slug: e.target.value })} /></div>
        )}
        <ErrorBox error={err} />
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
}
