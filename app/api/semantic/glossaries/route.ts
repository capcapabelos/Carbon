// app/api/semantic/glossaries/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — crear un Glossary (= OM Glossary).
//   POST { name, description, displayName?, mutuallyExclusive? } → 201 Glossary
// workspace_id + created_by salen del ctx, nunca del body.
// El grafo nace `sync_state='local'`: la proyección a OM es S2.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { PROJECTION_COLUMNS, toGlossary } from '@/lib/semantic/rows';
import { validateEntityName } from '@/lib/semantic/types';

const SELECT = `id, name, display_name, description, mutually_exclusive, created_by, created_at, updated_at, ${PROJECTION_COLUMNS}`;

export async function POST(req: Request) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: Request) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }

  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const nameError = validateEntityName(name);
  if (nameError) return NextResponse.json({ error: 'bad_request', message: nameError }, { status: 400 });

  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  // OM exige `description` en un Glossary. Rechazarlo aquí evita que la
  // proyección de S2 falle a posteriori por un dato que ya está guardado.
  if (!description) {
    return NextResponse.json(
      { error: 'bad_request', message: 'La descripción es obligatoria — OpenMetadata la exige' },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseRLS
    .from('semantic_glossaries')
    .insert({
      workspace_id: workspaceId,
      name,
      display_name: typeof body?.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : null,
      description,
      mutually_exclusive: body?.mutuallyExclusive === true,
      created_by: userId,
    })
    .select(SELECT)
    .single();

  if (error) {
    const conflict = error.code === '23505';
    return NextResponse.json(
      {
        error: conflict ? 'glossary_exists' : 'glossary_create_failed',
        message: conflict ? `Ya existe un glosario "${name}"` : error.message,
      },
      { status: conflict ? 409 : 500 },
    );
  }

  return NextResponse.json(toGlossary(data, 0), { status: 201 });
}
