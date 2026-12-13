import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Columns2, Eraser, Eye, RefreshCw, Save, Stamp, Upload } from 'lucide-react';
import { supabase, callFunction, friendlyError } from '@/lib/supabase';
import { formatBytes, formatDateTime, pgSafe } from '@/lib/format';
import { useDebounce, useSettings } from '@/hooks/data';
import { useAuth } from '@/context/AuthContext';
import { EmptyState, ErrorBox, PageHeader, Spinner, StatusBadge, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';

interface Options {
  mode: 'text' | 'logo' | 'logo_text'; text: string; font: string; color: string; opacity: number; size: number; rotation: number;
  position: string; tiled: boolean; tile_gap: number; pages: string; page_list: string;
}
const DEFAULTS: Options = {
  mode: 'text', text: 'S&B — PU AFFILIATE NETWORK', font: 'helvetica_bold', color: '#0B1F3A', opacity: 0.12, size: 40, rotation: 45,
  position: 'center', tiled: false, tile_gap: 180, pages: 'all', page_list: '',
};
const POSITIONS = ['center', 'top_left', 'top_center', 'top_right', 'bottom_left', 'bottom_center', 'bottom_right'];
const FONTS = ['helvetica', 'helvetica_bold', 'times', 'times_bold', 'courier', 'courier_bold'];

interface FileRow { id: string; kind: string; bucket: string; mime_type: string; size_bytes: number; page_count: number | null; sha256: string | null; created_at: string }

export default function WatermarkManager() {
  const [params, setParams] = useSearchParams();
  const resourceId = params.get('resource');
  return (
    <RequirePermission perm="watermark.manage">
      <PageHeader title="Watermark Manager" description="Watermarks are generated server-side as separate copies. The original file is never modified, so removing a watermark restores the exact original." />
      <ResourcePicker value={resourceId} onChange={(id) => setParams(id ? { resource: id } : {})} />
      {resourceId ? <Workspace key={resourceId} resourceId={resourceId} /> : <div className="mt-6"><EmptyState title="Choose a resource to begin" /></div>}
    </RequirePermission>
  );
}

function ResourcePicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const [text, setText] = useState('');
  const q = useDebounce(pgSafe(text), 300);
  const { data } = useQuery({
    queryKey: ['wm-picker', q],
    queryFn: async () => {
      let query = supabase.from('resources').select('id, title, status, file_format').is('deleted_at', null).not('original_file_id', 'is', null);
      if (q) query = query.ilike('title', `%${q}%`);
      return (await query.order('created_at', { ascending: false }).limit(15)).data ?? [];
    },
  });
  return (
    <div className="card p-4">
      <label className="label" htmlFor="wm-search">Resource</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id="wm-search" className="input" type="search" placeholder="Search resources with an uploaded file" value={text} onChange={(e) => setText(e.target.value)} />
        <select className="input sm:w-96" aria-label="Select resource" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">Select…</option>
          {data?.map((r) => <option key={r.id} value={r.id}>{r.title} ({r.status.replace('_', ' ')}, {r.file_format})</option>)}
          {value && !data?.some((r) => r.id === value) && <option value={value}>Current resource</option>}
        </select>
      </div>
    </div>
  );
}

