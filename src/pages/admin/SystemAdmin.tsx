import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '@/lib/supabase';
import { compact, formatDateTime } from '@/lib/format';
import { RESOURCE_CARD_SELECT, type Resource } from '@/lib/types';
import { useAuthors } from '@/components/moderation';
import { ErrorBox, PageHeader, Pagination, Spinner, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';
import { CrudTable } from './CrudTable';

// ------------------------------------------------------------------ Academic Discussion rooms
export function DiscussionAdmin() {
  return (
    <RequirePermission perm={['discussion.manage', 'discussion.moderate']}>
      <PageHeader title="Academic Discussion" description="Rooms of the Open Academic Discussion. Locked rooms are read-only for students." actions={<Link className="btn-secondary" to="/discussion">Open discussion</Link>} />
      <CrudTable table="discussion_rooms" title="Rooms" orderBy="sort_order" columns={[
        { key: 'name', label: 'Room', required: true }, { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'sort_order', label: 'Order', type: 'number' }, { key: 'is_locked', label: 'Locked', type: 'bool' }, { key: 'is_active', label: 'Active', type: 'bool' },
      ]} />
    </RequirePermission>
  );
}

// ------------------------------------------------------------------ Analytics
export function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const series = useQuery({
    queryKey: ['analytics', days],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('analytics_daily', { p_days: days });
      if (error) throw error;
      return (data ?? []) as { day: string; views: number; downloads: number; signups: number }[];
    },
  });
  const top = useQuery({
    queryKey: ['analytics-top'],
    queryFn: async () => {
      const [v, d] = await Promise.all([
        supabase.from('resources').select(RESOURCE_CARD_SELECT).eq('status', 'published').order('view_count', { ascending: false }).limit(10),
        supabase.from('resources').select(RESOURCE_CARD_SELECT).eq('status', 'published').order('download_count', { ascending: false }).limit(10),
      ]);
      return { views: (v.data ?? []) as unknown as Resource[], downloads: (d.data ?? []) as unknown as Resource[] };
    },
  });
  const rows = series.data ?? [];
  const max = Math.max(1, ...rows.map((r) => Math.max(Number(r.views), Number(r.downloads))));
  const sum = (k: 'views' | 'downloads' | 'signups') => rows.reduce((a, r) => a + Number(r[k]), 0);
  return (
    <RequirePermission perm="analytics.view">
      <PageHeader title="Analytics" actions={<select className="input" aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select>} />
      <ErrorBox error={series.error} />
      <div className="grid gap-4 sm:grid-cols-3">
        {(['views', 'downloads', 'signups'] as const).map((k) => <div key={k} className="card p-5"><p className="text-sm capitalize">{k} ({days} days)</p><p className="font-serif text-3xl text-navy">{compact(sum(k))}</p></div>)}
      </div>
      <div className="card mt-6 p-5">
        <h2 className="text-lg">Daily views and downloads</h2>
        {series.isLoading ? <Spinner /> : (
          <div className="mt-4 flex h-48 items-end gap-[2px]" role="img" aria-label={`Bar chart of daily views and downloads for the last ${days} days`}>
            {rows.map((r) => (
              <div key={r.day} className="group relative flex h-full flex-1 items-end gap-[1px]" title={`${r.day}: ${r.views} views, ${r.downloads} downloads`}>
                <div className="flex-1 rounded-t bg-navy" style={{ height: `${(Number(r.views) / max) * 100}%` }} />
                <div className="flex-1 rounded-t bg-slate-400" style={{ height: `${(Number(r.downloads) / max) * 100}%` }} />
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 flex gap-4 text-xs"><span><span className="mr-1 inline-block h-2 w-3 bg-navy" />Views</span><span><span className="mr-1 inline-block h-2 w-3 bg-slate-400" />Downloads</span></p>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {(['views', 'downloads'] as const).map((k) => (
          <div key={k} className="card p-5"><h2 className="text-lg">Most {k === 'views' ? 'viewed' : 'downloaded'}</h2>
            <ol className="mt-3 space-y-1 text-sm">{top.data?.[k].map((r, i) => (
              <li key={r.id} className="flex justify-between gap-3"><span className="truncate">{i + 1}. <Link className="hover:underline" to={`/resources/${r.slug}`}>{r.title}</Link></span><span>{compact(k === 'views' ? r.view_count : r.download_count)}</span></li>
            ))}</ol></div>
        ))}
      </div>
    </RequirePermission>
  );
}

// ------------------------------------------------------------------ Audit logs
export function AuditPage() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const { data, isLoading, error } = useQuery({
    queryKey: ['audit', page, action],
    placeholderData: (p) => p,
    queryFn: async () => {
      let q = supabase.from('audit_logs').select('*', { count: 'exact' });
      if (action) q = q.ilike('action', `${action.replace(/[%_]/g, '')}%`);
      const { data, error, count } = await q.order('created_at', { ascending: false }).range((page - 1) * 50, page * 50 - 1);
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });
  const authors = useAuthors((data?.rows ?? []).map((r) => r.actor_id));
  return (
    <RequirePermission perm="audit.view">
      <PageHeader title="Audit Logs" description="Administrative actions: approvals, watermark operations, moderation, role changes and announcements." />
      <input className="input mb-4 max-w-xs" placeholder="Filter by action prefix, e.g. resource." aria-label="Filter actions" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} />
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
            <tbody className="divide-y divide-line">{data?.rows.map((r) => (
              <tr key={r.id}><td className="whitespace-nowrap text-xs">{formatDateTime(r.created_at)}</td><td className="text-xs">{authors.data?.get(r.actor_id ?? '')?.full_name ?? 'System'}</td>
                <td className="font-mono text-xs">{r.action}</td><td className="text-xs">{r.entity_type} {r.entity_id?.slice(0, 8)}</td>
                <td className="max-w-md truncate font-mono text-xs" title={JSON.stringify(r.details)}>{JSON.stringify(r.details)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <Pagination page={page} pageSize={50} total={data?.total ?? 0} onChange={setPage} />
    </RequirePermission>
  );
}

// ------------------------------------------------------------------ Platform settings
const SECTIONS: { key: string; title: string; fields: [string, string, 'text' | 'url' | 'bool' | 'number' | 'textarea'][] }[] = [
  { key: 'branding', title: 'Branding', fields: [['site_name', 'Site name', 'text'], ['identity', 'Identity line', 'text'], ['tagline', 'Tagline', 'text'], ['hero_image_url', 'Hero background image URL (academic library photo)', 'url']] },
  { key: 'about', title: 'About', fields: [['mission', 'Mission statement', 'textarea']] },
  { key: 'contact', title: 'Contact details', fields: [['email', 'Email', 'text'], ['phone', 'Phone', 'text'], ['address', 'Address', 'textarea'], ['whatsapp', 'WhatsApp number', 'text']] },
  { key: 'social', title: 'Official social links', fields: [['facebook', 'Facebook', 'url'], ['instagram', 'Instagram', 'url'], ['youtube', 'YouTube', 'url'], ['whatsapp_channel', 'WhatsApp channel', 'url']] },
  { key: 'downloads', title: 'Downloads', fields: [['require_login', 'Require sign-in to download', 'bool'], ['signed_url_seconds', 'Signed URL lifetime (15–300 seconds)', 'number']] },
  { key: 'uploads', title: 'Uploads', fields: [['max_file_mb', 'Maximum file size (MB, up to 100)', 'number']] },
];

export function SettingsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['all-settings'],
    queryFn: async () => Object.fromEntries(((await supabase.from('platform_settings').select('key, value')).data ?? []).map((r) => [r.key, r.value as Record<string, unknown>])),
  });
  const [draft, setDraft] = useState<Record<string, Record<string, unknown>>>({});
  useEffect(() => { if (data) setDraft(structuredClone(data)); }, [data]);

  const save = async (key: string) => {
    const value = { ...(draft[key] ?? {}) };
    for (const [k, v] of Object.entries(value)) if (v === '') value[k] = null;
    for (const [k, , type] of SECTIONS.find((s) => s.key === key)!.fields) {
      if (type === 'url' && value[k] && !/^https:\/\//i.test(String(value[k]))) return toast('error', `${k}: links must start with https://`);
      if (type === 'number' && value[k] != null) value[k] = Number(value[k]);
    }
    const { error } = await supabase.from('platform_settings').update({ value }).eq('key', key);
    if (error) return toast('error', friendlyError(error));
    toast('success', 'Settings saved'); void refetch(); void qc.invalidateQueries({ queryKey: ['settings'] });
  };
  const uploadLogo = async (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type) || file.size > 2097152) return toast('error', 'Logo must be PNG, JPEG, WebP or SVG under 2 MB (PNG/JPEG needed for PDF watermarks)');
    const path = `logo-${Date.now()}.${file.type === 'image/svg+xml' ? 'svg' : file.type.split('/')[1]}`;
    const up = await supabase.storage.from('platform-branding').upload(path, file, { contentType: file.type });
    if (up.error) return toast('error', friendlyError(up.error));
    const url = supabase.storage.from('platform-branding').getPublicUrl(path).data.publicUrl;
    const value = { ...(data?.branding ?? {}), logo_url: url, logo_path: path };
    const { error } = await supabase.from('platform_settings').update({ value }).eq('key', 'branding');
    if (error) return toast('error', friendlyError(error));
    toast('success', 'Logo updated'); void refetch(); void qc.invalidateQueries({ queryKey: ['settings'] });
  };

  if (isLoading) return <Spinner />;
  const logo = data?.branding?.logo_url as string | null;
  return (
    <RequirePermission perm="settings.manage">
      <PageHeader title="Platform Settings" description="Stored in the database (platform_settings). Public sections are readable by visitors; upload limits are private." />
      <section className="card mb-6 p-5">
        <h2 className="text-lg">Original S&amp;B logo</h2>
        <p className="mt-1 text-sm">Upload only the original S&amp;B / PU Affiliate Network logo. It is used in the header, footer, login pages, dashboard and logo watermarks. Until it is uploaded, the site shows text branding.</p>
        <div className="mt-4 flex items-center gap-4">
          {logo ? <img src={logo} alt="Current logo" className="h-16 w-auto rounded border border-line bg-white p-1" /> : <span className="text-sm">No logo uploaded</span>}
          <label className="btn-secondary cursor-pointer">Upload logo<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} /></label>
        </div>
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        {SECTIONS.map((s) => (
          <form key={s.key} className="card space-y-3 p-5" onSubmit={(e) => { e.preventDefault(); void save(s.key); }}>
            <h2 className="text-lg">{s.title}</h2>
            {s.fields.map(([k, label, type]) => {
              const v = draft[s.key]?.[k];
              const set = (val: unknown) => setDraft({ ...draft, [s.key]: { ...(draft[s.key] ?? {}), [k]: val } });
              const id = `set-${s.key}-${k}`;
              if (type === 'bool') return <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(v)} onChange={(e) => set(e.target.checked)} />{label}</label>;
              return (
                <div key={k}><label className="label" htmlFor={id}>{label}</label>
                  {type === 'textarea' ? <textarea id={id} className="input" rows={3} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} />
                    : <input id={id} className="input" type={type === 'number' ? 'number' : type} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} />}
                </div>
              );
            })}
            <button className="btn-primary">Save {s.title.toLowerCase()}</button>
          </form>
        ))}
      </div>
    </RequirePermission>
  );
}
