// app/api/dataspaces/consume/route.ts
// ═══════════════════════════════════════════════════════════════════
// Dataspaces — consumir un asset de un partner (consumer side).
//   POST { counterPartyAddress, offerId, assetId, dataDestination,
//          counterPartyId?, protocol?, transferType?, targetDatasetId? }
// Inicia la negociación en NUESTRO conector (env) y persiste un
// dataspace_transfers en estado NEGOTIATING. El edc-sync-worker
// (Iteración 3) avanza negociación → agreement → transfer → COMPLETED
// usando `config` (por eso guardamos dataDestination/offer aquí).
// (Fase 3 Iteración 2.)
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { edcExecutor } from '@/lib/executors/services/edc.executor';
import { enqueueDataspaceSync } from '@/lib/workers/edc/sync-worker';

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }

  const {
    counterPartyAddress, offerId, assetId, dataDestination,
    counterPartyId = 'provider', protocol, transferType = 'AmazonS3-PUSH', targetDatasetId,
  } = body ?? {};
  if (!counterPartyAddress || !offerId || !assetId || !dataDestination) {
    return NextResponse.json(
      { error: 'counterPartyAddress, offerId, assetId y dataDestination son requeridos' },
      { status: 400 },
    );
  }

  // 1) iniciar negociación (async — el worker la lleva a FINALIZED)
  const neg = await edcExecutor.execute({
    resource: 'contract', operation: 'negotiate',
    parameters: { offerId, assetId },
    credentials: { counterPartyId, counterPartyAddress, protocol },
    userId,
  });
  if (!neg.success) return NextResponse.json({ error: neg.error, at: 'contract:negotiate' }, { status: 502 });

  // 2) persistir el transfer (lo que el worker necesita va en config)
  const { data: row, error } = await supabaseRLS
    .from('dataspace_transfers')
    .insert({
      workspace_id: workspaceId,
      direction: 'in',
      counterparty: counterPartyAddress,
      asset_id: assetId,
      edc_negotiation_id: neg.data?.negotiationId,
      state: 'NEGOTIATING',
      target_dataset_id: targetDatasetId || null,
      config: { counterPartyId, protocol: protocol || 'dataspace-protocol-http:2025-1', offerId, transferType, dataDestination },
      created_by: userId,
    })
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // El edc-sync-worker (Iteración 3) avanza negociación → agreement → transfer
  // → COMPLETED. Best-effort: la fila ya está persistida; si el encolado falla,
  // el estado queda visible y se puede reintentar.
  try { await enqueueDataspaceSync({ workspaceId, transferId: row.id }); }
  catch { /* la fila persiste; el worker puede re-encolarse manualmente */ }

  return NextResponse.json({ transfer: row }, { status: 201 });
}