function Workspace({ resourceId }: { resourceId: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: settings } = useSettings();
  const [opt, setOpt] = useState<Options>(DEFAULTS);
  const [presetId, setPresetId] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [compare, setCompare] = useState<{ original: string; published: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const res = useQuery({
    queryKey: ['wm-resource', resourceId],
    queryFn: async () => {
      const { data, error } = await supabase.from('resources').select('id, title, status, original_file_id, published_file_id, file_format, slug').eq('id', resourceId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const files = useQuery({
    queryKey: ['wm-files', resourceId],
    queryFn: async () => ((await supabase.from('resource_files').select('id, kind, bucket, mime_type, size_bytes, page_count, sha256, created_at').eq('resource_id', resourceId).order('created_at', { ascending: false }).limit(100)).data ?? []) as FileRow[],
  });
  const versions = useQuery({
    queryKey: ['wm-versions', resourceId],
    queryFn: async () => (await supabase.from('resource_versions').select('id, version_no, action, file_id, preset, created_at, created_by, note').eq('resource_id', resourceId).order('version_no', { ascending: false }).limit(50)).data ?? [],
  });
  const logs = useQuery({
    queryKey: ['wm-logs', resourceId],
    queryFn: async () => (await supabase.from('document_processing_logs').select('id, level, message, created_at').eq('resource_id', resourceId).order('created_at', { ascending: false }).limit(20)).data ?? [],
  });
  const presets = useQuery({
    queryKey: ['wm-presets'],
    queryFn: async () => (await supabase.from('watermark_presets').select('*').order('name')).data ?? [],
  });
  const job = useQuery({
    queryKey: ['wm-job', jobId],
    enabled: Boolean(jobId),
    refetchInterval: (q) => (['completed', 'failed'].includes((q.state.data as { status?: string } | undefined)?.status ?? '') ? false : 1500),
    queryFn: async () => (await supabase.from('watermark_jobs').select('id, action, status, progress, error, result_file_id').eq('id', jobId!).maybeSingle()).data,
  });

  useEffect(() => {
    const def = presets.data?.find((p) => p.is_default);
    if (def && !presetId) loadPreset(def.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presets.data]);

  const refreshAll = () => {
    for (const k of ['wm-resource', 'wm-files', 'wm-versions', 'wm-logs']) void qc.invalidateQueries({ queryKey: [k, resourceId] });
    void qc.invalidateQueries({ queryKey: ['admin-resources'] });
  };

  // When a job finishes: show preview, refresh history.
  useEffect(() => {
    const j = job.data;
    if (!j) return;
    if (j.status === 'completed' && j.result_file_id) {
      if (j.action === 'preview') void signed(j.result_file_id).then(setPreviewUrl);
      else toast('success', 'Watermarked version generated and set as the published file');
      refreshAll(); setJobId(null);
    } else if (j.status === 'failed') {
      setErr(j.error ?? 'Processing failed'); refreshAll(); setJobId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.data?.status]);

  function loadPreset(id: string) {
    setPresetId(id);
    const p = presets.data?.find((x) => x.id === id);
    if (p) setOpt({ mode: p.mode, text: p.text ?? '', font: p.font, color: p.color, opacity: Number(p.opacity), size: p.size, rotation: p.rotation, position: p.position, tiled: p.tiled, tile_gap: p.tile_gap, pages: p.pages, page_list: p.page_list ?? '' });
  }
  async function signed(fileId: string) {
    const { url } = await callFunction<{ url: string }>('documents', { action: 'signed_url', file_id: fileId });
    return url;
  }
  const validate = () => {
    if (opt.mode !== 'logo' && !opt.text.trim()) return 'Enter watermark text';
    if (opt.mode !== 'text' && !settings?.branding.logo_url) return 'Upload the original S&B logo in Platform Settings first';
    if (opt.pages === 'custom' && !/^[0-9]+(-[0-9]+)?(,[0-9]+(-[0-9]+)?)*$/.test(opt.page_list)) return 'Custom pages must look like 1-3,5';
    return null;
  };
  const run = async (action: 'preview' | 'apply' | 'regenerate') => {
    const v = validate(); if (v) return setErr(v);
    setErr(null); setBusy(true); if (action === 'preview') setPreviewUrl(null);
    try {
      const r = await callFunction<{ job_id: string }>('documents', { action, resource_id: resourceId, options: { ...opt, page_list: opt.page_list || null } });
      setJobId(r.job_id);
    } catch (e) { setErr(friendlyError(e)); }
    setBusy(false);
  };
  const restore = async (action: 'remove' | 'publish_original') => {
    if (action === 'remove' && !confirm('Remove the S&B watermark? Students will receive an exact copy of the preserved original file.')) return;
    setErr(null); setBusy(true);
    try { await callFunction('documents', { action, resource_id: resourceId }); toast('success', action === 'remove' ? 'Watermark removed — original restored' : 'Original published'); refreshAll(); }
    catch (e) { setErr(friendlyError(e)); }
    setBusy(false);
  };
  const restoreVersion = async (versionId: string, no: number) => {
    if (!confirm(`Make version ${no} the published file again?`)) return;
    try { await callFunction('documents', { action: 'restore_version', version_id: versionId }); toast('success', `Version ${no} restored`); refreshAll(); }
    catch (e) { toast('error', friendlyError(e)); }
  };
  const doCompare = async () => {
    const r = res.data;
    if (!r?.original_file_id || !r.published_file_id) return toast('error', 'Both an original and a published file are needed to compare');
    try { setCompare({ original: await signed(r.original_file_id), published: await signed(r.published_file_id) }); }
    catch (e) { toast('error', friendlyError(e)); }
  };
  const savePreset = async () => {
    const name = prompt('Preset name');
    if (!name?.trim()) return;
    const { error } = await supabase.from('watermark_presets').insert({ name: name.trim(), ...opt, page_list: opt.page_list || null, text: opt.text || null });
    if (error) return toast('error', friendlyError(error));
    toast('success', 'Preset saved'); void presets.refetch();
  };

  if (res.isLoading) return <Spinner />;
  const r = res.data;
  if (!r) return <EmptyState title="Resource not found" />;
  const original = files.data?.find((f) => f.id === r.original_file_id);
  const published = files.data?.find((f) => f.id === r.published_file_id);
  const isPdf = original?.mime_type === 'application/pdf';
  const live = r.status === 'published';
  const lockedLive = live && !can('resources.approve');
  const processing = Boolean(jobId) && job.data?.status !== 'completed' && job.data?.status !== 'failed';
  const set = <K extends keyof Options>(k: K, v: Options[K]) => setOpt({ ...opt, [k]: v });

  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-5">
      <div className="space-y-6 xl:col-span-2">
        <div className="card p-5 text-sm">
          <div className="flex items-start justify-between gap-2"><h2 className="text-lg">{r.title}</h2><StatusBadge status={r.status} /></div>
          <dl className="mt-3 space-y-1">
            <div className="flex justify-between"><dt>Original (private)</dt><dd>{original ? `${r.file_format} · ${formatBytes(original.size_bytes)}${original.page_count ? ` · ${original.page_count} pages` : ''}` : 'missing'}</dd></div>
            <div className="flex justify-between"><dt>Published copy</dt><dd>{published ? `${published.kind} · ${formatBytes(published.size_bytes)}` : 'none yet'}</dd></div>
            {original?.sha256 && <div className="flex justify-between gap-3"><dt>Original SHA-256</dt><dd className="truncate font-mono text-xs" title={original.sha256}>{original.sha256.slice(0, 16)}…</dd></div>}
          </dl>
          {lockedLive && <p className="mt-3 rounded bg-amber-50 p-2 text-xs text-amber-900">This resource is live. Changing its published file requires approval permission.</p>}
        </div>

        {isPdf ? (
          <form className="card space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); void run('preview'); }}>
            <div className="flex items-end gap-2">
              <div className="flex-1"><label className="label" htmlFor="preset">Preset</label>
                <select id="preset" className="input" value={presetId} onChange={(e) => loadPreset(e.target.value)}>
                  <option value="">Custom</option>{presets.data?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_default ? ' (default)' : ''}</option>)}
                </select></div>
              <button type="button" className="btn-secondary" onClick={savePreset}><Save className="h-4 w-4" aria-hidden /> Save as preset</button>
            </div>
            <fieldset><legend className="label">Watermark type</legend>
              <div className="flex flex-wrap gap-2">
                {([['text', 'Custom text'], ['logo', 'S&B logo'], ['logo_text', 'Logo + text']] as const).map(([k, l]) => (
                  <label key={k} className={`btn-sm cursor-pointer ${opt.mode === k ? 'btn-primary' : 'btn-secondary'}`}><input type="radio" className="sr-only" checked={opt.mode === k} onChange={() => set('mode', k)} />{l}</label>
                ))}
              </div>
              {opt.mode !== 'text' && !settings?.branding.logo_url && <p className="mt-1 text-xs text-amber-800">The original logo has not been uploaded yet (Platform Settings → Branding).</p>}
            </fieldset>
            {opt.mode !== 'logo' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2"><label className="label" htmlFor="wtext">Text</label><input id="wtext" className="input" maxLength={120} value={opt.text} onChange={(e) => set('text', e.target.value)} /></div>
                <div><label className="label" htmlFor="wfont">Font</label><select id="wfont" className="input" value={opt.font} onChange={(e) => set('font', e.target.value)}>{FONTS.map((f) => <option key={f} value={f}>{f.replace('_', ' ')}</option>)}</select></div>
                <div><label className="label" htmlFor="wcolor">Colour</label><input id="wcolor" type="color" className="input h-10 p-1" value={opt.color} onChange={(e) => set('color', e.target.value)} /></div>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Range id="op" label={`Opacity ${Math.round(opt.opacity * 100)}%`} min={0.02} max={1} step={0.01} value={opt.opacity} onChange={(v) => set('opacity', v)} />
              <Range id="sz" label={`Size ${opt.size}`} min={8} max={200} step={1} value={opt.size} onChange={(v) => set('size', v)} />
              <Range id="rot" label={`Rotation ${opt.rotation}°`} min={-180} max={180} step={1} value={opt.rotation} onChange={(v) => set('rotation', v)} />
              <div><label className="label" htmlFor="pos">Position</label><select id="pos" className="input" disabled={opt.tiled} value={opt.position} onChange={(e) => set('position', e.target.value)}>{POSITIONS.map((p) => <option key={p} value={p}>{p.replace('_', ' ')}</option>)}</select></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={opt.tiled} onChange={(e) => set('tiled', e.target.checked)} /> Tiled / repeated</label>
              {opt.tiled && <Range id="gap" label={`Tile spacing ${opt.tile_gap}pt`} min={60} max={600} step={10} value={opt.tile_gap} onChange={(v) => set('tile_gap', v)} />}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="label" htmlFor="pages">Pages</label><select id="pages" className="input" value={opt.pages} onChange={(e) => set('pages', e.target.value)}>
                <option value="all">All pages</option><option value="first">First page only</option><option value="odd">Odd pages</option><option value="even">Even pages</option><option value="custom">Custom…</option></select></div>
              {opt.pages === 'custom' && <div><label className="label" htmlFor="pl">Page list</label><input id="pl" className="input" placeholder="1-3,5" value={opt.page_list} onChange={(e) => set('page_list', e.target.value.replace(/\s/g, ''))} /></div>}
            </div>
            <ErrorBox error={err} />
            {processing && (
              <div role="status" aria-live="polite">
                <div className="h-2 overflow-hidden rounded-full bg-surface"><div className="h-full bg-navy transition-all" style={{ width: `${job.data?.progress ?? 5}%` }} /></div>
                <p className="mt-1 text-xs">Processing on the server… {job.data?.progress ?? 0}%</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary" disabled={busy || processing}><Eye className="h-4 w-4" aria-hidden /> Preview</button>
              <button type="button" className="btn-primary" disabled={busy || processing || lockedLive} onClick={() => run(published?.kind === 'watermarked' ? 'regenerate' : 'apply')}>
                {published?.kind === 'watermarked' ? <><RefreshCw className="h-4 w-4" aria-hidden /> Regenerate &amp; publish copy</> : <><Stamp className="h-4 w-4" aria-hidden /> Apply watermark</>}
              </button>
              {published?.kind === 'watermarked' && (
                <button type="button" className="btn-secondary text-red-700" disabled={busy || processing || lockedLive} onClick={() => restore('remove')}><Eraser className="h-4 w-4" aria-hidden /> Remove watermark</button>
              )}
            </div>
          </form>
        ) : (
          <div className="card space-y-3 p-5 text-sm">
            <p>Watermarking is available for PDF files. This resource is a <strong>{r.file_format}</strong> file. You can publish the original as-is after review.</p>
            <ErrorBox error={err} />
            <button className="btn-primary" disabled={busy || lockedLive} onClick={() => restore('publish_original')}><Upload className="h-4 w-4" aria-hidden /> Publish original file</button>
          </div>
        )}
        {isPdf && !published && <button className="btn-ghost btn-sm" disabled={busy || lockedLive} onClick={() => restore('publish_original')}>Publish without watermark</button>}
      </div>

      <div className="space-y-6 xl:col-span-3">
        <div className="card p-4">
          <div className="mb-3 flex items-center justify-between"><h2 className="text-lg">Preview</h2>
            <button className="btn-secondary btn-sm" onClick={doCompare}><Columns2 className="h-4 w-4" aria-hidden /> Compare original vs published</button></div>
          {compare ? (
            <div className="grid gap-3 md:grid-cols-2">
              <figure><figcaption className="mb-1 text-xs font-medium">Original (private)</figcaption><iframe title="Original" src={compare.original} className="h-[60vh] w-full rounded border border-line" /></figure>
              <figure><figcaption className="mb-1 text-xs font-medium">Published copy</figcaption><iframe title="Published" src={compare.published} className="h-[60vh] w-full rounded border border-line" /></figure>
            </div>
          ) : previewUrl ? <iframe title="Watermark preview" src={previewUrl} className="h-[70vh] w-full rounded border border-line" /> :
            <EmptyState title="Generate a preview to see the result" />}
        </div>

        <div className="card overflow-x-auto">
          <h2 className="p-4 pb-2 text-lg">Version history</h2>
          <table className="table-base">
            <thead><tr><th>#</th><th>Action</th><th>When</th><th>File</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">
              {versions.data?.map((v) => {
                const f = files.data?.find((x) => x.id === v.file_id);
                const current = v.file_id === r.published_file_id;
                return (
                  <tr key={v.id}>
                    <td>{v.version_no}</td>
                    <td>{v.action.replace(/_/g, ' ')}{v.note && <span className="block text-xs">{v.note}</span>}</td>
                    <td className="whitespace-nowrap text-xs">{formatDateTime(v.created_at)}</td>
                    <td className="text-xs">{f ? `${f.kind} · ${formatBytes(f.size_bytes)}` : '—'}{current && <span className="badge ml-1 bg-emerald-100 text-emerald-800">live</span>}</td>
                    <td className="whitespace-nowrap">
                      <button className="btn-ghost btn-sm" onClick={async () => { try { window.open(await signed(v.file_id), '_blank', 'noopener'); } catch (e) { toast('error', friendlyError(e)); } }}>Open</button>
                      {!current && f?.bucket === 'resource-published' && !lockedLive && <button className="btn-ghost btn-sm" onClick={() => restoreVersion(v.id, v.version_no)}>Restore</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="card p-4">
          <h2 className="text-lg">Processing log</h2>
          <ul className="mt-2 space-y-1 text-xs">
            {logs.data?.map((l) => <li key={l.id} className={l.level === 'error' ? 'text-red-700' : ''}>{formatDateTime(l.created_at)} · {l.message}</li>)}
            {!logs.data?.length && <li>No processing yet.</li>}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Range({ id, label, min, max, step, value, onChange }: { id: string; label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <div><label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="range" className="w-full accent-navy" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /></div>
  );
}
