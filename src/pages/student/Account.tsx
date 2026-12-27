import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { departmentsFor, useTaxonomy } from '@/hooks/data';
import { SearchSelect } from '@/components/SearchSelect';
import { CollegePicker } from '@/components/CollegePicker';
import { RESOURCE_CARD_SELECT, type Resource } from '@/lib/types';
import { formatDate, formatDateTime } from '@/lib/format';
import { ResourceGrid } from '@/components/resources';
import { EmptyState, ErrorBox, PageHeader, Spinner, StatusBadge, useToast } from '@/components/ui';

const TABS = ['Profile', 'Bookmarks', 'Recently viewed', 'Notifications', 'Privacy'] as const;

export default function AccountPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Profile');
  return (
    <div className="container-page py-10">
      <PageHeader title="My account" />
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-line" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === t ? 'border-navy text-navy' : 'border-transparent hover:text-navy'}`}>{t}</button>
        ))}
      </div>
      {tab === 'Profile' && <ProfileForm />}
      {tab === 'Bookmarks' && <Bookmarks />}
      {tab === 'Recently viewed' && <History />}
      {tab === 'Notifications' && <Preferences />}
      {tab === 'Privacy' && <Privacy />}
    </div>
  );
}

function ProfileForm() {
  const { profile, user, refreshProfile } = useAuth();
  const tax = useTaxonomy();
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!profile) return;
    setF({
      full_name: profile.full_name ?? '', education_level_id: profile.education_level_id ?? '', board_id: profile.board_id ?? '',
      university_id: profile.university_id ?? '', college_id: profile.college_id ?? '', degree_program_id: profile.degree_program_id ?? '',
      department_id: profile.department_id ?? '', semester_id: profile.semester_id ?? '',
    });
  }, [profile]);
  if (!profile || !tax.data) return <Spinner />;
  const t = tax.data;
  const level = t.levels.find((l) => l.id === f.education_level_id);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((f.full_name ?? '').trim().length < 2) return setErr('Please enter your full name');
    setBusy(true); setErr(null);
    const patch = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === 'full_name' ? v.trim() : v || null]));
    const { error } = await supabase.from('profiles').update(patch).eq('id', profile.id);
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    await refreshProfile(); toast('success', 'Profile saved');
  };
  const uploadAvatar = async (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1048576) {
      return toast('error', 'Use a PNG, JPEG or WebP image under 1 MB');
    }
    const path = `${profile.id}/avatar-${Date.now()}.${file.type.split('/')[1]}`;
    const { error } = await supabase.storage.from('profile-avatars').upload(path, file, { contentType: file.type });
    if (error) return toast('error', friendlyError(error));
    const url = supabase.storage.from('profile-avatars').getPublicUrl(path).data.publicUrl;
    await supabase.from('profiles').update({ avatar_url: url }).eq('id', profile.id);
    await refreshProfile(); toast('success', 'Profile picture updated');
  };
  const setField = (k: string, v: string) => {
    setF((prev) => {
      const next = { ...prev, [k]: v };
      const prog = t.programs.find((p) => p.id === next.degree_program_id);
      if (k === 'education_level_id') {
        if (prog && prog.education_level_id !== v) next.degree_program_id = '';
        const sem = t.semesters.find((s) => s.id === next.semester_id);
        if (sem && sem.education_level_id !== v) next.semester_id = '';
      }
      const dept = t.departments.find((d) => d.id === next.department_id);
      if (dept?.degree_program_id && next.degree_program_id && dept.degree_program_id !== next.degree_program_id) next.department_id = '';
      return next;
    });
  };
  const search = (k: string, label: string, opts: { id: string; name: string; city?: string | null }[]) => (
    <SearchSelect id={k} label={label} value={f[k] ?? ''} options={opts.map((o) => ({ id: o.id, name: o.name, hint: o.city }))} onChange={(v) => setField(k, v)} placeholder={'Search '+label.toLowerCase()+'…'} />
  );
  const sel = (k: string, label: string, opts: { id: string; name: string }[]) => (
    <div><label className="label" htmlFor={k}>{label}</label>
      <select id={k} className="input" value={f[k] ?? ''} onChange={(e) => setField(k, e.target.value)}>
        <option value="">Not set</option>{opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select></div>
  );

  return (
    <form onSubmit={save} className="card max-w-3xl space-y-5 p-4 sm:p-6">
      <div className="flex items-center gap-4">
        {profile.avatar_url ? <img src={profile.avatar_url} alt="" className="h-16 w-16 rounded-full object-cover" /> :
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-surface font-serif text-xl text-navy" aria-hidden>{(profile.full_name || 'S')[0]}</div>}
        <label className="btn-secondary cursor-pointer">Change picture
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && uploadAvatar(e.target.files[0])} />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="fn">Full name</label><input id="fn" className="input" value={f.full_name ?? ''} maxLength={120} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></div>
        <div><label className="label" htmlFor="em">Email</label><input id="em" className="input" value={user?.email ?? ''} disabled /></div>
        {sel('education_level_id', 'Education level', t.levels)}
        {level && !level.uses_university && sel('board_id', 'Board', t.boards)}
        {level?.uses_university && search('university_id', 'University', t.universities)}
        <CollegePicker colleges={t.colleges.filter((c) => !f.university_id || !c.university_id || c.university_id === f.university_id)} value={f.college_id ?? ''} onChange={(v) => setField('college_id', v)} />
        {search('degree_program_id', 'Degree program / group', t.programs.filter((p) => !f.education_level_id || p.education_level_id === f.education_level_id))}
        {level?.uses_semesters && search('department_id', 'Department', departmentsFor(t.departments, f.degree_program_id))}
        {sel('semester_id', 'Semester / Class', t.semesters.filter((s) => !f.education_level_id || s.education_level_id === f.education_level_id))}
      </div>
      <p className="text-xs">Registered {formatDate(profile.created_at)}. Your academic details help us show relevant resources and notifications.</p>
      <ErrorBox error={err} />
      <button className="btn-primary w-full sm:w-auto" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
    </form>
  );
}

