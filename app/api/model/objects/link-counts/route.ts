// app/api/model/objects/link-counts/route.ts
// ═══════════════════════════════════════════════════════════════════
// Batch per-object link counts — for the Map histogram's "Link count"
// measure. One round-trip: given a set of object ids, returns how many
// object_links are incident to each (source OR target). RLS scopes to the
// workspace (handler wrapped in withRLSContext so the Clerk JWT resolves
// eagerly — see supabase-rls.ts). The .in() filter is chunked to keep
// PostgREST URLs bounded; link rows are deduped by id so a cross-chunk
// link is counted once.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const CHUNK = 150;
const MAX_IDS = 5000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Only valid UUIDs reach the filter — defensive against malformed input and
  // PostgREST .or() string injection (the list is interpolated raw).
  const raw: string[] = Array.isArray(body?.objectIds)
    ? body.objectIds.filter((x: any) => typeof x === 'string' && UUID_RE.test(x))
    : [];
  if (raw.length === 0) return NextResponse.json({ counts: {} });

  const idSet = new Set(raw.slice(0, MAX_IDS));
  const safeIds = [...idSet];

  const counts: Record<string, number> = {};
  for (const id of safeIds) counts[id] = 0;

  const seenLinks = new Set<string>();
  for (let i = 0; i < safeIds.length; i += CHUNK) {
    const chunk = safeIds.slice(i, i + CHUNK);
    const list = chunk.join(',');
    const { data, error } = await supabaseRLS
      .from('object_links')
      .select('id, source_object_id, target_object_id')
      .or(`source_object_id.in.(${list}),target_object_id.in.(${list})`);
    if (error) { console.error('[link-counts] error:', error.message); continue; }
    for (const row of data || []) {
      const lid = (row as any).id as string | undefined;
      if (lid) { if (seenLinks.has(lid)) continue; seenLinks.add(lid); }
      const s = (row as any).source_object_id as string | null;
      const t = (row as any).target_object_id as string | null;
      if (s && idSet.has(s)) counts[s] = (counts[s] || 0) + 1;
      if (t && t !== s && idSet.has(t)) counts[t] = (counts[t] || 0) + 1;
    }
  }

  return NextResponse.json({ counts });
}
