// app/api/schedules/route.ts
// ═══════════════════════════════════════════════════════════════════
// Schedules — create + list endpoint.
//
//   POST  /api/schedules                  → create a schedule
//   GET   /api/schedules                  → all active workspace schedules
//   GET   /api/schedules?resourceId=<id>  → schedules touching that artifact
//
// Workspace tenancy + created_by come from the Clerk JWT via requirePermission;
// all reads/writes go through supabaseRLS (Postgres RLS is the boundary).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { TARGETABLE_TYPES, TRIGGERABLE_TYPES } from '@/lib/schedules/buildable';
import { activateScheduleRepeatable, deactivateScheduleRepeatable } from '@/lib/schedules/repeatable';

const BUILD_TYPES = ['selected', 'connecting'];
const TRIGGER_TYPES = ['update', 'time', 'manual'];
const SCOPES = ['user', 'project'];

interface ResourceRef { id: string; type: string; name: string; }

function sanitizeRefs(v: unknown): ResourceRef[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is ResourceRef => !!r && typeof r === 'object' && typeof (r as any).id === 'string')
    .map(r => ({ id: r.id, type: String(r.type ?? ''), name: String(r.name ?? '') }));
}

/** Validate the connecting-build invariant (≥1 input) and fold the input ids —
 *  which live in config.inputs — into resource_ids so an `update` trigger can
 *  match a schedule on its inputs too. Shared by POST + PATCH. */
function resolveResourceIds(
  buildType: unknown,
  targetRefs: ResourceRef[], triggerRefs: ResourceRef[], excludedRefs: ResourceRef[],
  config: any,
): { error: string } | { resourceIds: string[] } {
  const inputRefs = sanitizeRefs(config?.inputs);
  if (buildType === 'connecting' && inputRefs.length === 0) {
    return { error: 'a connecting build requires at least one input resource' };
  }
  return {
    resourceIds: Array.from(new Set([...targetRefs, ...triggerRefs, ...excludedRefs, ...inputRefs].map(r => r.id))),
  };
}

/** Register or remove the BullMQ repeatable job for a saved schedule based on
 *  its persisted trigger. A queue hiccup must NOT fail the save — the row is
 *  the source of truth, and the worker re-checks state at fire time. */
