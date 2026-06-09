// lib/pages/export/resolveImages.ts
//
// pdfmake and docx can only embed images they have the bytes for. Inline
// folio images may be remote URLs (Supabase storage, the web). Walk the IR,
// fetch each remote image once, and rewrite its src to a data URL. Failures
// are left as-is (the renderers fall back to alt text). Size-capped so a huge
// asset can't blow up the export.

import type { ExportBlock } from './types';

const MAX_BYTES = 8 * 1024 * 1024; // 8MB per image

function* imageBlocks(blocks: ExportBlock[]): Generator<Extract<ExportBlock, { type: 'image' }>> {
  for (const b of blocks) {
    if (b.type === 'image') yield b;
    else if (b.type === 'quote' || b.type === 'callout' || b.type === 'toggle') yield* imageBlocks(b.blocks);
    else if (b.type === 'columns') for (const col of b.columns) yield* imageBlocks(col);
    else if (b.type === 'table') for (const row of b.rows) for (const cell of row) yield* imageBlocks(cell.blocks);
  }
}

async function fetchAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || 'image/png').split(';')[0].trim();
    // Only PNG/JPEG embed cleanly in both pdfkit and docx; skip others.
    if (!/^image\/(png|jpe?g)$/i.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Rewrite every remote image src in the IR to an inline data URL (in place). */
export async function resolveRemoteImages(blocks: ExportBlock[]): Promise<void> {
  const targets = [...imageBlocks(blocks)].filter((b) => /^https?:\/\//i.test(b.src));
  const seen = new Map<string, Promise<string | null>>();
  await Promise.all(targets.map(async (b) => {
    let p = seen.get(b.src);
    if (!p) { p = fetchAsDataUrl(b.src); seen.set(b.src, p); }
    const data = await p;
    if (data) b.src = data;
  }));
}
