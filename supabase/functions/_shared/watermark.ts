// Watermark renderer. Pure function: original bytes in, derivative bytes out.
// The original is never modified; callers store the result as a separate file.
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';

export type WatermarkMode = 'text' | 'logo' | 'logo_text';
export type WatermarkPosition =
  | 'center' | 'top_left' | 'top_center' | 'top_right' | 'bottom_left' | 'bottom_center' | 'bottom_right';
export type PageSelection = 'all' | 'first' | 'odd' | 'even' | 'custom';
export type WatermarkFont = 'helvetica' | 'helvetica_bold' | 'times' | 'times_bold' | 'courier' | 'courier_bold';

export interface WatermarkOptions {
  mode: WatermarkMode;
  text?: string | null;
  font?: WatermarkFont;
  color?: string;          // #RRGGBB
  opacity?: number;        // 0.02 – 1
  size?: number;           // text: font size in pt; logo: width as % of the page's shorter side * 2
  rotation?: number;       // degrees, counter-clockwise
  position?: WatermarkPosition;
  tiled?: boolean;
  tileGap?: number;        // pt between tiles
  pages?: PageSelection;
  pageList?: string | null; // "1-3,5"
}

export interface WatermarkResult {
  bytes: Uint8Array;
  pageCount: number;
  pagesMarked: number;
}

const FONTS: Record<WatermarkFont, StandardFonts> = {
  helvetica: StandardFonts.Helvetica,
  helvetica_bold: StandardFonts.HelveticaBold,
  times: StandardFonts.TimesRoman,
  times_bold: StandardFonts.TimesRomanBold,
  courier: StandardFonts.Courier,
  courier_bold: StandardFonts.CourierBold,
};

const MARGIN = 36;

export class WatermarkError extends Error {}

export function normalizeOptions(o: WatermarkOptions): Required<WatermarkOptions> & { text: string } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const mode = o.mode ?? 'text';
  const text = (o.text ?? '').trim().slice(0, 120);
  if (mode !== 'logo' && !text) throw new WatermarkError('Watermark text is required');
  const color = /^#[0-9a-f]{6}$/i.test(o.color ?? '') ? o.color! : '#0B1F3A';
  return {
    mode,
    text,
    font: o.font && o.font in FONTS ? o.font : 'helvetica_bold',
    color,
    opacity: clamp(Number(o.opacity ?? 0.15), 0.02, 1),
    size: clamp(Math.round(Number(o.size ?? 48)), 8, 200),
    rotation: clamp(Math.round(Number(o.rotation ?? 45)), -180, 180),
    position: o.position ?? 'center',
    tiled: Boolean(o.tiled),
    tileGap: clamp(Math.round(Number(o.tileGap ?? 180)), 60, 600),
    pages: o.pages ?? 'all',
    pageList: o.pageList ?? null,
  };
}

/** Returns the zero-based page indexes to mark. */
export function selectPages(total: number, sel: PageSelection, list: string | null): number[] {
  const all = Array.from({ length: total }, (_, i) => i);
  switch (sel) {
    case 'first': return total > 0 ? [0] : [];
    case 'odd': return all.filter((i) => i % 2 === 0);   // pages 1,3,5…
    case 'even': return all.filter((i) => i % 2 === 1);  // pages 2,4,6…
    case 'custom': {
      if (!list || !/^[0-9]+(-[0-9]+)?(,[0-9]+(-[0-9]+)?)*$/.test(list)) {
        throw new WatermarkError('Custom page list must look like "1-3,5"');
      }
      const out = new Set<number>();
      for (const part of list.split(',')) {
        const [a, b] = part.split('-').map(Number);
        for (let p = a; p <= (b ?? a); p++) if (p >= 1 && p <= total) out.add(p - 1);
      }
      return [...out].sort((x, y) => x - y);
    }
    default: return all;
  }
}

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Replaces characters the standard (WinAnsi) fonts cannot encode. */
export function encodableText(font: PDFFont, text: string): string {
  return [...text].map((ch) => {
    try { font.encodeText(ch); return ch; } catch { return '?'; }
  }).join('');
}

interface Item { w: number; h: number; dy: number; draw: (x: number, y: number, rot: number) => void; }

/** Origin that makes a box of size w×h, rotated by rot around its origin, centred on (cx, cy). */
function originFor(cx: number, cy: number, w: number, h: number, rotDeg: number) {
  const t = (rotDeg * Math.PI) / 180;
  const ox = (w / 2) * Math.cos(t) - (h / 2) * Math.sin(t);
  const oy = (w / 2) * Math.sin(t) + (h / 2) * Math.cos(t);
  return { x: cx - ox, y: cy - oy };
}

