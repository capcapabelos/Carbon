// app/api/pipelines/[id]/transforms/preview/route.ts
//
// POST /api/pipelines/<id>/transforms/preview
//   Body: { inputDatasetId, widgets, limit? }
//   →     { rows, schema, rowCount }
//
// Phase G — read-only "what would this stack produce?" preview. Runs
// the compiled chain inside a READ ONLY transaction, capped to
// `limit` rows (default 100), and returns the resulting tuples plus
// the inferred schema. No materialization, no side effects.
//
// Differs from /run:
//   - Uses `requireApplied: false` so a draft widget being
//     configured shows up in the chain (the user wants feedback
//     BEFORE applying).
//   - Doesn't INSERT anything into `dataset_rows`.
//   - Uses the existing `executeReadOnlyQuery` pool (separate from
//     the runtime pool to avoid contention with materializations).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { compileStack } from '@/lib/pipelines/sqlCompiler';
import { buildSourceCTE, combineSourceWithChain } from '@/lib/pipelines/sourceCte';
import { resolveSqlSource, hydratedFrom } from '@/lib/lakehouse/sql-source-hydration';
import { executePipelineReadOnly, getRuntimeCapabilities } from '@/lib/pipelines/runtime';
import type { WidgetState } from '@/lib/pipelines/transformSpecs';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) {
      return NextResponse.json({ error: 'pipeline_id_required' }, { status: 400 });
    }

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const inputDatasetId = String(body?.inputDatasetId ?? '').trim();
    const widgets = Array.isArray(body?.widgets) ? (body.widgets as WidgetState[]) : null;
    const requestedLimit = Number(body?.limit ?? DEFAULT_LIMIT);
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(requestedLimit)))
      : DEFAULT_LIMIT;

    if (!inputDatasetId) {
      return NextResponse.json({ error: 'inputDatasetId_required' }, { status: 400 });
    }
    if (!widgets || widgets.length === 0) {
      return NextResponse.json({ error: 'widgets_required' }, { status: 400 });
    }

    // Pipeline → workspace check.
    const { data: pipeline, error: pipelineErr } = await supabaseRLS
      .from('pipelines')
      .select('id, workspace_id')
      .eq('id', pipelineId)
      .maybeSingle<{ id: string; workspace_id: string }>();
    if (pipelineErr) {
      return NextResponse.json(
        { error: 'pipeline_lookup_failed', message: pipelineErr.message },
        { status: 500 },
      );
    }
    if (!pipeline) {
      return NextResponse.json({ error: 'pipeline_not_found' }, { status: 404 });
    }
    if (pipeline.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'pipeline_not_in_workspace' }, { status: 403 });
    }

    // Input dataset → schema + workspace check.
    const { data: dataset, error: datasetErr } = await supabaseRLS
      .from('datasets')
      .select('id, workspace_id, schema')
      .eq('id', inputDatasetId)
      .maybeSingle<{ id: string; workspace_id: string; schema: SchemaColumn[] | null }>();
    if (datasetErr) {
      return NextResponse.json(
        { error: 'dataset_lookup_failed', message: datasetErr.message },
        { status: 500 },
      );
    }
    if (!dataset) {
      return NextResponse.json({ error: 'dataset_not_found' }, { status: 404 });
    }
    if (dataset.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'dataset_not_in_workspace' }, { status: 403 });
    }

    // Effective-schema lookup mirrors /api/datasets/<id>/effective-schema:
    // when this dataset is the output of an upstream artifact (transform
    // path / join / split), prefer the artifact's
    // `transform_paths.output_schema`. That field is written atomically
    // with the row's contents in Phase B of the upstream's Apply, so it
    // is always in lock-step with what the materialised rows actually
    // contain. The `datasets.schema` fallback covers raw datasets and
    // the brief window before an upstream's first successful Apply.
    let inputSchema: SchemaColumn[] = dataset.schema ?? [];
    const { data: ownerRows } = await supabaseRLS
      .from('transform_paths')
      .select('output_schema')
      .eq('output_dataset_id', inputDatasetId)
      .limit(1);
    const ownerOutputSchema = (ownerRows ?? [])[0]?.output_schema as SchemaColumn[] | null | undefined;
    if (Array.isArray(ownerOutputSchema) && ownerOutputSchema.length > 0) {
      inputSchema = ownerOutputSchema;
    }
    if (inputSchema.length === 0) {
      return NextResponse.json(
        { error: 'dataset_empty_schema', message: 'Input dataset has no schema to project' },
        { status: 422 },
      );
    }

    try {
      // Compile every widget the client sent (drafts included) — the
      // user wants to see what the in-progress widget produces before
      // committing to Apply.
      // Phase 5 — pass runtime capabilities so capability-missing
      // transforms surface as MISSING_CAPABILITY in the preview's
      // compileErrors instead of opaque PG runtime errors.
      const capabilities = await getRuntimeCapabilities();
      const compiled = compileStack(widgets, '__source__', inputSchema, {
        requireApplied: false,
        capabilities,
      });

      // Refuse to execute when any widget failed to compile. The chain
      // would either produce wrong results (skipped widgets silently
      // missing) or throw at the SQL layer with a less actionable
      // message. Surface compile errors per-widget so the UI can light
      // up the offending widget's indicator.
      if (compiled.compileErrors.size > 0) {
        const errorsByWidget: Record<string, string> = {};
        for (const [widgetId, msg] of compiled.compileErrors) {
          errorsByWidget[widgetId] = msg;
        }
        return NextResponse.json(
          {
            error: 'compile_errors',
            message: 'One or more widgets failed to compile. Fix them and retry.',
            compileErrors: errorsByWidget,
          },
          { status: 422 },
        );
      }

      // Wrap with the JSONB→typed projection + LIMIT.
      //
      // D·1 · El preview leía `dataset_rows` por el defecto de `buildSourceCTE`. Ese
      // defecto ya no existe, y aquí no vale la hidratación a TEMP del linchpin: esto
      // corre en `BEGIN READ ONLY`. Se usa la otra primitiva —`resolveSqlSource` +
      // `hydratedFrom`, un `jsonb_to_recordset` inline, función pura— que es la misma
      // que ya emplean el SQL Editor y dashboards. `$1` deja de ser el datasetId y pasa
      // a ser el jsonb de las filas.
      const plan = await resolveSqlSource(inputDatasetId, 'pipeline.preview', ctx.workspaceId ?? null);
      const sourceCte = buildSourceCTE(inputSchema, undefined, { fromClause: hydratedFrom(1) });
      const { ctes, finalSelect } = combineSourceWithChain(sourceCte, compiled.sql);
      const fullSql =
        `WITH ${ctes}\n` +
        `${finalSelect}\nLIMIT ${limit}`;

      const result = await executePipelineReadOnly(fullSql, [plan.param]);

      // T1.2 — for any runtime fallback in the chain (lenient casts,
      // lenient JSON parse, unmapped Map values, …), count rows whose
      // input value triggered the fallback. Batched into one query
      // against the same WITH stack so we don't re-project the input
      // multiple times.
      const fallbackChecks: Array<{
        alias: string;
        sql: string;
        widgetId: string;
        column: string;
      }> = [];
      for (const step of compiled.steps) {
        if (!step.runtimeFallbacks) continue;
        for (const fb of step.runtimeFallbacks) {
          const alias = `__fb_${fallbackChecks.length}__`;
          fallbackChecks.push({
            alias,
            sql: `(SELECT COUNT(*)::bigint FROM ${step.inputCteName} WHERE ${fb.failPredicate}) AS ${alias}`,
            widgetId: step.widgetId,
            column: fb.column,
          });
        }
      }

      let fallbackCounts: Record<string, Record<string, number>> = {};
      if (fallbackChecks.length > 0) {
        const fallbackSql =
          `WITH ${ctes}\n` +
          `SELECT ${fallbackChecks.map((c) => c.sql).join(',\n       ')}`;
        try {
          const fallbackRes = await executePipelineReadOnly(fallbackSql, [inputDatasetId]);
          const counts = fallbackRes.rows[0] ?? {};
          for (const c of fallbackChecks) {
            const n = Number((counts as Record<string, unknown>)[c.alias] ?? 0);
            if (!Number.isFinite(n) || n <= 0) continue;
            if (!fallbackCounts[c.widgetId]) fallbackCounts[c.widgetId] = {};
            fallbackCounts[c.widgetId][c.column] = n;
          }
        } catch (countErr) {
          // The main preview already succeeded — failing to compute
          // counts shouldn't break the response. Surface as empty.
          console.warn('[transforms/preview] fallback counts failed:', (countErr as Error)?.message);
          fallbackCounts = {};
        }
      }

      return NextResponse.json({
        rows: result.rows,
        schema: compiled.outputSchema,
        rowCount: result.rowCount,
        fallbackCounts,
      });
    } catch (err: any) {
      const message = err?.message ?? 'Preview failed';
      const pgCode = err?.code as string | undefined;
      const status = pgCode ? 422 : 400;
      return NextResponse.json(
        { error: 'preview_failed', message, pgCode },
        { status },
      );
    }
  });
}

