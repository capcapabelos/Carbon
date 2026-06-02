// app/api/ml/models/[nameOrId]/configurations/route.ts
//
// POST /api/ml/models/:nameOrId/configurations
//   body: { name, description?, config: TrainV2Config }
//   → 201 { configuration: ModelConfiguration }
//
// GET /api/ml/models/:nameOrId/configurations?latest=1
//   ?latest=1 → { configuration: ModelConfiguration | null }
//   default   → { configurations: ModelConfiguration[] } (most-recent first, capped 50)
//
// Configurations are immutable snapshots of a model's training config.
// The wizard's "Save changes" hits POST here; the overview blue button
// reads the latest one and submits a run that references it.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  createConfiguration,
  getLatestConfiguration,
  listConfigurations,
  resolveOrEnsureRegisteredModel,
  findRegisteredModelLoose,
  ConfigurationValidationError,
} from '@/lib/ml/configurations';
import { registryErrorResponse } from '@/lib/ml/registry';
import { createTrainingRunV2, CreateRunV2ValidationError, WorkspaceTrainingBusyError } from '@/lib/ml/runs/create-v2';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const { nameOrId } = await params;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'name_required' }, { status: 400 });

    const description = typeof body?.description === 'string' ? body.description : null;

    try {
      // Studio passes the project_files.id as model.id (CreateMLModelModal
      // path). Resolve / lazily bridge to an ml_registered_models row so
      // the configurations stay anchored to the canonical registry id.
      const model = await resolveOrEnsureRegisteredModel(supabaseRLS, workspaceId, nameOrId, userId);
      const configuration = await createConfiguration(supabaseRLS, {
        workspaceId,
        modelId: model.id,
        name,
        description,
        config: body?.config,
        createdBy: userId,
      });

      // Foundry-parity: saving a configuration AUTO-ENQUEUES the training
      // run with a 30s grace delay — the run shows as 'queued' immediately
      // and AutoGluon runs on its own after the delay (the user can pivot
      // to a container/notebook version meanwhile). The "Start training
      // run" button promotes the delayed job to run now.
      //
      // Failures here surface as `run_warning` in the response body
      // instead of failing the whole request — the configuration is
      // already committed and the user can retry the run from the
      // overview's blue button. Migration 20261106 relaxed the
      // workspace concurrency cap to `status='running'` only.
      let pendingRun: { id: string; status: string } | null = null;
      let runWarning: { code: string; message: string } | null = null;
      try {
        const cfgBlob = configuration.config as Record<string, unknown> | undefined;
        const datasetId = typeof cfgBlob?.datasetId === 'string' ? cfgBlob.datasetId : null;
        if (!datasetId) {
          runWarning = {
            code: 'missing_dataset_id',
            message: 'Configuration has no datasetId — pending run not created.',
          };
        } else {
          // Auto-train: enqueue now but with a grace delay so the run
          // sits 'queued' before AutoGluon runs. The "Start training run"
          // button promotes the delayed job to run immediately.
          const AUTOSTART_DELAY_MS = 30_000;
          const { run } = await createTrainingRunV2(supabaseRLS, {
            workspaceId,
            userId,
            name: configuration.name,
            description: configuration.description ?? undefined,
            datasetId,
            config: configuration.config,
            modelId: model.id,
            configurationId: configuration.id,
            // Deterministic idempotency: re-saves of the SAME
            // configuration row return the same pending run instead of
            // creating duplicates.
            idempotencyKey: `cfg:${configuration.id}`,
            delayMs: AUTOSTART_DELAY_MS,
          });
          pendingRun = { id: run.id, status: run.status };
        }
      } catch (err) {
        if (err instanceof WorkspaceTrainingBusyError) {
          runWarning = { code: err.code, message: err.message };
        } else if (err instanceof CreateRunV2ValidationError) {
          runWarning = { code: 'invalid_run_config', message: err.message };
        } else {
          const message = err instanceof Error ? err.message : 'unknown';
          console.error('[configurations] pending run creation failed:', message);
          runWarning = { code: 'pending_run_failed', message };
        }
      }

      return NextResponse.json(
        { configuration, run: pendingRun, runWarning },
        { status: 201 },
      );
    } catch (err: any) {
      if (err instanceof ConfigurationValidationError) {
        return NextResponse.json(
          { error: 'invalid_config', message: err.message, issues: err.issues },
          { status: 400 },
        );
      }
      return registryErrorResponse(err);
    }
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;
    const latestOnly = request.nextUrl.searchParams.get('latest') === '1';
    const limitParam = request.nextUrl.searchParams.get('limit');
    const limit = limitParam ? Math.min(Math.max(Number(limitParam), 1), 200) : 50;

    try {
      // Read path: don't materialise a registry row just to list configs.
      // If neither an ml_registered_models nor a project_files row exists
      // under this id/name, return an empty list — the model genuinely
      // has no saved configurations yet.
      const model = await findRegisteredModelLoose(supabaseRLS, ctx.workspaceId, nameOrId);
      if (!model) {
        return NextResponse.json(latestOnly ? { configuration: null } : { configurations: [] });
      }

      if (latestOnly) {
        const configuration = await getLatestConfiguration(supabaseRLS, model.id);
        return NextResponse.json({ configuration });
      }

      const configurations = await listConfigurations(supabaseRLS, model.id, limit);
      return NextResponse.json({ configurations });
    } catch (err: unknown) {
      return registryErrorResponse(err);
    }
  });
}
