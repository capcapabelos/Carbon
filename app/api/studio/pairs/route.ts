// app/api/studio/pairs/route.ts — v6.0 (workspace migration)
/**
 * Training Pair Generation API
 *
 * POST /api/studio/pairs
 *   Receives the FULL purpose objects (not truncated 6-field versions)
 *   and enqueues a pair generation job in BullMQ.
 *
 * GET /api/studio/pairs?jobId=X
 *   Poll job status from the BullMQ queue.
 *
 * GET /api/studio/pairs?trainingRunId=Y
 *   Returns generated pairs for a training run (RLS-scoped).
 *
 * GET /api/studio/pairs?trainingRunId=Y&stats=true
 *   Returns pair generation statistics without the full pair data.
 *
 * v6.0: Clerk Organizations + RLS
 *   - Auth via requirePermission; userId/workspaceId come from the Clerk session.
 *   - training_pairs and project_files accessed through supabaseRLS.
 *   - BullMQ job payload now includes workspaceId so the worker can stamp
 *     INSERTs with tenant context.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { enqueuePairGeneration, type PairGenerationJobData } from '@/lib/workers/studio/training-pair-worker';
import type { FullPurpose } from '@/lib/workers/studio/purpose-adapter';

// ============================================================================
// VALIDATION — Zod-style but inline to avoid adding Zod to the API layer
// ============================================================================

function validatePurpose(raw: any, index: number): { valid: FullPurpose | null; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: null, error: `purposes[${index}]: must be an object` };
  }

  const id = raw.id || `purpose_${Date.now()}_${index}`;
  const title = raw.title || raw.name || '';
  const taskType = raw.taskType || raw.task_type || 'generation';
  const systemPrompt = raw.systemPrompt || raw.system_prompt || '';

  if (!title && !systemPrompt) {
    return { valid: null, error: `purposes[${index}]: title or systemPrompt required` };
  }

  return {
    valid: {
      id,
      title,
      description: raw.description || '',
      taskType,
      systemPrompt,
      inputTemplate: raw.inputTemplate || raw.input_template || '',
      outputFormat: raw.outputFormat || raw.output_format || '',
      relevantSources: raw.relevantSources || raw.relevant_sources || [],
      estimatedExamples: raw.estimatedExamples || raw.estimated_examples || 0,
      confidence: typeof raw.confidence === 'number'
        ? Math.min(1, Math.max(0, raw.confidence))
        : 0.5,
      tags: Array.isArray(raw.tags) ? raw.tags : [],
      source: raw.source === 'manual' ? 'manual' : 'auto',
    },
  };
}

function validateDataSource(raw: any, index: number): { valid: boolean; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: `dataSources[${index}]: must be an object` };
  }
  if (!raw.id) {
    return { valid: false, error: `dataSources[${index}]: id required` };
  }
  if (!['dataset', 'knowledge', 'twin'].includes(raw.sourceType)) {
    return { valid: false, error: `dataSources[${index}]: sourceType must be dataset, knowledge, or twin` };
  }
  return { valid: true };
}

// ============================================================================
// POST — Enqueue pair generation
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { trainingRunId, purposes, dataSources, config } = body;

  // ── Required fields ──
  if (!trainingRunId || typeof trainingRunId !== 'string') {
    return NextResponse.json({ error: 'trainingRunId (string) required' }, { status: 400 });
  }
  if (!purposes || !Array.isArray(purposes) || purposes.length === 0) {
    return NextResponse.json({ error: 'purposes (non-empty array) required' }, { status: 400 });
  }
  if (!dataSources || !Array.isArray(dataSources) || dataSources.length === 0) {
    return NextResponse.json({ error: 'dataSources (non-empty array) required' }, { status: 400 });
  }

  // ── Validate and normalize purposes ──
  const validatedPurposes: FullPurpose[] = [];
  const validationErrors: string[] = [];

  for (let i = 0; i < purposes.length; i++) {
    const { valid, error } = validatePurpose(purposes[i], i);
    if (valid) {
      validatedPurposes.push(valid);
    } else if (error) {
      validationErrors.push(error);
    }
  }

  if (validatedPurposes.length === 0) {
    return NextResponse.json({
      error: 'No valid purposes provided',
      details: validationErrors,
    }, { status: 400 });
  }

  // ── Validate data sources ──
  for (let i = 0; i < dataSources.length; i++) {
    const { valid, error } = validateDataSource(dataSources[i], i);
    if (!valid) {
      return NextResponse.json({ error }, { status: 400 });
    }
  }

  // ── Verify the training run exists + is visible under RLS ──
  const { data: run, error: runError } = await supabaseRLS
    .from('project_files')
    .select('id, metadata')
    .eq('id', trainingRunId)
    .single();

  if (runError || !run) {
    return NextResponse.json({
      error: 'Training run not found or unauthorized',
    }, { status: 404 });
  }

  // ── Build the job data — FullPurpose objects + workspace context ──
  const jobData: PairGenerationJobData = {
    userId,
    workspaceId,
    trainingRunId,
    purposes: validatedPurposes,
    dataSources: dataSources.map((ds: any) => ({
      id: ds.id,
      name: ds.name || ds.id,
      type: ds.type || 'file',
      sourceType: ds.sourceType as 'dataset' | 'knowledge' | 'twin',
      count: ds.count || ds.rowCount || 0,
    })),
    config: {
      maxPairsPerPurpose: config?.maxPairsPerPurpose || config?.maxPairs || 500,
      batchSize: config?.batchSize || 50,
      qualityThreshold: config?.qualityThreshold,
      enableJudge: config?.enableJudge,
      enableDedup: config?.enableDedup,
      difficultyDistribution: config?.difficultyDistribution,
      llmModel: config?.llmModel,
      judgeModel: config?.judgeModel,
      temperature: config?.temperature,
    },
  };

  // ── Enqueue the job ──
  try {
    const jobId = await enqueuePairGeneration(jobData);

    // Update run status to 'queued'
    const meta = run.metadata || {};
    await supabaseRLS
      .from('project_files')
      .update({
        metadata: {
          ...meta,
          status: 'queued',
          progress: 0,
          job_id: jobId,
          queued_at: new Date().toISOString(),
          // Persist full purposes in metadata too (with all fields)
          purposes: validatedPurposes.map(p => ({
            id: p.id,
            title: p.title,
            description: p.description,
            taskType: p.taskType,
            systemPrompt: p.systemPrompt,
            inputTemplate: p.inputTemplate,
            outputFormat: p.outputFormat,
            relevantSources: p.relevantSources,
            estimatedExamples: p.estimatedExamples,
            confidence: p.confidence,
            tags: p.tags,
            source: p.source,
          })),
          config: {
            maxPairsPerPurpose: jobData.config.maxPairsPerPurpose,
            enableJudge: jobData.config.enableJudge ?? true,
            enableDedup: jobData.config.enableDedup ?? true,
            qualityThreshold: jobData.config.qualityThreshold ?? 0.6,
          },
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', trainingRunId);

    console.log(`[Pairs] Enqueued job ${jobId} for run ${trainingRunId}: ${validatedPurposes.length} purposes, ${dataSources.length} sources`);

    return NextResponse.json({
      jobId,
      status: 'queued',
      purposes: validatedPurposes.length,
      dataSources: dataSources.length,
      config: {
        maxPairsPerPurpose: jobData.config.maxPairsPerPurpose,
        enableJudge: jobData.config.enableJudge ?? true,
        enableDedup: jobData.config.enableDedup ?? true,
      },
      validationWarnings: validationErrors.length > 0 ? validationErrors : undefined,
    }, { status: 202 });

  } catch (err: any) {
    console.error('[Pairs] Enqueue error:', err);
    return NextResponse.json({
      error: 'Failed to enqueue pair generation',
      detail: err.message,
    }, { status: 500 });
  }
}

// ============================================================================
// GET — Fetch generated pairs or stats
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  const sp = request.nextUrl.searchParams;
  const jobId = sp.get('jobId');
  const trainingRunId = sp.get('trainingRunId');
  const statsOnly = sp.get('stats') === 'true';
  const purposeId = sp.get('purposeId');
  const limit = Math.min(parseInt(sp.get('limit') || '100', 10), 1000);
  const offset = parseInt(sp.get('offset') || '0', 10);

  // ── Job status polling mode (used by PairGenerationProgress) ──
  if (jobId) {
    try {
      const { getPairQueue } = await import('@/lib/workers/studio/training-pair-worker');
      const queue = getPairQueue();
      const job = await queue.getJob(jobId);

      if (!job) {
        return NextResponse.json({ status: 'not_found', error: 'Job not found' }, { status: 404 });
      }

      const state = await job.getState();
      const progress = typeof job.progress === 'number' ? job.progress : 0;

      if (state === 'completed') {
        const result = job.returnvalue || {};
        return NextResponse.json({
          status: 'completed',
          progress: 100,
          totalPairs: result.totalPairs || 0,
          totalTokens: result.totalTokens || 0,
          avgQuality: result.avgQuality || 0,
          durationMs: result.durationMs || 0,
          breakdown: result.breakdown || {},
          qualityBreakdown: result.qualityBreakdown || null,
          difficultyBreakdown: result.difficultyBreakdown || null,
          pipelineSteps: result.pipelineSteps || null,
        });
      }

      if (state === 'failed') {
        return NextResponse.json({
          status: 'failed',
          error: job.failedReason || 'Unknown error',
        });
      }

      // Active / waiting / delayed
      return NextResponse.json({
        status: state === 'active' ? 'active' : 'queued',
        progress,
      });

    } catch (err: any) {
      console.error('[Pairs] Job status error:', err);
      return NextResponse.json({ status: 'error', error: err.message }, { status: 500 });
    }
  }

  // ── Standard query mode — requires trainingRunId ──
  if (!trainingRunId) {
    return NextResponse.json({ error: 'trainingRunId required' }, { status: 400 });
  }

  // ── Stats mode: return counts and quality metrics ──
  if (statsOnly) {
    const { data: stats, error } = await supabaseRLS
      .rpc('get_training_pair_stats', {
        p_training_run_id: trainingRunId,
        p_user_id: userId,
      })
      .single();

    // Fallback if RPC doesn't exist
    if (error) {
      const { data: pairs, error: countError } = await supabaseRLS
        .from('training_pairs')
        .select('quality_score, token_count, metadata', { count: 'exact' })
        .eq('training_run_id', trainingRunId);

      if (countError) {
        return NextResponse.json({ error: countError.message }, { status: 500 });
      }

      const count = pairs?.length || 0;
      const avgQuality = count > 0
        ? Math.round((pairs!.reduce((s, p) => s + (p.quality_score || 0), 0) / count) * 100) / 100
        : 0;
      const totalTokens = pairs?.reduce((s, p) => s + (p.token_count || 0), 0) || 0;

      // Count by phase
      const phaseCounts = { seed: 0, expand: 0, diversify: 0 };
      const difficultyCounts = { easy: 0, medium: 0, hard: 0 };
      for (const p of pairs || []) {
        const meta = typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata;
        const phase = meta?.phase || 'expand';
        if (phase in phaseCounts) phaseCounts[phase as keyof typeof phaseCounts]++;
        const diff = meta?.difficulty || 'medium';
        if (diff in difficultyCounts) difficultyCounts[diff as keyof typeof difficultyCounts]++;
      }

      return NextResponse.json({
        totalPairs: count,
        avgQuality,
        totalTokens,
        phaseBreakdown: phaseCounts,
        difficultyBreakdown: difficultyCounts,
      });
    }

    return NextResponse.json(stats);
  }

  // ── Full pairs mode ──
  let query = supabaseRLS
    .from('training_pairs')
    .select('*', { count: 'exact' })
    .eq('training_run_id', trainingRunId)
    .order('pair_index', { ascending: true })
    .range(offset, offset + limit - 1);

  if (purposeId) {
    query = query.eq('purpose_id', purposeId);
  }

  const { data: pairs, error, count } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    pairs: pairs || [],
    total: count || 0,
    offset,
    limit,
    hasMore: (count || 0) > offset + limit,
  });
}
