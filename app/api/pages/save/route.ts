// app/api/pages/save/route.ts
/**
 * Page Content Save API — lightweight auto-save endpoint for the Folio editor.
 *
 *   GET  /api/pages/save?fileId=X       — fetch a single page with content
 *   POST /api/pages/save                 — body: { fileId, content, wordCount? }
 *
 * Handles both regular fetch() and navigator.sendBeacon() POSTs — the latter
 * ships a Blob, so the body is read as raw text and re-parsed defensively
 * (sendBeacon can drop or truncate on navigation).
 *
 * Only touches `metadata.content`, `metadata.word_count`, and `metadata.last_saved`
 * — no full-row rewrite. Optimized for high-frequency auto-saves.
 *
 * Tenancy is enforced by Postgres RLS on `project_files` (workspace-aware
 * policy added in 20260419). The caller's Clerk session is the source of
 * truth; no identity is read from body/query. Cross-tenant reads/writes
 * are blocked by the database, not by application logic.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

import * as cheerio from 'cheerio';

// ── GET — fetch single page ───────────────────────────────────────

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const fileId = request.nextUrl.searchParams.get('fileId');
  if (!fileId) {
    return NextResponse.json({ error: 'fileId required' }, { status: 400 });
  }

  const { data: file, error } = await supabaseRLS
    .from('project_files')
    .select('id, project_id, created_by, name, type, metadata, pinned, created_at, updated_at')
    .eq('id', fileId)
    .eq('type', 'page')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!file) {
    return NextResponse.json({ error: 'Page not found' }, { status: 404 });
  }

  return NextResponse.json({ file });
}

// ── POST — save page content ──────────────────────────────────────

function extractBacklinks(html: string) {
  const links: any[] = [];
  try {
    const $ = cheerio.load(html);

    // resource-links
    $('[data-block-type="resource-link"]').each((_, el) => {
      const blockId = $(el).attr('data-block-id');
      const navTargetRaw = $(el).attr('data-nav-target');
      if (navTargetRaw) {
        try {
          const nav = JSON.parse(navTargetRaw);
          if (nav.itemId && nav.type) {
            links.push({
              resource_id: nav.itemId,
              resource_type: nav.type,
              resource_name: nav.name || 'Unknown',
              block_id: blockId || null,
              block_type: 'resource-link'
            });
          }
        } catch (e) {}
      }
    });

    // ontology objects
    $('[data-block-type^="object-"]').each((_, el) => {
      const blockId = $(el).attr('data-block-id');
      const type = $(el).attr('data-block-type');
      const settingsRaw = $(el).attr('data-block-settings');
      if (settingsRaw && type) {
        try {
          const settings = JSON.parse(settingsRaw);
          if (settings.objectId) {
            links.push({
              resource_id: settings.objectId,
              resource_type: 'object',
              resource_name: settings.objectName || 'Unknown Object',
              block_id: blockId || null,
              block_type: type
            });
          }
        } catch (e) {}
      }
    });
  } catch (e) {
    console.error('Error parsing html for backlinks:', e);
  }
  return links;
}

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  // Parse body defensively — sendBeacon may ship a Blob with text content.
  let body: any;
  try {
    const rawText = await request.text();
    if (!rawText || !rawText.trim()) {
      return NextResponse.json({ error: 'Empty request body' }, { status: 400 });
    }
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 });
  }

  const { fileId, content, wordCount } = body;

  if (!fileId) {
    return NextResponse.json({ error: 'fileId is required' }, { status: 400 });
  }
  if (typeof content !== 'string') {
    return NextResponse.json({ error: 'content must be a string' }, { status: 400 });
  }

  // Fetch the existing row so we can merge metadata without clobbering siblings.
  // RLS limits this to pages in workspaces the caller belongs to, so a 404 here
  // equally means "no such page" or "not yours" — we don't distinguish.
  const { data: file, error: fetchErr } = await supabaseRLS
    .from('project_files')
    .select('id, type, metadata, workspace_id')
    .eq('id', fileId)
    .maybeSingle();

  if (fetchErr) {
    return NextResponse.json({ error: fetchErr.message }, { status: 500 });
  }
  if (!file) {
    return NextResponse.json({ error: 'Page not found' }, { status: 404 });
  }
  if (file.type !== 'page') {
    return NextResponse.json({ error: 'Resource is not a page' }, { status: 400 });
  }

  const existingMetadata = (file.metadata as Record<string, any>) || {};
  const updatedMetadata = {
    ...existingMetadata,
    content,
    word_count: wordCount ?? content.split(/\s+/).filter(Boolean).length,
    last_saved: new Date().toISOString(),
  };

  // RLS's WITH CHECK clause blocks updates to rows in other workspaces —
  // no manual ownership check needed here.
  const { error: updateErr } = await supabaseRLS
    .from('project_files')
    .update({
      metadata: updatedMetadata,
      updated_at: new Date().toISOString(),
    })
    .eq('id', fileId);

  if (updateErr) {
    console.error('[Pages/Save] Update error:', updateErr);
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  // ── Sync Backlinks ──
  const extractedLinks = extractBacklinks(content);
  
  // 1. Delete old backlinks for this page
  const { error: delErr } = await supabaseRLS
    .from('page_backlinks')
    .delete()
    .eq('page_file_id', fileId);
    
  if (delErr) {
    console.error('[Pages/Save] Error deleting old backlinks:', delErr);
  }

  // 2. Insert new ones
  if (extractedLinks.length > 0 && !delErr) {
    // Deduplicate by resource_id + block_type to satisfy the UNIQUE constraint
    const uniqueLinksMap = new Map<string, any>();
    for (const link of extractedLinks) {
      const key = `${link.resource_id}::${link.block_type}`;
      if (!uniqueLinksMap.has(key)) {
        uniqueLinksMap.set(key, link);
      }
    }
    const uniqueLinks = Array.from(uniqueLinksMap.values());

    const rowsToInsert = uniqueLinks.map(link => ({
      page_file_id: fileId,
      workspace_id: file.workspace_id,
      ...link
    }));

    const { error: insErr } = await supabaseRLS
      .from('page_backlinks')
      .insert(rowsToInsert);
      
    if (insErr) {
      console.error('[Pages/Save] Error inserting backlinks:', insErr);
    }
  }

  return NextResponse.json({
    ok: true,
    updatedAt: new Date().toISOString(),
    linksExtracted: extractedLinks.length,
  });
}
