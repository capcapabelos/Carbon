// app/api/semantic/glossaries/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — editar / borrar un Glossary.
//   PATCH  { name?, displayName?, description?, mutuallyExclusive? } → 200 Glossary
//   DELETE → 204   (cascada: se lleva sus términos, y con ellos sus bindings)
//
// Renombrar un glosario reescribe el FQN de TODO su árbol — lo hace el trigger
// `semantic_glossaries_cascade_fqn` en PG, no el caller. Ver la migración
// 20261265 §2b y el approach §4.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { PROJECTION_COLUMNS, toGlossary } from '@/lib/semantic/rows';
import { validateEntityName } from '@/lib/semantic/types';

const SELECT = `id, name, display_name, description, mutually_exclusive, created_by, created_at, updated_at, ${PROJECTION_COLUMNS}`;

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

  if (body?.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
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
        { error: 'bad_request', message: 'La descripción es obligatoria — OpenMetadata la exige' },
        { status: 400 },
      );
    }
    patch.description = description;
  }
  if (body?.mutuallyExclusive !== undefined) {
    patch.mutually_exclusive = body.mutuallyExclusive === true;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'bad_request', message: 'Nada que actualizar' }, { status: 400 });
  }

  // Hay cambios locales que OM todavía no conoce → la fila vuelve a 'pending'
  // salvo que nunca se haya proyectado (entonces sigue 'local'). Es estado
  // LEÍDO, no inferido — la UI lo pinta tal cual.
  const { data: current, error: readError } = await supabaseRLS
    .from('semantic_glossaries').select('om_id').eq('id', id).maybeSingle();
  if (readError) {
    return NextResponse.json({ error: 'glossary_update_failed', message: readError.message }, { status: 500 });
  }
  if (!current) {
    return NextResponse.json({ error: 'not_found', message: 'Glosario no encontrado' }, { status: 404 });
  }
  if (current.om_id) patch.sync_state = 'pending';

  const { data, error } = await supabaseRLS
    .from('semantic_glossaries').update(patch).eq('id', id).select(SELECT).maybeSingle();

  if (error) {
    const conflict = error.code === '23505';
    return NextResponse.json(
      {
        error: conflict ? 'glossary_exists' : 'glossary_update_failed',
        message: conflict ? 'Ya existe un glosario con ese nombre' : error.message,
      },
      { status: conflict ? 409 : 500 },
    );
  }
  if (!data) return NextResponse.json({ error: 'not_found', message: 'Glosario no encontrado' }, { status: 404 });

  return NextResponse.json(toGlossary(data));
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withRLSContext(() => handleDELETE(id));
}

async function handleDELETE(id: string) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  // Borrado real (la FK cascadea a términos → relaciones → bindings). No hay
  // soft-delete porque el grafo no proyectado no tiene nada que compensar; en
  // cuanto exista la proyección (S2) esto necesita además retirar la entidad
  // de OM — está anotado como parte de S2, no como deuda oculta.
  const { error, count } = await supabaseRLS
    .from('semantic_glossaries').delete({ count: 'exact' }).eq('id', id);

  if (error) {
    return NextResponse.json({ error: 'glossary_delete_failed', message: error.message }, { status: 500 });
  }
  if (!count) return NextResponse.json({ error: 'not_found', message: 'Glosario no encontrado' }, { status: 404 });

  return new NextResponse(null, { status: 204 });
}
