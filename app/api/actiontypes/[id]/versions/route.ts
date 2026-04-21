// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/[id]/versions/route.ts
//
// Fase 1.6 — Read-only del histórico de versiones de un action_type.
//
// Consumidores:
//   · UI VersionHistoryPanel (timeline visual)
//   · CLI/debug (`curl /api/actiontypes/<id>/versions | jq`)
//
// Retorna snapshots inmutables ordenados de más reciente a más antigua,
// con flag `current` marcando la versión activa para renderizado.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { id: actionTypeId } = await params;
  if (!actionTypeId) {
    return NextResponse.json({ error: 'Missing actionTypeId' }, { status: 400 });
  }

  try {
    // 1. Resolver el action_type + puntero actual (RLS guard natural).
    const { data: actionType, error: atErr } = await supabaseRLS
      .from('action_types')
      .select('id, name, kind, operation, current_version_id, current_version_number')
      .eq('id', actionTypeId)
      .maybeSingle();

    if (atErr)        return NextResponse.json({ error: atErr.message }, { status: 500 });
    if (!actionType)  return NextResponse.json({ error: 'action_type_not_found' }, { status: 404 });

    // 2. Versiones ordenadas descendente (más reciente primero).
    const { data: versions, error: vErr } = await supabaseRLS
      .from('action_type_versions')
      .select('id, version_number, config_hash, config, submission, kind, operation, target_object_type_id, target_link_type_id, created_by, created_at')
      .eq('action_type_id', actionTypeId)
      .order('version_number', { ascending: false });

    if (vErr) return NextResponse.json({ error: vErr.message }, { status: 500 });

    // 3. Contar ejecuciones (y hits de idempotencia) por versión.
    const versionIds = (versions ?? []).map(v => v.id);
    const executionsByVersion: Record<string, number> = {};
    const hitsByVersion:       Record<string, number> = {};

    if (versionIds.length > 0) {
      const { data: execRows } = await supabaseRLS
        .from('action_type_executions')
        .select('id, action_type_version_id')
        .in('action_type_version_id', versionIds);

      // Map execution_id → version_id para repartir hits después.
      const execToVersion: Record<string, string> = {};
      for (const row of execRows ?? []) {
        const vid = row.action_type_version_id;
        if (!vid) continue;
        executionsByVersion[vid] = (executionsByVersion[vid] ?? 0) + 1;
        execToVersion[row.id] = vid;
      }

      // Fase 2 — contar idempotency.hit events para estas ejecuciones y
      // agruparlos por versión.
      const allExecIds = Object.keys(execToVersion);
      if (allExecIds.length > 0) {
        const { data: hits } = await supabaseRLS
          .from('action_type_events')
          .select('execution_id')
          .eq('phase', 'idempotency.hit')
          .in('execution_id', allExecIds);
        for (const h of hits ?? []) {
          const vid = execToVersion[(h as any).execution_id];
          if (vid) hitsByVersion[vid] = (hitsByVersion[vid] ?? 0) + 1;
        }
      }
    }

    // 4. Enriquecer + marcar current.
    const currentId = actionType.current_version_id;
    const enriched = (versions ?? []).map(v => ({
      id:              v.id,
      versionNumber:   v.version_number,
      configHash:      v.config_hash,
      config:          v.config,
      submission:      v.submission,
      kind:            v.kind,
      operation:       v.operation,
      targetObjectTypeId: v.target_object_type_id,
      targetLinkTypeId:   v.target_link_type_id,
      createdBy:       v.created_by,
      createdAt:       v.created_at,
      current:         v.id === currentId,
      executionCount:  executionsByVersion[v.id] ?? 0,
      hitCount:        hitsByVersion[v.id] ?? 0,
    }));

    return NextResponse.json({
      actionType: {
        id:                   actionType.id,
        name:                 actionType.name,
        kind:                 actionType.kind,
        operation:            actionType.operation,
        currentVersionId:     actionType.current_version_id,
        currentVersionNumber: actionType.current_version_number,
      },
      versions: enriched,
      totalVersions: enriched.length,
    });
  } catch (err: any) {
    console.error('[ActionType Versions] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}
