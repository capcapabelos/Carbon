// app/api/semantic/terms/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — crear un GlossaryTerm (= el NODO del grafo).
//   POST { glossaryId, name, description, parentId?, displayName?,
//          synonyms?, references?, status? } → 201 GlossaryTerm
//
// El `fqn` NO se acepta del body: lo deriva el trigger de PG desde el padre
// (o desde el glosario si es raíz). Es la única forma de que renombrar un
// ancestro no deje FQNs rancios por el árbol.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { PROJECTION_COLUMNS, normalizeReferences, toTerm } from '@/lib/semantic/rows';
import { normalizeSynonyms, termWriteError } from '@/lib/semantic/validate';
import { TERM_STATUSES, validateEntityName, type TermStatus } from '@/lib/semantic/types';

const SELECT = `id, glossary_id, parent_id, name, display_name, description, fqn, synonyms, term_references, status, extension, created_by, created_at, updated_at, ${PROJECTION_COLUMNS}`;

export async function POST(req: Request) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: Request) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: any = {};
  try { body = await req.json(); } catch { /* validación abajo */ }

  const glossaryId = typeof body?.glossaryId === 'string' ? body.glossaryId : '';
  if (!glossaryId) {
    return NextResponse.json({ error: 'bad_request', message: 'glossaryId es obligatorio' }, { status: 400 });
  }

  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const nameError = validateEntityName(name);
  if (nameError) return NextResponse.json({ error: 'bad_request', message: nameError }, { status: 400 });

  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  if (!description) {
    return NextResponse.json(
      { error: 'bad_request', message: 'La definición es obligatoria — es lo que consume el agente' },
      { status: 400 },
    );
  }

  const status: TermStatus = TERM_STATUSES.includes(body?.status) ? body.status : 'draft';

  // El glosario tiene que ser visible bajo RLS: si no lo es, o no existe o es
  // de otro workspace, y en ambos casos la respuesta correcta es 404.
  const { data: glossary, error: glossaryError } = await supabaseRLS
    .from('semantic_glossaries').select('id').eq('id', glossaryId).maybeSingle();
  if (glossaryError) {
    return NextResponse.json({ error: 'term_create_failed', message: glossaryError.message }, { status: 500 });
  }
  if (!glossary) {
    return NextResponse.json({ error: 'not_found', message: 'Glosario no encontrado' }, { status: 404 });
  }

  const { data, error } = await supabaseRLS
    .from('semantic_terms')
    .insert({
      workspace_id: workspaceId,
      glossary_id: glossaryId,
      parent_id: typeof body?.parentId === 'string' && body.parentId ? body.parentId : null,
      name,
      display_name: typeof body?.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : null,
      description,
      synonyms: normalizeSynonyms(body?.synonyms),
      term_references: normalizeReferences(body?.references),
      status,
      created_by: userId,
    })
    .select(SELECT)
    .single();

  if (error) return termWriteError(error, name);

  return NextResponse.json(toTerm(data, 0, 0), { status: 201 });
}
