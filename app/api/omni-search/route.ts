// ═══════════════════════════════════════════════════════════════════
// app/api/omni-search/route.ts — Unified workspace search
//
// GET /api/omni-search?userId=xxx&q=term&limit=8
//
// Searches across:
//   - object_types (name ILIKE)
//   - objects (name ILIKE, cross-type, with type name/color)
//   - project_files (name ILIKE, excludes trashed)
//   - page content (metadata->>'content' ILIKE, type=page)
//
// Returns: { objectTypes[], objects[], files[], pages[] }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { KEEP_NON_INTERMEDIATE_FILES_OR } from '@/lib/datasets/intermediate';

// ── Helpers ───────────────────────────────────────────────────────

/**
 * Strip HTML tags from a string, collapse whitespace, and trim.
 * Used to convert raw Folio editor HTML into searchable plain text
 * for snippet generation. Intentionally simple — no DOM parser
 * needed for snippet extraction.
 */
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')       // tags → space
    .replace(/&nbsp;/gi, ' ')       // non-breaking spaces
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')           // collapse whitespace
    .trim();
}

/**
 * Extract a contextual snippet (~120 chars) around the first
 * occurrence of `term` in `plainText`. Returns null if the term
 * is not found. The snippet is prefixed/suffixed with "…" when
 * truncated.
 */
function extractSnippet(plainText: string, term: string, maxLen = 120): string | null {
  const lower = plainText.toLowerCase();
  const idx = lower.indexOf(term.toLowerCase());
  if (idx === -1) return null;

  // Centre the window around the match
  const half = Math.floor((maxLen - term.length) / 2);
  let start = Math.max(0, idx - half);
  let end = Math.min(plainText.length, idx + term.length + half);

  // Snap to word boundaries (don't cut mid-word)
  if (start > 0) {
    const spaceIdx = plainText.indexOf(' ', start);
    if (spaceIdx !== -1 && spaceIdx < idx) start = spaceIdx + 1;
  }
  if (end < plainText.length) {
    const spaceIdx = plainText.lastIndexOf(' ', end);
    if (spaceIdx > idx + term.length) end = spaceIdx;
  }

  let snippet = plainText.slice(start, end);
  if (start > 0) snippet = '…' + snippet;
  if (end < plainText.length) snippet = snippet + '…';

  return snippet;
}

// ── GET handler ───────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim();
  const limit = Math.min(parseInt(searchParams.get('limit') || '8', 10), 20);

  if (!q || q.length < 2) {
    return NextResponse.json({ objectTypes: [], objects: [], files: [], pages: [] });
  }

  const pattern = `%${q}%`;

  try {
    // Run all 4 queries in parallel. The RLS client scopes every query to the
    // caller's WORKSPACE (not just rows they created), so search spans every
    // item in the workspace — mirrors /api/projects?scope=search.
    const [typesRes, objectsRes, filesRes, pagesRes] = await Promise.all([
      // 1. Object types
      supabaseRLS
        .from('object_types')
        .select('id, name, plural_name, color, icon, status')
        .neq('status', 'archived')
        .ilike('name', pattern)
        .order('name')
        .limit(limit),

      // 2. Objects (with type info via join)
      supabaseRLS
        .from('objects')
        .select('id, name, object_type_id, properties, object_types!inner(name, color, icon)')
        .neq('status', 'archived')
        .ilike('name', pattern)
        .order('name')
        .limit(limit),

      // 3. Project files (title match) — intermediate datasets hidden
      supabaseRLS
        .from('project_files')
        .select('id, name, type, project_id, parent_id, source_id, metadata, url')
        .eq('trash_status', 'active')
        .ilike('name', pattern)
        .or(KEEP_NON_INTERMEDIATE_FILES_OR)
        .order('name')
        .limit(limit),

      // 4. Pages — content body search (notepad-aware search)
      // Searches inside metadata->>'content' for pages whose body
      // mentions the search term. Ordered by updated_at DESC so the
      // most recently edited pages surface first.
      supabaseRLS
        .from('project_files')
        .select('id, name, type, project_id, parent_id, metadata, url, updated_at')
        .eq('trash_status', 'active')
        .eq('type', 'page')
        .ilike('metadata->>content', pattern)
        .order('updated_at', { ascending: false })
        .limit(limit),
    ]);

    // Map object types
    const objectTypes = (typesRes.data || []).map((t: any) => ({
      id: t.id,
      name: t.name,
      pluralName: t.plural_name,
      color: t.color || '#2d72d2',
      icon: t.icon,
      status: t.status,
    }));

    // Map objects with type name/color/icon from join
    const objects = (objectsRes.data || []).map((o: any) => {
      const ot = o.object_types;
      return {
        id: o.id,
        name: o.name,
        objectTypeId: o.object_type_id,
        objectTypeName: ot?.name || '',
        objectTypeColor: ot?.color || '#2d72d2',
        objectTypeIcon: ot?.icon || 'cube',
      };
    });

    // Map files (title matches)
    const files = (filesRes.data || []).map((f: any) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      projectId: f.project_id,
      parentId: f.parent_id,
      sourceId: f.source_id || null,
      url: f.url,
      metadata: f.metadata || null,
    }));

    // ── Notepad content matches ───────────────────────────────────
    // Deduplicate: if a page already appeared in the `files` results
    // (matched by title), don't show it again in the pages section.
    const titleMatchedIds = new Set(
      files
        .filter((f: any) => f.type === 'page')
        .map((f: any) => f.id),
    );

    const pages = (pagesRes.data || [])
      .filter((p: any) => !titleMatchedIds.has(p.id))
      .map((p: any) => {
        const rawContent = p.metadata?.content || '';
        const plainText = stripHtml(rawContent);
        const snippet = extractSnippet(plainText, q) || plainText.slice(0, 120) + (plainText.length > 120 ? '…' : '');

        return {
          id: p.id,
          name: p.name,
          projectId: p.project_id,
          parentId: p.parent_id,
          url: p.url,
          snippet,
          metadata: p.metadata ? { ...p.metadata, content: undefined } : null,
        };
      });

    return NextResponse.json({ objectTypes, objects, files, pages });
  } catch (err: any) {
    console.error('[OmniSearch API] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
  });
}
