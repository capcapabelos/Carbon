// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/[id]/contract/route.ts
//
// Fase 9.1.2.1 — Endpoint canónico que devuelve el ConnectorContract
// artifact de una versión específica (o la current si versionId
// ausente).
//
// Read-only. Pure projection del action_type + version snapshot vía
// `loadContractByVersion(actionTypeId, versionId?)`. Service-agnostic
// — funciona para cualquiera de los 51 service executors.
//
// Caching:
//   · Con `?versionId=xxx` → snapshot inmutable por construcción
//     (versions son inmutables) → `private, immutable, max-age=86400`.
//   · Sin versionId → resuelve current → puede cambiar en cualquier
//     edit/bump → `private, no-cache`.
//
// Consumidores planeados:
//   · UI mapping canvas — contract preview (Fase 9.1.3)
//   · UI badges + diff visual contract-aware (Fase 9.1.4)
//   · CLI/debug — `curl /api/actiontypes/<id>/contract?versionId=<v> | jq`
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { loadContractByVersion } from '@/lib/executors/actiontype/contract-loader';
import { ActionTypeLoadError } from '@/lib/executors/actiontype/loader';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { id: actionTypeId } = await params;
  if (!actionTypeId) {
    return NextResponse.json({ error: 'Missing actionTypeId' }, { status: 400 });
  }

  // Sólo aceptamos string non-empty; cualquier otra cosa = ausente
  // (resuelve current).
  const versionIdRaw = req.nextUrl.searchParams.get('versionId');
  const versionId = versionIdRaw && versionIdRaw.length > 0 ? versionIdRaw : undefined;

  // Defense-in-depth: si llega versionId explícito, verificar que la
  // versión pertenece al action_type del path. El loader busca version
  // por id sin scope al action_type, así que sin este check un user
  // podría pedir /api/actiontypes/at-A/contract?versionId=<ver-of-at-B>
  // y recibir un contract con record de at-A + snapshot de at-B.
  // RLS garantiza que el user sólo ve versions de sus action_types,
  // pero NO garantiza la consistencia inter-actiontype dentro de su
  // propio workspace.
  if (versionId) {
    const { data: vrow, error: vErr } = await supabaseRLS
      .from('action_type_versions')
      .select('action_type_id')
      .eq('id', versionId)
      .maybeSingle();

    if (vErr) {
      return NextResponse.json({ error: vErr.message }, { status: 500 });
    }
    if (!vrow || vrow.action_type_id !== actionTypeId) {
      return NextResponse.json(
        { error: 'Version not found for this action type', code: 'NOT_FOUND' },
        { status: 404 },
      );
    }
  }

  try {
    const contract = await loadContractByVersion(actionTypeId, versionId);

    return NextResponse.json(contract, {
      headers: {
        'Cache-Control': versionId
          ? 'private, max-age=86400, immutable'
          : 'private, no-cache',
      },
    });
  } catch (err: any) {
    if (err instanceof ActionTypeLoadError) {
      const status = err.code === 'NOT_FOUND' ? 404 : 500;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status },
      );
    }
    console.error('[ActionType Contract] GET error:', err);
    return NextResponse.json(
      { error: err?.message || 'Internal error' },
      { status: 500 },
    );
  }
}
