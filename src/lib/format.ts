export function formatBytes(n: number | null | undefined): string {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

const dateFmt = new Intl.DateTimeFormat('en-PK', { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('en-PK', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const formatDate = (s: string | null | undefined) => (s ? dateFmt.format(new Date(s)) : '—');
export const formatDateTime = (s: string | null | undefined) => (s ? dateTimeFmt.format(new Date(s)) : '—');

export function timeAgo(s: string): string {
  const diff = (Date.now() - new Date(s).getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)} d ago`;
  return formatDate(s);
}

export const compact = (n: number | null | undefined) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n ?? 0);

export const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** Escapes characters PostgREST treats specially inside or()/ilike filters. */
export const pgSafe = (s: string) => s.replace(/[%,()*\\]/g, ' ').trim().slice(0, 100);

/** Only allow navigation to internal paths or https URLs. */
export const safeExternalUrl = (u: string | null | undefined) => (u && /^https:\/\//i.test(u) ? u : null);
