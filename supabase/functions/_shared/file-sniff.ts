// Content-based file type detection. The browser-supplied MIME type is never trusted.

export interface SniffResult { mime: string; format: string; }

const ascii = (b: Uint8Array, start: number, len: number) =>
  String.fromCharCode(...b.subarray(start, start + len));

function zipContains(b: Uint8Array, needle: string): boolean {
  // Office Open XML packages list their part names in plain ASCII inside the ZIP directory.
  const n = new TextEncoder().encode(needle);
  outer: for (let i = 0; i <= b.length - n.length; i++) {
    for (let j = 0; j < n.length; j++) if (b[i + j] !== n[j]) continue outer;
    return true;
  }
  return false;
}

export function sniffFile(b: Uint8Array): SniffResult | null {
  if (b.length < 8) return null;
  if (ascii(b, 0, 5) === '%PDF-') return { mime: 'application/pdf', format: 'PDF' };
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return { mime: 'image/png', format: 'PNG' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', format: 'JPG' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { mime: 'image/webp', format: 'WEBP' };
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    if (zipContains(b, 'word/')) return { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', format: 'DOCX' };
    if (zipContains(b, 'ppt/')) return { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', format: 'PPTX' };
    if (zipContains(b, 'xl/')) return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', format: 'XLSX' };
    return { mime: 'application/zip', format: 'ZIP' };
  }
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) {
    return { mime: 'application/msword', format: 'DOC/PPT' };   // legacy OLE container
  }
  // plain text: no NUL bytes in the first 4 KB and valid UTF-8
  const head = b.subarray(0, 4096);
  if (!head.includes(0)) {
    try { new TextDecoder('utf-8', { fatal: true }).decode(head); return { mime: 'text/plain', format: 'TXT' }; } catch { /* binary */ }
  }
  return null;
}

/** Hex SHA-256 using Web Crypto (available in Deno and Node 20+). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export const EXTENSION: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'text/plain': 'txt',
};
