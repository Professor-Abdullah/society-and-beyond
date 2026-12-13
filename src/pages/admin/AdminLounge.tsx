import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CornerDownRight, Reply, Search, Send, Trash2 } from 'lucide-react';
import { supabase, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useDebounce } from '@/hooks/data';
import { formatDateTime, pgSafe } from '@/lib/format';
import { Avatar, useAuthors } from '@/components/moderation';
import { EmptyState, ErrorBox, PageHeader, Spinner, useToast } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';

interface Msg { id: string; room_id: string; author_id: string | null; reply_to_id: string | null; body: string; deleted_at: string | null; created_at: string }

/**
 * Admin-only chat. Access to rooms, members, messages and realtime events is enforced by RLS
 * (has_permission('admin_lounge.access') + room membership); hiding the menu item is not the protection.
 */
export default function AdminLounge() {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const rooms = useQuery({
    queryKey: ['admin-rooms'],
    queryFn: async () => (await supabase.from('admin_rooms').select('id, name, description').order('created_at')).data ?? [],
  });
  const [roomId, setRoomId] = useState<string | null>(null);
  const room = rooms.data?.find((r) => r.id === roomId) ?? rooms.data?.[0];

  const unread = useQuery({
    queryKey: ['admin-unread', rooms.data?.length],
    enabled: Boolean(rooms.data?.length && user),
    queryFn: async () => {
      const { data: mem } = await supabase.from('admin_room_members').select('room_id, last_read_at').eq('user_id', user!.id);
      const out: Record<string, number> = {};
      await Promise.all((mem ?? []).map(async (m) => {
        out[m.room_id] = (await supabase.from('admin_messages').select('id', { count: 'exact', head: true }).eq('room_id', m.room_id).gt('created_at', m.last_read_at).neq('author_id', user!.id)).count ?? 0;
      }));
      return out;
    },
  });
  useEffect(() => {
    if (!room || !user) return;
    void supabase.from('admin_room_members').update({ last_read_at: new Date().toISOString() }).eq('room_id', room.id).eq('user_id', user.id)
      .then(() => qc.invalidateQueries({ queryKey: ['admin-unread'] }));
  }, [room, user, qc]);

  return (
    <RequirePermission perm="admin_lounge.access">
      <PageHeader title="Admin Lounge" description="Private channel for the S&B team. Students cannot see these rooms or messages." />
      {rooms.isLoading ? <Spinner /> : !rooms.data?.length ? <EmptyState title="You are not a member of any admin room" /> : (
        <div className="grid gap-4 lg:grid-cols-4">
          <nav className="card h-fit p-2" aria-label="Admin rooms">
            {rooms.data.map((r) => (
              <button key={r.id} onClick={() => setRoomId(r.id)} aria-current={room?.id === r.id}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm ${room?.id === r.id ? 'bg-navy text-white' : 'text-navy hover:bg-surface'}`}>
                {r.name}{(unread.data?.[r.id] ?? 0) > 0 && room?.id !== r.id && <span className="rounded-full bg-red-600 px-1.5 text-[10px] text-white">{unread.data![r.id]}</span>}
              </button>
            ))}
            {can('admin_lounge.manage') && <NewRoom onCreated={() => void rooms.refetch()} />}
          </nav>
          {room && <Room key={room.id} roomId={room.id} name={room.name} />}
        </div>
      )}
    </RequirePermission>
  );
}

function NewRoom({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const create = async () => {
    const name = prompt('Room name');
    if (!name?.trim()) return;
    const { data, error } = await supabase.from('admin_rooms').insert({ name: name.trim(), is_default: true }).select('id').single();
    if (error) return toast('error', friendlyError(error));
    // adds everyone who currently holds admin_lounge.access; future staff join default rooms automatically
    const { error: syncErr } = await supabase.rpc('add_lounge_staff_to_room', { p_room: data.id });
    if (syncErr) return toast('error', friendlyError(syncErr));
    onCreated();
  };
  return <button className="btn-ghost btn-sm mt-2 w-full" onClick={create}>+ New room</button>;
}

function Room({ roomId, name }: { roomId: string; name: string }) {
  const { user, can } = useAuth();
  const toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<unknown>(null);
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [text, setText] = useState('');
  const search = useDebounce(pgSafe(text), 400);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    let q = supabase.from('admin_messages').select('*').eq('room_id', roomId);
    if (search) q = q.textSearch('search_vector', search, { type: 'websearch', config: 'simple' });
    const { data, error } = await q.order('created_at', { ascending: false }).limit(100);
    if (error) setErr(error); else setMsgs(((data ?? []) as Msg[]).reverse());
  }, [roomId, search]);
  useEffect(() => { setLoading(true); void load().finally(() => setLoading(false)); }, [load]);
  useEffect(() => {
    const ch = supabase.channel(`admin-room:${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_messages', filter: `room_id=eq.${roomId}` }, (p) => {
        const m = p.new as Msg;
        setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev.map((x) => (x.id === m.id ? m : x)) : [...prev, m]));
      })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [roomId]);
  useEffect(() => { if (!search) bottom.current?.scrollIntoView({ block: 'end' }); }, [msgs.length, search]);

  const authors = useAuthors(msgs.map((m) => m.author_id));
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    const { data, error } = await supabase.from('admin_messages').insert({ room_id: roomId, body: body.trim(), reply_to_id: replyTo?.id ?? null }).select('*').single();
    if (error) return toast('error', friendlyError(error));
    setMsgs((prev) => (prev.some((x) => x.id === data.id) ? prev : [...prev, data as Msg]));
    setBody(''); setReplyTo(null);
  };
  const del = async (id: string) => {
    if (!confirm('Delete this message?')) return;
    const { error } = await supabase.rpc('delete_admin_message', { p_id: id });
    if (error) toast('error', friendlyError(error)); else void load();
  };
  const byId = new Map(msgs.map((m) => [m.id, m]));

  return (
    <section className="card flex min-h-[60vh] flex-col lg:col-span-3" aria-label={name}>
      <header className="flex flex-col gap-2 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg">{name}</h2>
        <label className="relative sm:w-64"><span className="sr-only">Search messages</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className="input pl-8" type="search" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} /></label>
      </header>
      <div className="max-h-[60vh] flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        <ErrorBox error={err} />
        {loading ? <Spinner /> : msgs.length === 0 ? <EmptyState title="No messages" /> : msgs.map((m) => {
          const a = authors.data?.get(m.author_id ?? '');
          const parent = m.reply_to_id ? byId.get(m.reply_to_id) : null;
          return (
            <div key={m.id} className="group flex gap-3">
              <Avatar a={a} />
              <div className="min-w-0 flex-1">
                <p className="text-xs"><span className="font-semibold text-navy">{a?.full_name ?? 'Admin'}</span> · {a?.role_name} · {formatDateTime(m.created_at)}</p>
                {parent && <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slatetext"><CornerDownRight className="h-3 w-3" aria-hidden /> {parent.deleted_at ? 'deleted message' : parent.body}</p>}
                <p className={`whitespace-pre-line break-words text-sm ${m.deleted_at ? 'italic text-slatetext' : 'text-navy'}`}>{m.deleted_at ? 'Message deleted' : m.body}</p>
                {!m.deleted_at && (
                  <div className="mt-1 flex gap-2 opacity-70 group-hover:opacity-100">
                    <button className="text-xs underline" onClick={() => setReplyTo(m)}><Reply className="inline h-3 w-3" aria-hidden /> Reply</button>
                    {(m.author_id === user?.id || can('admin_lounge.moderate')) && <button className="text-xs text-red-700 underline" onClick={() => del(m.id)}><Trash2 className="inline h-3 w-3" aria-hidden /> Delete</button>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <form onSubmit={send} className="border-t border-line p-3">
        {replyTo && <p className="mb-2 flex items-center justify-between rounded bg-surface px-2 py-1 text-xs">Replying to: {replyTo.body.slice(0, 80)} <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply">×</button></p>}
        <div className="flex gap-2">
          <label className="sr-only" htmlFor="lounge-msg">Message</label>
          <textarea id="lounge-msg" rows={2} maxLength={4000} className="input flex-1" value={body} onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(e); } }} placeholder="Message the team (Enter to send, Shift+Enter for a new line)" />
          <button className="btn-primary" aria-label="Send"><Send className="h-4 w-4" /></button>
        </div>
      </form>
    </section>
  );
}
