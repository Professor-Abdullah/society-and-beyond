import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { compact, formatDateTime } from '@/lib/format';
import { ErrorBox, PageHeader, Spinner } from '@/components/ui';
import { useAuthors } from '@/components/moderation';

const CARDS: [string, string, string?][] = [
  ['students', 'Registered students', '/admin/users'],
  ['active_users_7d', 'Active users (7 days)'],
  ['resources_total', 'Total resources', '/admin/library'],
  ['resources_published', 'Published resources', '/admin/library?status=published'],
  ['resources_pending', 'Pending approvals', '/admin/approvals'],
  ['resources_rejected', 'Rejected resources', '/admin/library?status=rejected'],
  ['views_total', 'Views'],
  ['downloads_total', 'Downloads'],
  ['requests_pending', 'Open resource requests', '/admin/requests'],
  ['discussions_active_7d', 'Active discussion rooms (7 days)', '/admin/discussion'],
  ['reports_open', 'Unresolved reports', '/admin/moderation'],
];

export default function Overview() {
  const { can } = useAuth();
  const stats = useQuery({
    queryKey: ['dashboard-stats'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_dashboard_stats');
      if (error) throw error;
      return data as Record<string, number>;
    },
  });
  const activity = useQuery({
    queryKey: ['recent-activity'],
    enabled: can('audit.view'),
    queryFn: async () => (await supabase.from('audit_logs').select('id, actor_id, action, entity_type, created_at').order('created_at', { ascending: false }).limit(12)).data ?? [],
  });
  const authors = useAuthors((activity.data ?? []).map((a) => a.actor_id));

  return (
    <>
      <PageHeader title="Overview" description="All figures are live counts from the database." />
      <ErrorBox error={stats.error} />
      {stats.isLoading ? <Spinner /> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {CARDS.map(([k, label, to]) => {
            const body = (<><p className="text-sm">{label}</p><p className="mt-1 font-serif text-3xl text-navy">{compact(stats.data?.[k])}</p></>);
            return to ? <Link key={k} to={to} className="card p-5 hover:shadow-md">{body}</Link> : <div key={k} className="card p-5">{body}</div>;
          })}
        </div>
      )}
      {can('audit.view') && (
        <section className="card mt-8 p-5">
          <div className="flex items-center justify-between"><h2 className="text-lg">Recent admin activity</h2><Link className="text-sm underline" to="/admin/audit">All audit logs</Link></div>
          <ul className="mt-3 divide-y divide-line text-sm">
            {activity.data?.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span><span className="font-medium text-navy">{authors.data?.get(a.actor_id ?? '')?.full_name ?? 'System'}</span> · {a.action.replace(/[._]/g, ' ')}</span>
                <span className="text-xs">{formatDateTime(a.created_at)}</span>
              </li>
            ))}
            {!activity.data?.length && <li className="py-2">No activity yet.</li>}
          </ul>
        </section>
      )}
    </>
  );
}
