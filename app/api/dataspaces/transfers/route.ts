// app/api/dataspaces/transfers/route.ts
// ═══════════════════════════════════════════════════════════════════
// Dataspaces — listar las transferencias del workspace (RLS-scoped).
//   GET  → newest first
// (Fase 3 Iteración 2. Alimenta el panel de la pestaña Dataspaces, Fase 7.)
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(_request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { data, error } = await supabaseRLS
    .from('dataspace_transfers')
    .select('id, direction, counterparty, asset_id, edc_negotiation_id, edc_agreement_id, edc_transfer_id, state, target_dataset_id, error, created_at, updated_at')
    .order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ transfers: data ?? [] });
}