function Bookmarks() {
  const { user } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['bookmarks', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('resource_bookmarks').select(`created_at, resource:resources(${RESOURCE_CARD_SELECT})`)
        .eq('user_id', user!.id).order('created_at', { ascending: false }).limit(60);
      if (error) throw error;
      return (data ?? []).map((b) => (b as unknown as { resource: Resource | null }).resource).filter(Boolean) as Resource[];
    },
  });
  if (isLoading) return <Spinner />;
  return data?.length ? <ResourceGrid rows={data} /> : <EmptyState title="No bookmarks yet"><Link className="underline" to="/library">Browse the library</Link></EmptyState>;
}

function History() {
  const { user } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['history', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('resource_views').select(`viewed_at, resource:resources(${RESOURCE_CARD_SELECT})`)
        .eq('user_id', user!.id).order('viewed_at', { ascending: false }).limit(60);
      if (error) throw error;
      const seen = new Set<string>();
      return (data ?? []).map((v) => (v as unknown as { resource: Resource | null }).resource)
        .filter((r): r is Resource => Boolean(r) && !seen.has(r!.id) && Boolean(seen.add(r!.id))).slice(0, 24);
    },
  });
  if (isLoading) return <Spinner />;
  return data?.length ? <ResourceGrid rows={data} /> : <EmptyState title="You haven’t opened any resources yet" />;
}

const PREFS: [string, string][] = [
  ['new_resources', 'New resources for my department, level or bookmarked subjects'],
  ['announcements', 'Announcements relevant to me'],
  ['request_updates', 'Updates and responses on my resource requests'],
  ['discussion_replies', 'Replies to my discussion posts'],
];

function Preferences() {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['prefs', user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('notification_preferences').select('*').eq('user_id', user!.id).maybeSingle();
      return (data ?? { new_resources: true, announcements: true, request_updates: true, discussion_replies: true }) as Record<string, boolean>;
    },
  });
  if (isLoading || !data) return <Spinner />;
  const toggle = async (k: string) => {
    const next = { ...data, [k]: !data[k] };
    const { error } = await supabase.from('notification_preferences').upsert({
      user_id: user!.id, new_resources: next.new_resources, announcements: next.announcements,
      request_updates: next.request_updates, discussion_replies: next.discussion_replies,
    });
    if (error) return toast('error', friendlyError(error));
    void qc.invalidateQueries({ queryKey: ['prefs', user!.id] });
  };
  return (
    <div className="card max-w-2xl divide-y divide-line">
      {PREFS.map(([k, label]) => (
        <label key={k} className="flex cursor-pointer items-center justify-between gap-4 p-4 text-sm">
          <span>{label}</span><input type="checkbox" className="h-4 w-4" checked={data[k] !== false} onChange={() => toggle(k)} />
        </label>
      ))}
      <p className="p-4 text-xs">Moderation notices (warnings and mutes) are always delivered.</p>
    </div>
  );
}

function Privacy() {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const requests = useQuery({
    queryKey: ['deletion', user?.id],
    queryFn: async () => (await supabase.from('account_deletion_requests').select('*').eq('user_id', user!.id).order('created_at', { ascending: false })).data ?? [],
  });
  const exportData = async () => {
    const { data, error } = await supabase.rpc('export_my_data');
    if (error) return toast('error', friendlyError(error));
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'sb-my-data.json'; a.click();
    URL.revokeObjectURL(a.href);
  };
  const requestDeletion = async () => {
    if (!confirm('Request permanent deletion of your account? An administrator will process it.')) return;
    const { error } = await supabase.from('account_deletion_requests').insert({ user_id: user!.id, reason: reason.trim() || null });
    if (error) return toast('error', friendlyError(error));
    toast('success', 'Deletion request submitted'); void qc.invalidateQueries({ queryKey: ['deletion', user!.id] });
  };
  const pending = requests.data?.some((r) => r.status === 'pending');
  return (
    <div className="grid max-w-3xl gap-6">
      <div className="card p-6"><h2 className="text-lg">Download your data</h2><p className="mt-1 text-sm">A JSON file with your profile, bookmarks, history, requests, posts and notifications.</p>
        <button className="btn-secondary mt-4" onClick={exportData}>Download my data</button></div>
      <div className="card p-6"><h2 className="text-lg">Delete account</h2>
        <p className="mt-1 text-sm">Your profile and personal data are removed. Discussion posts stay but are no longer linked to you.</p>
        {requests.data?.map((r) => <p key={r.id} className="mt-3 text-sm">Request from {formatDateTime(r.created_at)}: <StatusBadge status={r.status} /></p>)}
        {!pending && (<>
          <label className="label mt-4" htmlFor="dr">Reason (optional)</label>
          <textarea id="dr" className="input" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn-danger mt-3" onClick={requestDeletion}>Request account deletion</button>
        </>)}
        <ErrorBox error={requests.error} />
      </div>
    </div>
  );
}
