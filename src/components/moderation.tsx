import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase, friendlyError } from '@/lib/supabase';
import { ErrorBox, Modal } from './ui';

export interface AuthorInfo { id: string; full_name: string | null; avatar_url: string | null; role_name: string | null }

/** Display names for authors via the limited public_profiles view (no emails). */
export function useAuthors(ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter(Boolean) as string[])].sort();
  return useQuery({
    queryKey: ['authors', unique],
    enabled: unique.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data } = await supabase.from('public_profiles').select('id, full_name, avatar_url, role_name').in('id', unique);
      return new Map((data ?? []).map((p) => [p.id as string, p as AuthorInfo]));
    },
  });
}

export function Avatar({ a, size = 8 }: { a?: AuthorInfo; size?: number }) {
  const style = { width: size * 4, height: size * 4 };
  return a?.avatar_url ? <img src={a.avatar_url} alt="" style={style} className="shrink-0 rounded-full object-cover" /> :
    <span style={style} className="flex shrink-0 items-center justify-center rounded-full bg-surface text-xs font-semibold text-navy" aria-hidden>{(a?.full_name || '?')[0]}</span>;
}

export const MUTE_DURATIONS: [string, number | null][] = [['1 hour', 60], ['24 hours', 1440], ['7 days', 10080], ['Custom', -1], ['Until lifted', null]];

export type ModAction = 'warn' | 'mute' | 'unmute' | 'delete_message' | 'delete_reply' | 'restrict' | 'unrestrict' | 'suspend' | 'unsuspend' | 'dismiss_report';

/** Calls the moderate() RPC; permission, target and expiry are enforced in the database. */
export function ModerateModal({ open, onClose, action, userId, messageId, replyId, reportId, onDone, label }: {
  open: boolean; onClose: () => void; action: ModAction; userId?: string | null; messageId?: string | null; replyId?: string | null;
  reportId?: string | null; onDone: () => void; label?: string;
}) {
  const [reason, setReason] = useState('');
  const [duration, setDuration] = useState<number | null>(60);
  const [customHours, setCustomHours] = useState('48');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsDuration = action === 'mute' || action === 'suspend';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) return setErr('Please give a reason (at least 3 characters)');
    let minutes: number | null = needsDuration ? duration : null;
    if (minutes === -1) {
      const h = Number(customHours);
      if (!Number.isFinite(h) || h <= 0 || h > 8760) return setErr('Custom duration must be between 1 and 8760 hours');
      minutes = Math.round(h * 60);
    }
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc('moderate', {
      p_action: action, p_user: userId ?? null, p_reason: reason.trim(), p_duration_minutes: minutes,
      p_message: messageId ?? null, p_reply: replyId ?? null, p_report: reportId ?? null,
    });
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    setReason(''); onClose(); onDone();
  };

  return (
    <Modal open={open} onClose={onClose} title={label ?? action.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}>
      <form onSubmit={submit} className="space-y-4">
        {needsDuration && (
          <fieldset>
            <legend className="label">Duration</legend>
            <div className="flex flex-wrap gap-2">
              {MUTE_DURATIONS.map(([l, v]) => (
                <label key={l} className={`btn-sm cursor-pointer ${duration === v ? 'btn-primary' : 'btn-secondary'}`}>
                  <input type="radio" name="dur" className="sr-only" checked={duration === v} onChange={() => setDuration(v)} />{l}
                </label>
              ))}
            </div>
            {duration === -1 && (
              <label className="mt-2 flex items-center gap-2 text-sm">Hours <input className="input w-28" type="number" min={1} max={8760} value={customHours} onChange={(e) => setCustomHours(e.target.value)} /></label>
            )}
          </fieldset>
        )}
        <div>
          <label className="label" htmlFor="mod-reason">Reason (shown to the user for warnings and mutes)</label>
          <textarea id="mod-reason" className="input" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <ErrorBox error={err} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className={action.startsWith('delete') || action === 'suspend' ? 'btn-danger' : 'btn-primary'} disabled={busy}>Confirm</button>
        </div>
      </form>
    </Modal>
  );
}
