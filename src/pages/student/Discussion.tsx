import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag, MessageSquareReply, MoreHorizontal, Search, Send } from 'lucide-react';
import { supabase, friendlyError } from '@/lib/supabase';
import { useAuth } from '@/context/AuthContext';
import { useDebounce } from '@/hooks/data';
import { DISCUSSION_TOPICS } from '@/lib/types';
import { pgSafe, timeAgo } from '@/lib/format';
import { Avatar, ModerateModal, useAuthors, type AuthorInfo, type ModAction } from '@/components/moderation';
import { EmptyState, ErrorBox, Modal, Spinner, useToast } from '@/components/ui';

interface Room { id: string; name: string; slug: string; description: string | null; is_locked: boolean }
interface Message { id: string; room_id: string; author_id: string | null; topic: string; body: string; reply_count: number; created_at: string; edited_at: string | null; deleted_at: string | null }
interface Reply { id: string; message_id: string; author_id: string | null; body: string; created_at: string; deleted_at: string | null }

const PAGE = 30;

export default function DiscussionPage() {
  const { user, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();

  const rooms = useQuery({
    queryKey: ['discussion-rooms'],
    queryFn: async () => (await supabase.from('discussion_rooms').select('id, name, slug, description, is_locked').eq('is_active', true).order('sort_order')).data as Room[] ?? [],
  });
  const room = rooms.data?.find((r) => r.slug === params.get('room')) ?? rooms.data?.[0];

  const status = useQuery({
    queryKey: ['my-discussion-status', user?.id],
    queryFn: async () => {
      const [p, m] = await Promise.all([
        supabase.from('profiles').select('discussion_restricted, status').eq('id', user!.id).maybeSingle(),
        supabase.from('user_mutes').select('expires_at, reason').eq('user_id', user!.id).is('lifted_at', null).order('created_at', { ascending: false }).limit(5),
      ]);
      const now = Date.now();
      const mute = (m.data ?? []).find((x) => !x.expires_at || new Date(x.expires_at).getTime() > now);
      return { restricted: Boolean(p.data?.discussion_restricted) || p.data?.status !== 'active', mute };
    },
  });

  // unread indicators: messages newer than my last visit per room
  const unread = useQuery({
    queryKey: ['discussion-unread', user?.id, rooms.data?.length],
    enabled: Boolean(rooms.data?.length),
    queryFn: async () => {
      const { data: reads } = await supabase.from('discussion_reads').select('room_id, last_read_at').eq('user_id', user!.id);
      const map = new Map((reads ?? []).map((r) => [r.room_id, r.last_read_at as string]));
      const out: Record<string, number> = {};
      await Promise.all(rooms.data!.map(async (r) => {
        let q = supabase.from('discussion_messages').select('id', { count: 'exact', head: true }).eq('room_id', r.id).is('deleted_at', null).neq('author_id', user!.id);
        const last = map.get(r.id);
        if (last) q = q.gt('created_at', last);
        out[r.id] = (await q).count ?? 0;
      }));
      return out;
    },
  });

  useEffect(() => {
    if (!room || !user) return;
    void supabase.from('discussion_reads').upsert({ user_id: user.id, room_id: room.id, last_read_at: new Date().toISOString() })
      .then(() => qc.invalidateQueries({ queryKey: ['discussion-unread'] }));
  }, [room, user, qc]);

  return (
    <div className="container-page py-8">
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl sm:text-3xl">Open Academic Discussion</h1>
        <p className="text-sm">Ask academic questions, request missing notes or papers, and share subject guidance. Please follow the <Link className="underline" to="/guidelines">discussion guidelines</Link>.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-4">
        <nav aria-label="Discussion rooms" className="card h-fit p-2 lg:sticky lg:top-20">
          <ul className="flex gap-1 overflow-x-auto lg:flex-col">
            {rooms.data?.map((r) => (
              <li key={r.id}>
                <button onClick={() => setParams({ room: r.slug })} aria-current={room?.id === r.id}
                  className={`flex w-full items-center justify-between gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm ${room?.id === r.id ? 'bg-navy text-white' : 'text-navy hover:bg-surface'}`}>
                  <span className="truncate">{r.name}</span>
                  {(unread.data?.[r.id] ?? 0) > 0 && room?.id !== r.id && <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-semibold text-white">{unread.data![r.id]}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section className="lg:col-span-3">
          {rooms.isLoading ? <Spinner /> : !room ? <EmptyState title="No discussion rooms are open" /> :
            <RoomView key={room.id} room={room} canModerate={can('discussion.moderate')} status={status.data} focusMessage={params.get('message')} />}
        </section>
      </div>
    </div>
  );
}

function RoomView({ room, canModerate, status, focusMessage }: {
  room: Room; canModerate: boolean; status?: { restricted: boolean; mute?: { expires_at: string | null; reason: string } }; focusMessage: string | null;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<unknown>(null);
  const [searchText, setSearchText] = useState('');
  const search = useDebounce(pgSafe(searchText), 400);
  const [openThread, setOpenThread] = useState<string | null>(focusMessage);

  const load = useCallback(async (before?: string) => {
    let q = supabase.from('discussion_messages').select('*').eq('room_id', room.id);
    if (!canModerate) q = q.is('deleted_at', null);
    if (search) q = q.textSearch('search_vector', search, { type: 'websearch', config: 'simple' });
    if (before) q = q.lt('created_at', before);
    const { data, error } = await q.order('created_at', { ascending: false }).limit(PAGE);
    if (error) { setErr(error); return; }
    setHasMore((data ?? []).length === PAGE);
    setMessages((prev) => (before ? [...prev, ...(data as Message[])] : (data as Message[])));
  }, [room.id, search, canModerate]);

  useEffect(() => { setLoading(true); void load().finally(() => setLoading(false)); }, [load]);

  // Realtime: new / updated messages in this room (RLS-filtered on the server).
  useEffect(() => {
    const ch = supabase.channel(`room:${room.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'discussion_messages', filter: `room_id=eq.${room.id}` }, (p) => {
        const m = p.new as Message;
        if (search) return;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [m, ...prev]));
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'discussion_messages', filter: `room_id=eq.${room.id}` }, (p) => {
        const m = p.new as Message;
        setMessages((prev) => prev.map((x) => (x.id === m.id ? m : x)).filter((x) => canModerate || !x.deleted_at));
      })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [room.id, search, canModerate]);

  const authors = useAuthors(messages.map((m) => m.author_id));
  const blocked = status?.restricted || Boolean(status?.mute);

  return (
    <div className="card flex flex-col">
      <header className="flex flex-col gap-2 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
        <div><h2 className="text-lg">{room.name}</h2>{room.description && <p className="text-xs">{room.description}</p>}</div>
        <label className="relative sm:w-64">
          <span className="sr-only">Search this room</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input type="search" className="input pl-8" placeholder="Search messages" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
        </label>
      </header>

      <div className="border-b border-line p-4">
        {room.is_locked && !canModerate ? <p className="text-sm">This room is locked for new posts.</p> :
          blocked ? (
            <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {status?.mute ? <>You are muted{status.mute.expires_at ? ` until ${new Date(status.mute.expires_at).toLocaleString()}` : ''}. Reason: {status.mute.reason}. You can still read discussions.</>
                : 'Your posting access is restricted. You can still read discussions.'}
            </p>
          ) : <Composer roomId={room.id} onPosted={(m) => setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [m, ...prev]))} />}
      </div>

      <div aria-live="polite" className="divide-y divide-line">
        <ErrorBox error={err} />
        {loading ? <Spinner /> : messages.length === 0 ? <div className="p-6"><EmptyState title={search ? 'No messages match your search' : 'No posts yet. Ask the first question.'} /></div> :
          messages.map((m) => (
            <MessageItem key={m.id} m={m} author={authors.data?.get(m.author_id ?? '')} mine={m.author_id === user?.id}
              canModerate={canModerate} canReply={!blocked} open={openThread === m.id} onToggle={() => setOpenThread(openThread === m.id ? null : m.id)}
              onChanged={() => load()} toast={toast} />
          ))}
        {hasMore && <div className="p-4 text-center"><button className="btn-secondary" onClick={() => load(messages[messages.length - 1]?.created_at)}>Load older messages</button></div>}
      </div>
    </div>
  );
}

function Composer({ roomId, onPosted }: { roomId: string; onPosted: (m: Message) => void }) {
  const [body, setBody] = useState('');
  const [topic, setTopic] = useState('question');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (text.length < 2) return;
    setBusy(true); setErr(null);
    const { data, error } = await supabase.from('discussion_messages').insert({ room_id: roomId, topic, body: text }).select('*').single();
    setBusy(false);
    if (error) return setErr(friendlyError(error));
    setBody(''); onPosted(data as Message);
  };
  return (
    <form onSubmit={send} className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="topic">Topic</label>
        <select id="topic" className="input sm:w-56" value={topic} onChange={(e) => setTopic(e.target.value)}>
          {Object.entries(DISCUSSION_TOPICS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="sr-only" htmlFor="msg">Your message</label>
        <textarea id="msg" className="input min-h-[2.5rem] flex-1" rows={2} maxLength={2000} placeholder="Ask an academic question or request a resource…" value={body}
          onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send(e); }} />
        <button className="btn-primary" disabled={busy || body.trim().length < 2}><Send className="h-4 w-4" aria-hidden /> Post</button>
      </div>
      <ErrorBox error={err} />
    </form>
  );
}

function MessageItem({ m, author, mine, canModerate, canReply, open, onToggle, onChanged, toast }: {
  m: Message; author?: AuthorInfo; mine: boolean;
  canModerate: boolean; canReply: boolean; open: boolean; onToggle: () => void; onChanged: () => void; toast: ReturnType<typeof useToast>;
}) {
  const [menu, setMenu] = useState(false);
  const [mod, setMod] = useState<ModAction | null>(null);
  const [report, setReport] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (open) ref.current?.scrollIntoView({ block: 'nearest' }); }, [open]);

  return (
    <article ref={ref} className={`p-4 ${m.deleted_at ? 'bg-red-50/60' : ''}`}>
      <div className="flex items-start gap-3">
        <Avatar a={author} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 text-xs">
            <span className="font-semibold text-navy">{author?.full_name || 'Student'}</span>
            {author?.role_name && author.role_name !== 'Student' && <span className="badge bg-navy text-white">{author.role_name}</span>}
            <span className="badge bg-surface text-navy">{DISCUSSION_TOPICS[m.topic] ?? m.topic}</span>
            <time dateTime={m.created_at}>{timeAgo(m.created_at)}</time>
            {m.edited_at && <span>(edited)</span>}
            {m.deleted_at && <span className="font-medium text-red-700">Deleted by moderator</span>}
          </div>
          <p className="mt-1 whitespace-pre-line break-words text-sm text-navy">{m.body}</p>
          <div className="mt-2 flex items-center gap-2">
            <button className="btn-ghost btn-sm" onClick={onToggle} aria-expanded={open}><MessageSquareReply className="h-4 w-4" aria-hidden /> {m.reply_count} {m.reply_count === 1 ? 'reply' : 'replies'}</button>
            {!mine && !m.deleted_at && <button className="btn-ghost btn-sm" onClick={() => setReport(true)}><Flag className="h-3.5 w-3.5" aria-hidden /> Report</button>}
            {canModerate && !mine && (
              <div className="relative">
                <button className="btn-ghost btn-sm" onClick={() => setMenu(!menu)} aria-label="Moderation actions" aria-expanded={menu}><MoreHorizontal className="h-4 w-4" /></button>
                {menu && (
                  <div className="card absolute left-0 z-10 mt-1 w-44 p-1 text-sm" role="menu">
                    {(['delete_message', 'warn', 'mute', 'restrict'] as ModAction[]).filter((a) => a !== 'delete_message' || !m.deleted_at).map((a) => (
                      <button key={a} role="menuitem" className="block w-full rounded px-3 py-1.5 text-left capitalize hover:bg-surface" onClick={() => { setMod(a); setMenu(false); }}>{a.replace('_', ' ')}</button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          {open && <Thread messageId={m.id} canReply={canReply && !m.deleted_at} canModerate={canModerate} onChanged={onChanged} />}
        </div>
      </div>
      {mod && <ModerateModal open onClose={() => setMod(null)} action={mod} userId={m.author_id} messageId={mod === 'delete_message' ? m.id : null}
        onDone={() => { toast('success', 'Moderation action recorded'); onChanged(); }} />}
      <ReportModal open={report} onClose={() => setReport(false)} messageId={m.id} onDone={() => toast('success', 'Report sent to moderators')} />
    </article>
  );
}

function Thread({ messageId, canReply, canModerate, onChanged }: { messageId: string; canReply: boolean; canModerate: boolean; onChanged: () => void }) {
  const toast = useToast();
  const { data, refetch, isLoading } = useQuery({
    queryKey: ['replies', messageId],
    queryFn: async () => {
      let q = supabase.from('discussion_replies').select('*').eq('message_id', messageId);
      if (!canModerate) q = q.is('deleted_at', null);
      return ((await q.order('created_at').limit(200)).data ?? []) as Reply[];
    },
  });
  useEffect(() => {
    const ch = supabase.channel(`replies:${messageId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'discussion_replies', filter: `message_id=eq.${messageId}` }, () => { void refetch(); })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [messageId, refetch]);
  const authors = useAuthors(useMemo(() => (data ?? []).map((r) => r.author_id), [data]));
  const [body, setBody] = useState('');
  const [mod, setMod] = useState<Reply | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    const { error } = await supabase.from('discussion_replies').insert({ message_id: messageId, body: body.trim() });
    if (error) return toast('error', friendlyError(error));
    setBody(''); void refetch(); onChanged();
  };
  return (
    <div className="mt-3 space-y-3 border-l-2 border-line pl-4">
      {isLoading ? <Spinner /> : data?.map((r) => {
        const a = authors.data?.get(r.author_id ?? '');
        return (
          <div key={r.id} className={`flex gap-2 ${r.deleted_at ? 'opacity-60' : ''}`}>
            <Avatar a={a} size={6} />
            <div className="min-w-0 flex-1 text-sm">
              <p className="text-xs"><span className="font-semibold text-navy">{a?.full_name || 'Student'}</span>{a?.role_name && a.role_name !== 'Student' && <span className="badge ml-1 bg-navy text-white">{a.role_name}</span>} · {timeAgo(r.created_at)}{r.deleted_at && ' · deleted'}</p>
              <p className="whitespace-pre-line break-words text-navy">{r.body}</p>
              <div className="flex gap-2">
                {!r.deleted_at && <button className="text-xs underline" onClick={() => setReport(r.id)}>Report</button>}
                {canModerate && !r.deleted_at && <button className="text-xs text-red-700 underline" onClick={() => setMod(r)}>Delete</button>}
              </div>
            </div>
          </div>
        );
      })}
      {canReply && (
        <form onSubmit={send} className="flex gap-2">
          <label className="sr-only" htmlFor={`reply-${messageId}`}>Write a reply</label>
          <input id={`reply-${messageId}`} className="input" maxLength={2000} placeholder="Write a helpful reply…" value={body} onChange={(e) => setBody(e.target.value)} />
          <button className="btn-secondary">Reply</button>
        </form>
      )}
      {mod && <ModerateModal open onClose={() => setMod(null)} action="delete_reply" userId={mod.author_id} replyId={mod.id} onDone={() => { void refetch(); }} />}
      <ReportModal open={Boolean(report)} onClose={() => setReport(null)} replyId={report} onDone={() => toast('success', 'Report sent to moderators')} />
    </div>
  );
}

const REPORT_REASONS: Record<string, string> = {
  off_topic: 'Off-topic / not academic', spam: 'Spam', abusive: 'Abusive or harassing', misinformation: 'Incorrect information', privacy: 'Shares personal information', other: 'Other',
};

function ReportModal({ open, onClose, messageId, replyId, onDone }: { open: boolean; onClose: () => void; messageId?: string | null; replyId?: string | null; onDone: () => void }) {
  const [reason, setReason] = useState('off_topic');
  const [details, setDetails] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    const { error } = await supabase.from('message_reports').insert({ message_id: messageId ?? null, reply_id: replyId ?? null, reason, details: details.trim() || null });
    if (error) return setErr(error.code === '23505' ? 'You have already reported this.' : friendlyError(error));
    setDetails(''); onClose(); onDone();
  };
  return (
    <Modal open={open} onClose={onClose} title="Report to moderators">
      <form onSubmit={submit} className="space-y-3">
        <select className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          {Object.entries(REPORT_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <textarea className="input" aria-label="Details" rows={3} maxLength={1000} placeholder="Details (optional)" value={details} onChange={(e) => setDetails(e.target.value)} />
        <ErrorBox error={err} />
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary">Send report</button></div>
      </form>
    </Modal>
  );
}
