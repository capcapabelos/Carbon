// app/api/pipelines/[id]/events/route.ts
// ═══════════════════════════════════════════════════════════════════
// GET  /api/pipelines/<id>/events
//   → { events: PipelineAuditEvent[] }  (newest first, capped)
//
// POST /api/pipelines/<id>/events
//   body: { events: AuditEventInput[], actorName?: string }
//   → { inserted: number }
//
// The audit feed behind the "View changes" rail panel. The canvas
// derives events from its spec diff at autosave (lib/pipelines/
// auditEvents) and POSTs them here; the panel GETs the feed on
// cold-load and prepends in-session live events from a window event.
//
// actor_id is stamped server-side from the auth context (ctx.userId) —
// never trusted from the body, mirroring deployed_pipelines.triggered_by.
// actor_name is a best-effort display label the client passes.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface PipelineRow {
  id: string;
  workspace_id: string;
}

const ALLOWED_TYPES = new Set([
  'created', 'removed', 'renamed', 'updated', 'connected', 'disconnected',
]);

// Defence-in-depth cap: a single autosave diff can't legitimately emit
// hundreds of events, so reject pathological batches rather than bloat
// the log.
const MAX_BATCH = 200;
const FEED_LIMIT = 300;

async function loadPipeline(pipelineId: string, workspaceId: string) {
  const { data: pipeline, error } = await supabaseRLS
    .from('pipelines')
    .select('id, workspace_id')
    .eq('id', pipelineId)
    .maybeSingle<PipelineRow>();
  if (error) return { error: NextResponse.json({ error: 'fetch_failed', message: error.message }, { status: 500 }) };
  if (!pipeline) return { error: NextResponse.json({ error: 'not_found' }, { status: 404 }) };
  if (pipeline.workspace_id !== workspaceId) {
    return { error: NextResponse.json({ error: 'not_in_workspace' }, { status: 403 }) };
  }
  return { pipeline };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    const gate = await loadPipeline(pipelineId, ctx.workspaceId);
    if (gate.error) return gate.error;

    const { data: rows, error } = await supabaseRLS
      .from('pipeline_events')
      .select('id, actor_id, actor_name, event_type, target_kind, target_id, target_label, summary, metadata, created_at')
      .eq('pipeline_id', pipelineId)
      .order('created_at', { ascending: false })
      .limit(FEED_LIMIT);

    if (error) {
      return NextResponse.json({ error: 'fetch_failed', message: error.message }, { status: 500 });
    }
    return NextResponse.json({ events: rows ?? [] });
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
    }

    const b = body as { events?: unknown; actorName?: unknown };
    if (!Array.isArray(b.events) || b.events.length === 0) {
      return NextResponse.json({ error: 'no_events' }, { status: 400 });
    }
    if (b.events.length > MAX_BATCH) {
      return NextResponse.json({ error: 'batch_too_large' }, { status: 400 });
    }

    const gate = await loadPipeline(pipelineId, ctx.workspaceId);
    if (gate.error) return gate.error;

    const actorName = typeof b.actorName === 'string' ? b.actorName.slice(0, 200) : null;

    const rows = [];
    for (const raw of b.events) {
      const e = raw as Record<string, unknown>;
      if (typeof e.event_type !== 'string' || !ALLOWED_TYPES.has(e.event_type)) {
        return NextResponse.json({ error: 'invalid_event_type' }, { status: 400 });
      }
      if (typeof e.target_kind !== 'string' || typeof e.summary !== 'string') {
        return NextResponse.json({ error: 'invalid_event' }, { status: 400 });
      }
      rows.push({
        pipeline_id: pipelineId,
        workspace_id: ctx.workspaceId,
        actor_id: ctx.userId,
        actor_name: actorName,
        event_type: e.event_type,
        target_kind: e.target_kind.slice(0, 64),
        target_id: typeof e.target_id === 'string' ? e.target_id.slice(0, 128) : null,
        target_label: typeof e.target_label === 'string' ? e.target_label.slice(0, 512) : null,
        summary: e.summary.slice(0, 1024),
        metadata: e.metadata && typeof e.metadata === 'object' && !Array.isArray(e.metadata)
          ? e.metadata
          : {},
      });
    }

    const { error } = await supabaseRLS.from('pipeline_events').insert(rows);
    if (error) {
      return NextResponse.json({ error: 'insert_failed', message: error.message }, { status: 500 });
    }
    return NextResponse.json({ inserted: rows.length });
  });
}
