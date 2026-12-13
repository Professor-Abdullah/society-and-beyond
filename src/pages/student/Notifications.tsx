import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import type { Notification } from '@/lib/types';
import { timeAgo } from '@/lib/format';
import { EmptyState, PageHeader, Pagination, Spinner } from '@/components/ui';

export default function NotificationsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const size = 20;
  const { data, isLoading } = useQuery({
    queryKey: ['notifications', user?.id, page, unreadOnly],
    queryFn: async () => {
      let q = supabase.from('notifications').select('*', { count: 'exact' }).eq('user_id', user!.id);
      if (unreadOnly) q = q.is('read_at', null);
      const { data, count, error } = await q.order('created_at', { ascending: false }).range((page - 1) * size, page * size - 1);
      if (error) throw error;
      return { rows: (data ?? []) as Notification[], total: count ?? 0 };
    },
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['notifications', user?.id] });
    void qc.invalidateQueries({ queryKey: ['notifications-unread', user?.id] });
  };
  const markRead = async (id: string) => { await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id); refresh(); };
  const markAll = async () => { await supabase.rpc('mark_all_notifications_read'); refresh(); };

  return (
    <div className="container-page max-w-3xl py-10">
      <PageHeader title="Notifications" actions={<>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }} /> Unread only</label>
        <button className="btn-secondary" onClick={markAll}>Mark all as read</button>
        <Link className="btn-ghost" to="/account">Preferences</Link>
      </>} />
      {isLoading ? <Spinner /> : !data?.rows.length ? <EmptyState title="No notifications" /> : (
        <ul className="card divide-y divide-line">
          {data.rows.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 p-4 ${n.read_at ? '' : 'bg-surface/70'}`}>
              {!n.read_at && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-navy" aria-label="Unread" />}
              <div className="min-w-0 flex-1">
                {n.link ? <Link to={n.link} onClick={() => !n.read_at && markRead(n.id)} className="font-medium text-navy hover:underline">{n.title}</Link>
                  : <p className="font-medium text-navy">{n.title}</p>}
                {n.body && <p className="mt-0.5 text-sm">{n.body}</p>}
                <p className="mt-1 text-xs">{timeAgo(n.created_at)}</p>
              </div>
              {!n.read_at && <button className="btn-ghost btn-sm" onClick={() => markRead(n.id)}>Mark read</button>}
            </li>
          ))}
        </ul>
      )}
      {data && <Pagination page={page} pageSize={size} total={data.total} onChange={setPage} />}
    </div>
  );
}