function anchor(pos: WatermarkPosition, W: number, H: number, bw: number, bh: number) {
  const left = MARGIN + bw / 2, right = W - MARGIN - bw / 2, midX = W / 2;
  const top = H - MARGIN - bh / 2, bottom = MARGIN + bh / 2, midY = H / 2;
  switch (pos) {
    case 'top_left': return { cx: left, cy: top };
    case 'top_center': return { cx: midX, cy: top };
    case 'top_right': return { cx: right, cy: top };
    case 'bottom_left': return { cx: left, cy: bottom };
    case 'bottom_center': return { cx: midX, cy: bottom };
    case 'bottom_right': return { cx: right, cy: bottom };
    default: return { cx: midX, cy: midY };
  }
}

function drawGroup(page: PDFPage, items: Item[], cx: number, cy: number, rot: number) {
  const t = (rot * Math.PI) / 180;
  for (const it of items) {
    // item centre offset (0, dy) in the group frame, rotated with the group
    const icx = cx - it.dy * Math.sin(t);
    const icy = cy + it.dy * Math.cos(t);
    const o = originFor(icx, icy, it.w, it.h, rot);
    it.draw(o.x, o.y, rot);
  }
}

export async function applyWatermark(
  pdfBytes: Uint8Array,
  options: WatermarkOptions,
  logo?: { bytes: Uint8Array; mime: string } | null,
): Promise<WatermarkResult> {
  const o = normalizeOptions(options);
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
    if (doc.getPageCount() === 0) throw new Error('document has no pages');
  } catch (err) {
    const msg = String((err as Error).message ?? err);
    throw new WatermarkError(/encrypt/i.test(msg) ? 'Encrypted PDFs cannot be watermarked' : `Invalid PDF: ${msg}`);
  }
  const pages = doc.getPages();
  const targets = selectPages(pages.length, o.pages, o.pageList);

  const font = await doc.embedFont(FONTS[o.font]);
  const text = o.mode === 'logo' ? '' : encodableText(font, o.text);
  let image: PDFImage | null = null;
  if (o.mode !== 'text') {
    if (!logo) throw new WatermarkError('The S&B logo has not been uploaded yet (Platform Settings → Branding)');
    if (logo.mime === 'image/png') image = await doc.embedPng(logo.bytes);
    else if (logo.mime === 'image/jpeg') image = await doc.embedJpg(logo.bytes);
    else throw new WatermarkError('Logo must be PNG or JPEG for PDF watermarking');
  }
  const color = hexToRgb(o.color);

  for (const idx of targets) {
    const page = pages[idx];
    const { width: W, height: H } = page.getSize();
    const items: Item[] = [];
    const textSize = o.size;

    let logoW = 0, logoH = 0;
    if (image) {
      logoW = (Math.min(W, H) * o.size) / 200;
      if (o.mode === 'logo_text') logoW = Math.min(logoW, Math.min(W, H) * 0.4);
      logoH = (logoW * image.height) / image.width;
    }
    const tW = text ? font.widthOfTextAtSize(text, o.mode === 'logo_text' ? Math.max(8, textSize * 0.5) : textSize) : 0;
    const tSize = o.mode === 'logo_text' ? Math.max(8, textSize * 0.5) : textSize;
    const tH = text ? font.heightAtSize(tSize) : 0;
    const gap = image && text ? 6 : 0;
    const groupH = logoH + gap + tH;

    if (image) {
      const img = image;
      items.push({
        w: logoW, h: logoH, dy: groupH / 2 - logoH / 2,
        draw: (x, y, r) => page.drawImage(img, { x, y, width: logoW, height: logoH, rotate: degrees(r), opacity: o.opacity }),
      });
    }
    if (text) {
      items.push({
        w: tW, h: tH, dy: -(groupH / 2 - tH / 2),
        draw: (x, y, r) => page.drawText(text, { x, y, size: tSize, font, color, rotate: degrees(r), opacity: o.opacity }),
      });
    }

    const groupW = Math.max(logoW, tW);
    const t = (o.rotation * Math.PI) / 180;
    const bw = Math.abs(groupW * Math.cos(t)) + Math.abs(groupH * Math.sin(t));
    const bh = Math.abs(groupW * Math.sin(t)) + Math.abs(groupH * Math.cos(t));

    if (o.tiled) {
      const stepX = bw + o.tileGap, stepY = bh + o.tileGap;
      for (let cy = stepY / 2; cy < H + stepY / 2; cy += stepY) {
        for (let cx = stepX / 2; cx < W + stepX / 2; cx += stepX) drawGroup(page, items, cx, cy, o.rotation);
      }
    } else {
      const { cx, cy } = anchor(o.position, W, H, bw, bh);
      drawGroup(page, items, cx, cy, o.rotation);
    }
  }

  doc.setProducer('S&B — PU Affiliate Network watermark engine');
  doc.setModificationDate(new Date());
  const bytes = await doc.save({ useObjectStreams: true });
  return { bytes, pageCount: pages.length, pagesMarked: targets.length };
}

export async function countPdfPages(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPageCount();
}
