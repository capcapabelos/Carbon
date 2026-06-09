// app/api/pages/export/route.ts
//
// POST /api/pages/export — convert a folio (notepad) to PDF or DOCX.
//
// Body (ExportPayload): { fileId, name, format: 'pdf'|'docx', html, captures }
//   - html      : the live editor HTML (preferred; captures unsaved edits).
//                 Falls back to the saved metadata.content if absent.
//   - captures  : PNG data URLs of visual blocks (math/mermaid/chart) keyed by
//                 data-block-id, rasterized client-side via html2canvas.
//
// The HTML is parsed into a format-neutral IR (parseFolioHtml), remote images
// are inlined, then rendered with pdfmake (PDF) or docx (DOCX). The generated
// file is streamed back as an attachment. Synchronous — the "Queued → Finished"
// modal wraps this single request. Tenancy is enforced by RLS on project_files.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { parseFolioHtml } from '@/lib/pages/export/parseFolio';
import { resolveRemoteImages } from '@/lib/pages/export/resolveImages';
import { renderPdf } from '@/lib/pages/export/renderPdf';
import { renderDocx } from '@/lib/pages/export/renderDocx';
import type { ExportPayload } from '@/lib/pages/export/types';

export const runtime = 'nodejs';
export const maxDuration = 120;

function safeFileName(name: string, ext: string): string {
  const base = (name || 'document').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'document';
  return `${base}.${ext}`;
}

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: ExportPayload;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { fileId, format } = body;
  if (!fileId) return NextResponse.json({ error: 'fileId is required' }, { status: 400 });
  if (format !== 'pdf' && format !== 'docx') return NextResponse.json({ error: 'format must be pdf or docx' }, { status: 400 });

  // Load the page row (RLS-scoped) — for the name fallback + saved content.
  const { data: file, error } = await supabaseRLS
    .from('project_files')
    .select('id, type, name, metadata')
    .eq('id', fileId)
    .eq('type', 'page')
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!file) return NextResponse.json({ error: 'Page not found' }, { status: 404 });

  const name = body.name || file.name || 'Untitled';
  const html = typeof body.html === 'string' && body.html.trim()
    ? body.html
    : ((file.metadata as any)?.content || '');

  const captures = body.captures || {};

  try {
    const blocks = parseFolioHtml(html);
    await resolveRemoteImages(blocks);

    if (format === 'pdf') {
      const buf = await renderPdf(name, blocks, captures);
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${safeFileName(name, 'pdf')}"`,
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
        },
      });
    }

    const buf = await renderDocx(name, blocks, captures);
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${safeFileName(name, 'docx')}"`,
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (e: any) {
    console.error('[pages/export] render failed:', e);
    return NextResponse.json({ error: e?.message || 'Export failed' }, { status: 500 });
  }
}