async function syncRepeatable(row: any): Promise<void> {
  try {
    if (row?.trigger_type === 'time' && row?.config?.time && !row?.paused) {
      await activateScheduleRepeatable({
        scheduleId: row.id,
        workspaceId: row.workspace_id,
        time: row.config.time,
        anchor: row.created_at ? new Date(row.created_at) : undefined,
      });
    } else {
      await deactivateScheduleRepeatable(row.id, row.workspace_id);
    }
  } catch { /* swallow — save already succeeded */ }
}

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const resourceId = request.nextUrl.searchParams.get('resourceId');
  let query = supabaseRLS
    .from('schedules')
    .select('*')
    .eq('state', 'active')
    .order('created_at', { ascending: false });
  if (resourceId) query = query.contains('resource_ids', [resourceId]);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Attach each schedule's latest run status (for the list's live status badge).
  const schedules = data || [];
  if (schedules.length > 0) {
    const { data: runs } = await supabaseRLS
      .from('schedule_runs')
      .select('schedule_id, status, created_at, finished_at, error_code')
      .in('schedule_id', schedules.map((s: any) => s.id))
      .order('created_at', { ascending: false });
    const latest = new Map<string, any>();
    for (const r of (runs || [])) if (!latest.has(r.schedule_id)) latest.set(r.schedule_id, r);
    for (const s of schedules as any[]) s.latest_run = latest.get(s.id) || null;
  }
  return NextResponse.json({ schedules });
}

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const {
    name, description, graphFileId,
    buildType, triggerType, scope,
    includeUpstream,
    targets, triggers, excluded, config,
  } = body;

  const targetRefs = sanitizeRefs(targets);
  if (!name?.trim()) return NextResponse.json({ error: 'name is required' }, { status: 400 });
  if (targetRefs.length === 0) return NextResponse.json({ error: 'at least one target resource is required' }, { status: 400 });

  const triggerRefs = sanitizeRefs(triggers);
  const excludedRefs = sanitizeRefs(excluded);

  // Role-eligibility guard (type-level; the client enforces the classical-model
  // nuance). Rejects gross violations like an object_type target or a
  // table_export trigger from reaching the DB.
  const badTarget = targetRefs.find(r => !TARGETABLE_TYPES.has(r.type));
  if (badTarget) return NextResponse.json({ error: `'${badTarget.type}' cannot be a schedule target` }, { status: 400 });
  const badTrigger = triggerRefs.find(r => !TRIGGERABLE_TYPES.has(r.type));
  if (badTrigger) return NextResponse.json({ error: `'${badTrigger.type}' cannot be a schedule trigger` }, { status: 400 });

  const ridResult = resolveResourceIds(buildType, targetRefs, triggerRefs, excludedRefs, config);
  if ('error' in ridResult) return NextResponse.json({ error: ridResult.error }, { status: 400 });
  const resourceIds = ridResult.resourceIds;

  const { data, error } = await supabaseRLS
    .from('schedules')
    .insert({
      workspace_id: workspaceId,
      graph_file_id: graphFileId || null,
      name: name.trim(),
      description: description || null,
      build_type: BUILD_TYPES.includes(buildType) ? buildType : 'selected',
      trigger_type: TRIGGER_TYPES.includes(triggerType) ? triggerType : 'update',
      scope: SCOPES.includes(scope) ? scope : 'user',
      include_upstream: !!includeUpstream,
      targets: targetRefs,
      triggers: triggerRefs,
      excluded: excludedRefs,
      resource_ids: resourceIds,
      config: config && typeof config === 'object' ? config : {},
      created_by: userId,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await syncRepeatable(data);
  return NextResponse.json({ schedule: data }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  return withRLSContext(() => handlePATCH(request));
}

async function handlePATCH(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const {
    id, name, description, graphFileId,
    buildType, triggerType, scope, includeUpstream,
    targets, triggers, excluded, config,
  } = body;
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

  const targetRefs = sanitizeRefs(targets);
  if (!name?.trim()) return NextResponse.json({ error: 'name is required' }, { status: 400 });
  if (targetRefs.length === 0) return NextResponse.json({ error: 'at least one target resource is required' }, { status: 400 });
  const triggerRefs = sanitizeRefs(triggers);
  const excludedRefs = sanitizeRefs(excluded);

  const badTarget = targetRefs.find(r => !TARGETABLE_TYPES.has(r.type));
  if (badTarget) return NextResponse.json({ error: `'${badTarget.type}' cannot be a schedule target` }, { status: 400 });
  const badTrigger = triggerRefs.find(r => !TRIGGERABLE_TYPES.has(r.type));
  if (badTrigger) return NextResponse.json({ error: `'${badTrigger.type}' cannot be a schedule trigger` }, { status: 400 });

  const ridResult = resolveResourceIds(buildType, targetRefs, triggerRefs, excludedRefs, config);
  if ('error' in ridResult) return NextResponse.json({ error: ridResult.error }, { status: 400 });
  const resourceIds = ridResult.resourceIds;

  // RLS (workspace_id IN user_workspace_ids()) scopes the update to the caller's workspace.
  const { data, error } = await supabaseRLS
    .from('schedules')
    .update({
      graph_file_id: graphFileId || null,
      name: name.trim(),
      description: description || null,
      build_type: BUILD_TYPES.includes(buildType) ? buildType : 'selected',
      trigger_type: TRIGGER_TYPES.includes(triggerType) ? triggerType : 'update',
      scope: SCOPES.includes(scope) ? scope : 'user',
      include_upstream: !!includeUpstream,
      targets: targetRefs,
      triggers: triggerRefs,
      excluded: excludedRefs,
      resource_ids: resourceIds,
      config: config && typeof config === 'object' ? config : {},
    })
    .eq('id', id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  await syncRepeatable(data);
  return NextResponse.json({ schedule: data });
}

export async function DELETE(request: NextRequest) {
  return withRLSContext(() => handleDELETE(request));
}

async function handleDELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });

  // Grab workspace_id before the row is gone so we can drop its repeatable job.
  const { data: sched } = await supabaseRLS
    .from('schedules').select('id, workspace_id').eq('id', id).maybeSingle();

  // RLS scopes the delete to the caller's workspace.
  const { error } = await supabaseRLS.from('schedules').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Best-effort: remove any time-trigger repeatable (the row is the SSOT).
  if (sched) { try { await deactivateScheduleRepeatable(sched.id, sched.workspace_id); } catch { /* already gone */ } }

  return NextResponse.json({ ok: true });
}
