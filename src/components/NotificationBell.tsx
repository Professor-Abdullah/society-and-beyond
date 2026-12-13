import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';

export function useUnreadNotifications() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['notifications-unread', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true })
        .eq('user_id', user!.id).is('read_at', null);
      if (error) throw error;
      return count ?? 0;
    },
  });
  useEffect(() => {
    if (!user) return;
    // RLS limits realtime events to the signed-in user's own rows.
    const ch = supabase.channel(`notifications:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, () => {
        void qc.invalidateQueries({ queryKey: ['notifications-unread', user.id] });
        void qc.invalidateQueries({ queryKey: ['notifications', user.id] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [user, qc]);
  return query.data ?? 0;
}

export function NotificationBell({ light }: { light?: boolean }) {
  const unread = useUnreadNotifications();
  return (
    <Link to="/notifications" className={`relative rounded-lg p-2 ${light ? 'text-white hover:bg-white/10' : 'text-navy hover:bg-surface'}`}
      aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
      <Bell className="h-5 w-5" aria-hidden />
      {unread > 0 && (
        <span className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-[1.1rem] text-white">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Link>
  );
}
