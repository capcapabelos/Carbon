// app/api/semantic/relations/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — arista concepto↔concepto (= OM relatedTerms).
//   POST { fromTermId, toTermId, kind?, description? } → 201 TermRelation
//
// La arista es SIMÉTRICA en OM: se guarda UNA fila, y el índice único
// normaliza el par (LEAST, GREATEST) para que A→B y B→A no puedan coexistir
// como dos filas. Por eso un 23505 aquí significa «ya están relacionados»,
// no importa en qué orden lo pidieran.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { toRelation } from '@/lib/semantic/rows';
import { RELATION_KINDS, type RelationKind } from '@/lib/semantic/types';

const SELECT = 'id, from_term_id, to_term_id, kind, description, created_at';

export async function POST(req: Request) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: Request) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: any = {};
  try { body = await req.json(); } catch { /* validación abajo */ }

  const fromTermId = typeof body?.fromTermId === 'string' ? body.fromTermId : '';
  const toTermId = typeof body?.toTermId === 'string' ? body.toTermId : '';
  if (!fromTermId || !toTermId) {
    return NextResponse.json({ error: 'bad_request', message: 'fromTermId y toTermId son obligatorios' }, { status: 400 });
  }
  if (fromTermId === toTermId) {
    return NextResponse.json({ error: 'bad_request', message: 'Un término no se relaciona consigo mismo' }, { status: 400 });
  }

  const kind: RelationKind = RELATION_KINDS.includes(body?.kind) ? body.kind : 'related';

  // Ambos extremos tienen que ser visibles bajo RLS. Sin esta comprobación un
  // id de otro workspace daría un 500 de FK en vez de un 404 honesto.
  const { data: ends, error: endsError } = await supabaseRLS
    .from('semantic_terms').select('id').in('id', [fromTermId, toTermId]);
  if (endsError) {
    return NextResponse.json({ error: 'relation_create_failed', message: endsError.message }, { status: 500 });
  }
  if ((ends ?? []).length !== 2) {
    return NextResponse.json({ error: 'not_found', message: 'Alguno de los dos términos no existe' }, { status: 404 });
  }

  const { data, error } = await supabaseRLS
    .from('semantic_term_relations')
    .insert({
      workspace_id: workspaceId,
      from_term_id: fromTermId,
      to_term_id: toTermId,
      kind,
      description: typeof body?.description === 'string' && body.description.trim() ? body.description.trim() : null,
      created_by: userId,
    })
    .select(SELECT)
    .single();

  if (error) {
    const conflict = error.code === '23505';
    return NextResponse.json(
      {
        error: conflict ? 'relation_exists' : 'relation_create_failed',
        message: conflict ? 'Esos dos términos ya están relacionados' : error.message,
      },
      { status: conflict ? 409 : 500 },
    );
  }

  return NextResponse.json(toRelation(data), { status: 201 });
}
