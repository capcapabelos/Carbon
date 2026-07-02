// app/api/dataspaces/publish/route.ts
// ═══════════════════════════════════════════════════════════════════
// Dataspaces — publicar un dataset como producto de datos (provider side).
//   POST { assetId, dataAddress, name?, datasetId?, policy? }
// Crea Asset + Policy + ContractDefinition en NUESTRO conector (env) y
// persiste el mapeo en dataspace_assets (workspace-scoped, RLS).
// (Fase 3 Iteración 2.)
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { edcExecutor } from '@/lib/executors/services/edc.executor';

// Un 409 (ya existe en el conector) es idempotente: seguimos.
function okOrConflict(r: { success: boolean; error?: string; meta?: any }): boolean {
  return r.success || r.meta?.statusCode === 409;
}

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const { assetId, dataAddress, name, datasetId, policy } = body ?? {};
  if (!assetId || !dataAddress) {
    return NextResponse.json({ error: 'assetId and dataAddress are required' }, { status: 400 });
  }

  const policyId = `${assetId}-policy`;
  const contractDefId = `${assetId}-cd`;
  const run = (resource: string, operation: string, parameters: any) =>
    edcExecutor.execute({ resource, operation, parameters, credentials: {}, userId });

  const a = await run('asset', 'publish', { assetId, dataAddress, name });
  if (!okOrConflict(a)) return NextResponse.json({ error: a.error, at: 'asset:publish' }, { status: 502 });
  const p = await run('policy', 'create', { policyId, policy });
  if (!okOrConflict(p)) return NextResponse.json({ error: p.error, at: 'policy:create' }, { status: 502 });
  const c = await run('contract', 'define', { id: contractDefId, accessPolicyId: policyId, contractPolicyId: policyId });
  if (!okOrConflict(c)) return NextResponse.json({ error: c.error, at: 'contract:define' }, { status: 502 });

  const { data: row, error } = await supabaseRLS
    .from('dataspace_assets')
    .insert({
      workspace_id: workspaceId,
      dataset_id: datasetId || null,
      edc_asset_id: assetId,
      edc_policy_id: policyId,
      edc_contract_def_id: contractDefId,
      name: name || assetId,
      created_by: userId,
    })
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ asset: row }, { status: 201 });
}
