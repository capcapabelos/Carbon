// app/api/semantic/terms/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — editar / borrar un GlossaryTerm.
//   PATCH  { name?, displayName?, description?, synonyms?, references?,
//            status?, parentId?, extension? } → 200 GlossaryTerm
//   DELETE → 204   (cascada: subárbol + relaciones + bindings)
//
// `parentId` mueve el término dentro del árbol; el trigger de PG recalcula el
// FQN del subárbol entero y rechaza el movimiento si crearía un ciclo.
// `fqn` y `glossaryId` no son editables por aquí — el FQN es derivado, y mover
// un término entre glosarios es otro verbo (no está en S1).
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { PROJECTION_COLUMNS, normalizeReferences, toTerm } from '@/lib/semantic/rows';
import { normalizeSynonyms, termWriteError } from '@/lib/semantic/validate';
import { TERM_STATUSES, validateEntityName } from '@/lib/semantic/types';

const SELECT = `id, glossary_id, parent_id, name, display_name, description, fqn, synonyms, term_references, status, extension, created_by, created_at, updated_at, ${PROJECTION_COLUMNS}`;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withRLSContext(() => handlePATCH(req, id));
}

async function handlePATCH(req: NextRequest, id: string) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  let body: any = {};
  try { body = await req.json(); } catch { /* validación abajo */ }

  const patch: Record<string, unknown> = {};
  let name = '';

  if (body?.name !== undefined) {
    name = typeof body.name === 'string' ? body.name.trim() : '';
    const nameError = validateEntityName(name);
    if (nameError) return NextResponse.json({ error: 'bad_request', message: nameError }, { status: 400 });
    patch.name = name;
  }
  if (body?.displayName !== undefined) {
    patch.display_name = typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : null;
  }
  if (body?.description !== undefined) {
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (!description) {
      return NextResponse.json(
        { error: 'bad_request', message: 'La definición es obligatoria — es lo que consume el agente' },
        { status: 400 },
      );
    }
    patch.description = description;
  }
  if (body?.synonyms !== undefined) patch.synonyms = normalizeSynonyms(body.synonyms);
  if (body?.references !== undefined) patch.term_references = normalizeReferences(body.references);
  if (body?.status !== undefined) {
    if (!TERM_STATUSES.includes(body.status)) {
      return NextResponse.json({ error: 'bad_request', message: `Estado inválido: ${body.status}` }, { status: 400 });
    }
    patch.status = body.status;
  }
  if (body?.parentId !== undefined) {
    patch.parent_id = typeof body.parentId === 'string' && body.parentId ? body.parentId : null;
  }
  if (body?.extension !== undefined) {
    if (body.extension === null || typeof body.extension !== 'object' || Array.isArray(body.extension)) {
      return NextResponse.json({ error: 'bad_request', message: 'extension debe ser un objeto' }, { status: 400 });
    }
    patch.extension = body.extension;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'bad_request', message: 'Nada que actualizar' }, { status: 400 });
  }

  const { data: current, error: readError } = await supabaseRLS
    .from('semantic_terms').select('om_id').eq('id', id).maybeSingle();
  if (readError) {
    return NextResponse.json({ error: 'term_write_failed', message: readError.message }, { status: 500 });
  }
  if (!current) return NextResponse.json({ error: 'not_found', message: 'Término no encontrado' }, { status: 404 });
  if (current.om_id) patch.sync_state = 'pending';

  const { data, error } = await supabaseRLS
    .from('semantic_terms').update(patch).eq('id', id).select(SELECT).maybeSingle();

  if (error) return termWriteError(error, name || id);
  if (!data) return NextResponse.json({ error: 'not_found', message: 'Término no encontrado' }, { status: 404 });

  // Los contadores los recalcula el GET del grafo; aquí devolvemos la fila.
  return NextResponse.json(toTerm(data));
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withRLSContext(() => handleDELETE(id));
}

async function handleDELETE(id: string) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { error, count } = await supabaseRLS
    .from('semantic_terms').delete({ count: 'exact' }).eq('id', id);

  if (error) {
    return NextResponse.json({ error: 'term_delete_failed', message: error.message }, { status: 500 });
  }
  if (!count) return NextResponse.json({ error: 'not_found', message: 'Término no encontrado' }, { status: 404 });

  return new NextResponse(null, { status: 204 });
}
