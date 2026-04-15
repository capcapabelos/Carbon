// app/api/studio/train/route.ts — v2.0 (workspace migration)
/**
 * Training Orchestrator API — Start, monitor, and manage real fine-tuning jobs
 *
 * POST /api/studio/train
 *   Body: { trainingRunId, apiKey, config? }
 *   → Exports active pairs as JSONL
 *   → Uploads to provider (OpenAI / Vertex / Together)
 *   → Creates fine-tuning job
 *   → Saves external job ID in training run metadata
 *   → Returns { externalJobId, provider, estimatedCost }
 *
 * GET /api/studio/train?trainingRunId=Y
 *   → Polls external job status from provider
 *   → Returns normalized { status, progress, metrics, fineTunedModelId }
 *
 * DELETE /api/studio/train?trainingRunId=Y
 *   → Cancels the external fine-tuning job
 *
 * SECURITY:
 *   - API keys are passed per-request, NOT stored in our DB
 *   - Each user provides their own provider API key
 *   - Keys are used only for the duration of the request
 *   - We never log or persist API keys
 *
 * v2.0: Clerk Organizations + RLS
 *   - Auth via requirePermission; userId/workspaceId come from the Clerk session.
 *   - project_files and training_pairs accessed through supabaseRLS — tenancy
 *     enforced by Postgres RLS. Redundant `.eq('user_id', userId)` filters removed.
 *   - BullMQ poll payload now includes workspaceId for downstream workers.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getProvider,
  resolveProviderName,
  estimateCost,
  type ProviderName,
  type TrainingConfig,
  type ExternalJobStatus,
} from '@/lib/training/providers';
import { cacheApiKey, enqueuePollSingle } from '@/lib/workers/studio/training-status-worker';

// ============================================================================
// POST — Start fine-tuning
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { trainingRunId, apiKey, config } = body;

  if (!trainingRunId) {
    return NextResponse.json({ error: 'trainingRunId required' }, { status: 400 });
  }

  if (!apiKey) {
    return NextResponse.json({ error: 'apiKey required — provide your provider API key' }, { status: 400 });
  }

  try {
    // ── 1. Fetch training run metadata (RLS-scoped) ──
    const { data: run, error: runErr } = await supabaseRLS
      .from('project_files')
      .select('id, name, metadata')
      .eq('id', trainingRunId)
      .eq('type', 'training_run')
      .single();

    if (runErr || !run) {
      return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
    }

    const meta = run.metadata || {};

    // Check if already training
    if (meta.training_job?.externalJobId && meta.training_job?.status === 'running') {
      return NextResponse.json({
        error: 'Training already in progress',
        externalJobId: meta.training_job.externalJobId,
      }, { status: 409 });
    }

    // ── 2. Resolve provider ──
    const providerName = resolveProviderName(meta.provider || 'openai');
    const provider = getProvider(providerName);

    // ── 3. Export active pairs as JSONL (RLS-scoped) ──
    const { data: pairs, error: pairsErr } = await supabaseRLS
      .from('training_pairs')
      .select('messages')
      .eq('training_run_id', trainingRunId)
      .eq('status', 'active')
      .order('pair_index');

    if (pairsErr) {
      return NextResponse.json({ error: `Failed to fetch pairs: ${pairsErr.message}` }, { status: 500 });
    }

    if (!pairs || pairs.length === 0) {
      return NextResponse.json({ error: 'No active training pairs. Generate and curate pairs before training.' }, { status: 400 });
    }

    // Build JSONL
    const jsonlLines = pairs.map(row => JSON.stringify({ messages: row.messages }));
    const jsonlContent = jsonlLines.join('\n');

    // Calculate total tokens (rough estimate: 1 token ≈ 4 chars)
    const totalChars = jsonlContent.length;
    const estimatedTokens = Math.ceil(totalChars / 4);

    // ── 4. Split validation set if configured ──
    const validationSplit = config?.validationSplit || 0;
    let trainingJsonl = jsonlContent;
    let validationJsonl: string | null = null;

    if (validationSplit > 0 && validationSplit < 0.5 && pairs.length >= 20) {
      const splitIdx = Math.floor(pairs.length * (1 - validationSplit));
      const trainingLines = jsonlLines.slice(0, splitIdx);
      const validationLines = jsonlLines.slice(splitIdx);
      trainingJsonl = trainingLines.join('\n');
      validationJsonl = validationLines.join('\n');
    }

    // ── 5. Estimate cost ──
    const epochs = config?.epochs || meta.config?.epochs || 3;
    const costEstimate = estimateCost(
      providerName,
      meta.base_model || '',
      estimatedTokens,
      epochs,
    );

    // ── 6. Upload training file to provider ──
    const fileName = `training_${run.name.replace(/\s+/g, '_')}_${Date.now()}.jsonl`;
    const uploadResult = await provider.uploadTrainingFile(trainingJsonl, fileName, apiKey);

    // Upload validation file if split
    let validationFileId: string | null = null;
    if (validationJsonl) {
      const valUpload = await provider.uploadTrainingFile(
        validationJsonl,
        `validation_${run.name.replace(/\s+/g, '_')}_${Date.now()}.jsonl`,
        apiKey,
      );
      validationFileId = valUpload.fileId;
    }

    // ── 7. Create fine-tuning job ──
    // Resolve the actual API model string:
    //   - New wizard (v5+): meta.base_model is already the API string (e.g. "gpt-4.1-mini-2025-04-14")
    //   - Old wizard (v4):  meta.base_model is the display name (e.g. "GPT-4o mini")
    //   - TrainingPanel config override: config.baseModel
    const rawModel = config?.baseModel || meta.base_model || 'gpt-4.1-mini';
    const trainingConfig: TrainingConfig = {
      baseModel: rawModel,
      method: (config?.method as any) || 'sft',
      epochs,
      learningRateMultiplier: config?.learningRateMultiplier || undefined,
      batchSize: config?.batchSize || 'auto',
      suffix: run.name.replace(/\s+/g, '-').toLowerCase().slice(0, 18),
    };

    const jobResult = await provider.createJob(
      uploadResult.fileId,
      validationFileId,
      trainingConfig,
      apiKey,
    );

    // ── 8. Save job info to training run metadata ──
    const trainingJob = {
      externalJobId: jobResult.externalJobId,
      provider: providerName,
      status: 'queued' as ExternalJobStatus,
      startedAt: new Date().toISOString(),
      trainingFileId: uploadResult.fileId,
      validationFileId,
      config: trainingConfig,
      costEstimate: costEstimate.estimatedCostUsd,
      pairCount: pairs.length,
      estimatedTokens,
      fineTunedModelId: null,
      completedAt: null,
      metrics: null,
      error: null,
      workspaceId,
    };

    const updatedMeta = {
      ...meta,
      status: 'training',
      progress: 5,
      training_job: trainingJob,
      started_at: meta.started_at || new Date().toISOString(),
    };

    await supabaseRLS
      .from('project_files')
      .update({ metadata: updatedMeta, updated_at: new Date().toISOString() })
      .eq('id', trainingRunId);

    // Cache API key for the status polling worker (encrypted, 24h TTL)
    await cacheApiKey(trainingRunId, apiKey);

    // Trigger an immediate first poll (don't wait for the 30s schedule).
    // Worker uses trainingRunId + userId to look up the run; workspaceId
    // is stamped in metadata for any downstream INSERTs.
    await enqueuePollSingle(trainingRunId, userId, workspaceId).catch(() => {});

    console.log(`[Train] Started ${providerName} job ${jobResult.externalJobId} for run ${trainingRunId} (${pairs.length} pairs, ~$${costEstimate.estimatedCostUsd})`);

    return NextResponse.json({
      externalJobId: jobResult.externalJobId,
      provider: providerName,
      pairCount: pairs.length,
      estimatedTokens,
      estimatedCost: costEstimate,
      config: trainingConfig,
      message: `Fine-tuning job started on ${providerName}`,
    }, { status: 202 });

  } catch (err: any) {
    console.error('[Train] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// GET — Poll training status
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const trainingRunId = sp.get('trainingRunId');
  const apiKey = sp.get('apiKey'); // passed as query param for polling

  if (!trainingRunId) {
    return NextResponse.json({ error: 'trainingRunId required' }, { status: 400 });
  }

  try {
    // Fetch training run (RLS-scoped)
    const { data: run, error } = await supabaseRLS
      .from('project_files')
      .select('metadata')
      .eq('id', trainingRunId)
      .single();

    if (error || !run) {
      return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
    }

    const meta = run.metadata || {};
    const job = meta.training_job;

    if (!job?.externalJobId) {
      return NextResponse.json({
        status: 'not_started',
        message: 'No fine-tuning job has been started for this run.',
      });
    }

    // If no API key provided, return cached status from metadata
    if (!apiKey) {
      return NextResponse.json({
        status: job.status || 'unknown',
        progress: meta.progress || 0,
        provider: job.provider,
        externalJobId: job.externalJobId,
        fineTunedModelId: job.fineTunedModelId || null,
        metrics: job.metrics || null,
        costEstimate: job.costEstimate || null,
        pairCount: job.pairCount || 0,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        error: job.error,
        cached: true,
      });
    }

    // Poll the provider for fresh status
    const provider = getProvider(job.provider as ProviderName);
    const status = await provider.getJobStatus(job.externalJobId, apiKey);

    // Update metadata with fresh status
    const needsUpdate =
      status.status !== job.status ||
      status.progress !== meta.progress ||
      status.fineTunedModelId !== job.fineTunedModelId;

    if (needsUpdate) {
      const updatedJob = {
        ...job,
        status: status.status,
        fineTunedModelId: status.fineTunedModelId,
        metrics: status.metrics,
        error: status.error,
        ...(status.status === 'succeeded' ? { completedAt: new Date().toISOString() } : {}),
      };

      const updatedMeta = {
        ...meta,
        status: status.status === 'succeeded' ? 'ready' : status.status === 'failed' ? 'failed' : 'training',
        progress: status.progress,
        training_job: updatedJob,
        ...(status.status === 'succeeded' ? { completed_at: new Date().toISOString() } : {}),
        ...(status.fineTunedModelId ? {
          metrics: {
            ...meta.metrics,
            fine_tuned_model_id: status.fineTunedModelId,
            training_loss: status.metrics?.trainingLoss,
            validation_loss: status.metrics?.validationLoss,
          },
        } : {}),
      };

      await supabaseRLS
        .from('project_files')
        .update({ metadata: updatedMeta, updated_at: new Date().toISOString() })
        .eq('id', trainingRunId);
    }

    return NextResponse.json({
      status: status.status,
      progress: status.progress,
      provider: job.provider,
      externalJobId: job.externalJobId,
      fineTunedModelId: status.fineTunedModelId,
      trainedTokens: status.trainedTokens,
      epochs: status.epochs,
      metrics: status.metrics,
      costEstimate: job.costEstimate,
      pairCount: job.pairCount,
      startedAt: job.startedAt,
      completedAt: status.status === 'succeeded' ? (job.completedAt || new Date().toISOString()) : null,
      error: status.error,
      estimatedFinish: status.estimatedFinish,
      cached: false,
    });

  } catch (err: any) {
    console.error('[Train] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Cancel training job
// ============================================================================

export async function DELETE(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const trainingRunId = sp.get('trainingRunId');
  const apiKey = sp.get('apiKey');

  if (!trainingRunId || !apiKey) {
    return NextResponse.json({ error: 'trainingRunId and apiKey required' }, { status: 400 });
  }

  try {
    const { data: run, error } = await supabaseRLS
      .from('project_files')
      .select('metadata')
      .eq('id', trainingRunId)
      .single();

    if (error || !run) {
      return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
    }

    const job = run.metadata?.training_job;
    if (!job?.externalJobId) {
      return NextResponse.json({ error: 'No active training job to cancel' }, { status: 400 });
    }

    const provider = getProvider(job.provider as ProviderName);
    const cancelled = await provider.cancelJob(job.externalJobId, apiKey);

    if (cancelled) {
      const updatedMeta = {
        ...run.metadata,
        status: 'failed',
        training_job: {
          ...job,
          status: 'cancelled',
          completedAt: new Date().toISOString(),
          error: 'Cancelled by user',
        },
      };

      await supabaseRLS
        .from('project_files')
        .update({ metadata: updatedMeta, updated_at: new Date().toISOString() })
        .eq('id', trainingRunId);
    }

    return NextResponse.json({
      cancelled,
      externalJobId: job.externalJobId,
      provider: job.provider,
    });

  } catch (err: any) {
    console.error('[Train] DELETE error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
