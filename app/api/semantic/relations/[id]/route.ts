// app/api/semantic/relations/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Semantic Context Graph — borrar una arista concepto↔concepto.
//   DELETE → 204
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withRLSContext(() => handleDELETE(id));
}

async function handleDELETE(id: string) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { error, count } = await supabaseRLS
    .from('semantic_term_relations').delete({ count: 'exact' }).eq('id', id);

  if (error) {
    return NextResponse.json({ error: 'relation_delete_failed', message: error.message }, { status: 500 });
  }
  if (!count) return NextResponse.json({ error: 'not_found', message: 'Relación no encontrada' }, { status: 404 });

  return new NextResponse(null, { status: 204 });
}
