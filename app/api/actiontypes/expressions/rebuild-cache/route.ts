// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/expressions/rebuild-cache/route.ts
//
// Fase 5.6 — Rebuild masivo del expression_cache.
//
// Uso
// ───
// Disparado manualmente post-deploy por un workspace admin para
// backfillear action_types pre-Fase 5 (que nunca pasaron por el
// validator en save) + re-validar tras cambios en el engine.
//
// Admin-only — cambiar el cache de todas las action_types del
// workspace es operación sensible (puede surfacear nuevos broken
// que antes se escondían).
//
// Idempotente — re-correr sin daño; cada action_type se revalida
// con la expresión actual de su config/submission.
//
// Response shape:
//   {
//     scanned: N,
//     updated: N,
//     withExpressions: N,
//     withBroken: N,
//     skipped: N,
//     failed: N,
//     durationMs: N,
//     errors: [{ id, name, message }]
//   }
// ═══════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requireWorkspace } from '@/lib/graphs/auth';
import { validateActionTypeExpressions } from '@/lib/transformations';

export async function POST() {
  const auth = await requireWorkspace();
  if (!auth.ok) return auth.response;

  if (auth.role !== 'owner' && auth.role !== 'admin') {
    return NextResponse.json(
      {
        error:        'insufficient_role',
        message:      `Only workspace owners/admins can rebuild expression caches. Current role: '${auth.role}'.`,
        requiredRole: 'admin',
      },
      { status: 403 },
    );
  }

  const t0 = Date.now();

  try {
    const { data: rows, error } = await supabaseRLS
      .from('action_types')
      .select('id, name, config, submission')
      .eq('workspace_id', auth.workspaceId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const all = rows ?? [];
    let updated         = 0;
    let withExpressions = 0;
    let withBroken      = 0;
    let skipped         = 0;
    let failed          = 0;
    const errors: Array<{ id: string; name: string; message: string }> = [];

    for (const r of all) {
      const id   = (r as any).id   as string;
      const name = (r as any).name as string;
      try {
        const report = validateActionTypeExpressions({
          config:     (r as any).config     ?? null,
          submission: (r as any).submission ?? null,
        });

        // No hay expresiones → aseguramos cache null (consistencia del invariant).
        if (!report.expressionCache) {
          const { error: upErr } = await supabaseRLS
            .from('action_types')
            .update({ expression_cache: null })
            .eq('id', id);
          if (upErr) throw new Error(upErr.message);
          skipped += 1;
          continue;
        }

        withExpressions += 1;
        if (report.brokenCount > 0) withBroken += 1;

        const { error: upErr } = await supabaseRLS
          .from('action_types')
          .update({ expression_cache: report.expressionCache })
          .eq('id', id);
        if (upErr) throw new Error(upErr.message);
        updated += 1;
      } catch (err: any) {
        failed += 1;
        errors.push({ id, name, message: err?.message ?? String(err) });
      }
    }

    return NextResponse.json({
      scanned:          all.length,
      updated,
      withExpressions,
      withBroken,
      skipped,
      failed,
      durationMs:       Date.now() - t0,
      errors:           errors.slice(0, 50),  // cap response size
    });
  } catch (err: any) {
    console.error('[rebuild-cache] POST error:', err);
    return NextResponse.json(
      { error: err?.message || 'Internal error' },
      { status: 500 },
    );
  }
}
