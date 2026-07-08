// app/api/dataspace/datasets/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Warehouse — editar un item (dataset / volume / unstructured dataset;
// los 3 viven en `datasets`, distinguidos por `service`).
//   PATCH { description: string | null }  → 200 { id, description }
//   PATCH { tier: 'bronze'|'silver'|'gold' } → 200 { id, tier }  (promoción)
// Un solo campo por llamada. supabaseAdmin + .eq('workspace_id', ...)
// explícito como gate de tenencia (mismo patrón que /api/datasets/[id]/
// columns).
//
// Promoción (tier): regla del canon medallion — SUBIR solo de escalón en
// escalón (canPromote bloquea bronze→gold; hay que pasar por silver).
// BAJAR (corrección/un-promote) se permite a cualquier nivel. SSOT del
// tipo: lib/datasets/tier.ts. Doc: docs/architecture/medallion-tiers.md.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { tierOrNull, canPromote, isTier, tierRank, tierRankOrBase, TIER_META, type DatasetTier } from '@/lib/datasets/tier';

const MAX_LEN = 2000;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;
  const { id } = await params;

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }

  // ── tier (promoción / corrección) ──────────────────────────────────
  if (Object.prototype.hasOwnProperty.call(body, 'tier')) {
    if (!isTier(body.tier)) {
      return NextResponse.json({ error: 'bad_request', message: `tier must be one of bronze/silver/gold` }, { status: 400 });
    }
    const target: DatasetTier = body.tier;

    // Lee el tier actual (gate de tenencia por workspace) para validar el salto.
    const { data: cur, error: readErr } = await supabaseAdmin
      .from('datasets')
      .select('id, tier')
      .eq('id', id)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (readErr) return NextResponse.json({ error: 'dataset_read_failed', message: readErr.message }, { status: 500 });
    if (!cur) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    const current = tierOrNull((cur as any).tier);
    const goingUp = tierRank(target) > tierRankOrBase(current);
    // Subir: solo de un escalón (canon medallion; normal→bronze→silver→gold).
    // Bajar/igual: permitido (corrección / un-tier).
    if (goingUp && !canPromote(current, target)) {
      const fromLabel = current ? TIER_META[current].label : 'Normal';
      return NextResponse.json({
        error: 'illegal_promotion',
        message: `No se puede saltar de ${fromLabel} a ${TIER_META[target].label}; promociona de escalón en escalón (pasa por Silver).`,
      }, { status: 409 });
    }

    const { data, error } = await supabaseAdmin
      .from('datasets')
      .update({ tier: target })
      .eq('id', id)
      .eq('workspace_id', workspaceId)
      .select('id, tier')
      .maybeSingle();
    if (error) return NextResponse.json({ error: 'dataset_update_failed', message: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    return NextResponse.json(data);
  }

  // ── description ─────────────────────────────────────────────────────
  // (rename de dataset/volume/unstructured NO soportado a propósito — un
  // item vive de su coordenada workspace_id/schema_id/name referenciada
  // desde fuera (SQL, pipelines, notebooks); solo catalog/schema son
  // renombrables hoy — ver catalogs/[id] y schemas/[id].)
  if (!Object.prototype.hasOwnProperty.call(body, 'description')) {
    return NextResponse.json({ error: 'bad_request', message: 'description or tier is required' }, { status: 400 });
  }
  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null;
  if (description && description.length > MAX_LEN) {
    return NextResponse.json({ error: 'bad_request', message: `description too long (max ${MAX_LEN})` }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .update({ description })
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select('id, description')
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'dataset_update_failed', message: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(data);
}
