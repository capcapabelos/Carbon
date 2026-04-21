// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/broken-expressions/route.ts
//
// Fase 5.6 — Report de action_types con expressions inválidas.
//
// Flujo
// ─────
// GET: Lee `action_types.expression_cache` y devuelve SOLO aquellos
//      con `brokenCount > 0`. Usa el índice parcial
//      `idx_action_types_expression_cache_broken` (migración 20260525)
//      → query O(broken) en vez de O(all).
//
// Null-safe: action_types sin `expression_cache` se ignoran (se asumen
// limpios — pre-Fase 5 no tenían cache, y post-Fase 5 el cache se
// rebuilda en save/rebuild). Para un audit exhaustivo ver el endpoint
// POST /expressions/rebuild-cache.
//
// Response shape:
//   {
//     brokenActionTypes: [
//       {
//         id, name, kind, operation,
//         brokenCount, warningCount, validCount,
//         cachedAt,
//         brokenEntries: [{ rowId, scope, expression, error, location }]
//       }
//     ],
//     totalBroken: N,
//     totalEntriesAffected: N
//   }
// ═══════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    // Leemos todos los action_types con expression_cache no-null y extraemos
    // brokenCount via el índice parcial (query cheap).
    const { data, error } = await supabaseRLS
      .from('action_types')
      .select('id, name, kind, operation, status, expression_cache')
      .not('expression_cache', 'is', null)
      .order('name', { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = data ?? [];
    const brokenActionTypes: any[] = [];
    let totalEntriesAffected = 0;

    for (const r of rows) {
      const cache = (r as any).expression_cache as Record<string, any> | null;
      if (!cache) continue;
      const brokenCount = Number(cache.brokenCount ?? 0);
      if (brokenCount === 0) continue;

      const entries = Array.isArray(cache.entries) ? cache.entries : [];
      const brokenEntries = entries
        .filter((e: any) => e?.status === 'broken')
        .map((e: any) => ({
          rowId:      e.rowId,
          scope:      e.scope,
          expression: e.expression,
          error:      e.error,
          location:   e.location,
        }));

      brokenActionTypes.push({
        id:           (r as any).id,
        name:         (r as any).name,
        kind:         (r as any).kind,
        operation:    (r as any).operation,
        status:       (r as any).status,
        brokenCount,
        warningCount: Number(cache.warningCount ?? 0),
        validCount:   Number(cache.validCount ?? 0),
        cachedAt:     cache.cachedAt ?? null,
        brokenEntries,
      });
      totalEntriesAffected += brokenEntries.length;
    }

    return NextResponse.json({
      brokenActionTypes,
      totalBroken:          brokenActionTypes.length,
      totalEntriesAffected,
    });
  } catch (err: any) {
    console.error('[broken-expressions] GET error:', err);
    return NextResponse.json(
      { error: err?.message || 'Internal error' },
      { status: 500 },
    );
  }
}
