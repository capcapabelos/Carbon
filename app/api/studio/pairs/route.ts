// app/api/studio/pairs/route.ts
/**
 * Training Pairs API — Generate, query, and export training pairs
 *
 * POST /api/studio/pairs
 *   Body: { userId, trainingRunId, purposes, dataSources, config? }
 *   → Enqueues pair generation job
 *   → Returns { jobId, status: 'processing' }
 *
 * GET /api/studio/pairs?userId=X&trainingRunId=Y
 *   → Returns training pairs for a run (paginated)
 *   → Supports: page, pageSize, purposeId, minQuality, status filters
 *
 * GET /api/studio/pairs?userId=X&trainingRunId=Y&format=jsonl
 *   → Exports pairs as OpenAI-compatible JSONL
 *
 * GET /api/studio/pairs?userId=X&trainingRunId=Y&stats=true
 *   → Returns aggregate stats (counts, quality distribution, token totals)
 *
 * PUT /api/studio/pairs
 *   Body: { userId, pairId, updates: { status?, flagged?, validated?, quality_score? } }
 *   → Update individual pair (for human review)
 *
 * DELETE /api/studio/pairs?userId=X&trainingRunId=Y&scope=low_quality&threshold=0.3
 *   → Bulk exclude low-quality pairs
 */

import { NextRequest, NextResponse } from 'next/server';
import { enqueuePairGeneration, getPairQueue } from '@/lib/workers/studio/training-pair-worker';
import type { PairGenerationJobData } from '@/lib/workers/studio/training-pair-worker';
import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// POST — Start pair generation
// ============================================================================

export async function POST(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, trainingRunId, purposes, dataSources, config } = body;

  if (!userId || !trainingRunId) {
    return NextResponse.json({ error: 'userId and trainingRunId required' }, { status: 400 });
  }

  if (!purposes || !Array.isArray(purposes) || purposes.length === 0) {
    return NextResponse.json({ error: 'purposes array required' }, { status: 400 });
  }

  if (!dataSources || !Array.isArray(dataSources) || dataSources.length === 0) {
    return NextResponse.json({ error: 'dataSources array required' }, { status: 400 });
  }

  try {
    const jobData: PairGenerationJobData = {
      userId,
      trainingRunId,
      purposes,
      dataSources,
      config: {
        maxPairsPerPurpose: config?.maxPairsPerPurpose || 500,
        batchSize: config?.batchSize || 15,
      },
    };

    const jobId = await enqueuePairGeneration(jobData);

    return NextResponse.json({
      jobId,
      trainingRunId,
      status: 'processing',
      message: 'Training pair generation started.',
    }, { status: 202 });
  } catch (err: any) {
    console.error('[studio/pairs] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// GET — Query pairs, export, or stats
// ============================================================================

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const trainingRunId = sp.get('trainingRunId');
  const format = sp.get('format');
  const stats = sp.get('stats') === 'true';
  const jobId = sp.get('jobId');

  if (!userId && !jobId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  // ── Poll job status (no userId needed) ──
  if (jobId) {
    try {
      const queue = getPairQueue();
      const job = await queue.getJob(jobId);
      if (!job) return NextResponse.json({ status: 'not_found' }, { status: 404 });

      const state = await job.getState();
      if (state === 'completed') {
        return NextResponse.json({ status: 'completed', ...job.returnvalue });
      }
      if (state === 'failed') {
        return NextResponse.json({ status: 'failed', error: job.failedReason }, { status: 500 });
      }
      return NextResponse.json({
        status: state,
        progress: typeof job.progress === 'number' ? job.progress : 0,
      });
    } catch (err: any) {
      return NextResponse.json({ error: err.message }, { status: 500 });
    }
  }

  if (!trainingRunId) {
    return NextResponse.json({ error: 'trainingRunId or jobId required' }, { status: 400 });
  }

  // ── Stats ──
  if (stats) {
    const { data: statsData, error } = await supabaseAdmin.rpc('training_pairs_stats', {
      p_training_run_id: trainingRunId,
      p_user_id: userId,
    }).single();

    // Fallback if RPC doesn't exist
    if (error) {
      const { data: countData } = await supabaseAdmin
        .from('training_pairs')
        .select('quality_score, token_count, status, purpose_id', { count: 'exact' })
        .eq('training_run_id', trainingRunId)
        .eq('user_id', userId);

      const pairs = countData || [];
      const active = pairs.filter(p => p.status === 'active');
      const totalTokens = active.reduce((s: number, p: any) => s + (p.token_count || 0), 0);
      const avgQuality = active.length > 0
        ? active.reduce((s: number, p: any) => s + (p.quality_score || 0), 0) / active.length
        : 0;

      // Quality distribution
      const qualityBuckets = { excellent: 0, good: 0, fair: 0, poor: 0 };
      for (const p of active) {
        const q = p.quality_score || 0;
        if (q >= 0.8) qualityBuckets.excellent++;
        else if (q >= 0.6) qualityBuckets.good++;
        else if (q >= 0.4) qualityBuckets.fair++;
        else qualityBuckets.poor++;
      }

      // Per-purpose breakdown
      const purposeMap: Record<string, number> = {};
      for (const p of active) {
        purposeMap[p.purpose_id] = (purposeMap[p.purpose_id] || 0) + 1;
      }

      return NextResponse.json({
        totalPairs: pairs.length,
        activePairs: active.length,
        excludedPairs: pairs.length - active.length,
        totalTokens,
        avgQuality: Math.round(avgQuality * 100) / 100,
        qualityDistribution: qualityBuckets,
        perPurpose: purposeMap,
        estimatedCost: {
          openai_4o_mini: `$${(totalTokens * 8 / 1_000_000).toFixed(2)}`,
          openai_4o: `$${(totalTokens * 25 / 1_000_000).toFixed(2)}`,
          anthropic_haiku: `$${(totalTokens * 1 / 1_000_000).toFixed(2)}`,
        },
      });
    }

    return NextResponse.json(statsData);
  }

  // ── Export as JSONL ──
  if (format === 'jsonl') {
    const { data, error } = await supabaseAdmin
      .from('training_pairs')
      .select('messages')
      .eq('training_run_id', trainingRunId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('pair_index');

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const jsonl = (data || [])
      .map(row => JSON.stringify({ messages: row.messages }))
      .join('\n');

    return new NextResponse(jsonl, {
      headers: {
        'Content-Type': 'application/jsonl',
        'Content-Disposition': `attachment; filename="training_${trainingRunId}.jsonl"`,
      },
    });
  }

  // ── Paginated query ──
  const page = parseInt(sp.get('page') || '0', 10);
  const pageSize = Math.min(parseInt(sp.get('pageSize') || '50', 10), 200);
  const purposeId = sp.get('purposeId');
  const minQuality = sp.get('minQuality') ? parseFloat(sp.get('minQuality')!) : null;
  const statusFilter = sp.get('status') || 'active';

  let query = supabaseAdmin
    .from('training_pairs')
    .select('*', { count: 'exact' })
    .eq('training_run_id', trainingRunId)
    .eq('user_id', userId)
    .eq('status', statusFilter)
    .order('pair_index');

  if (purposeId) query = query.eq('purpose_id', purposeId);
  if (minQuality !== null) query = query.gte('quality_score', minQuality);

  const { data, error, count } = await query.range(
    page * pageSize,
    (page + 1) * pageSize - 1,
  );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    pairs: data || [],
    total: count || 0,
    page,
    pageSize,
    hasMore: (page + 1) * pageSize < (count || 0),
  });
}

// ============================================================================
// PUT — Update individual pair (human review)
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, pairId, updates } = body;
  if (!userId || !pairId || !updates) {
    return NextResponse.json({ error: 'userId, pairId, updates required' }, { status: 400 });
  }

  const allowed = ['status', 'flagged', 'flag_reason', 'validated', 'validation_note', 'quality_score', 'messages'];
  const safe: Record<string, any> = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) safe[key] = updates[key];
  }

  if (Object.keys(safe).length === 0) {
    return NextResponse.json({ error: 'No valid fields' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('training_pairs')
    .update(safe)
    .eq('id', pairId)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ pair: data });
}

// ============================================================================
// DELETE — Bulk exclude low-quality pairs
// ============================================================================

export async function DELETE(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const trainingRunId = sp.get('trainingRunId');
  const scope = sp.get('scope');
  const threshold = parseFloat(sp.get('threshold') || '0.3');

  if (!userId || !trainingRunId) {
    return NextResponse.json({ error: 'userId and trainingRunId required' }, { status: 400 });
  }

  if (scope === 'low_quality') {
    const { data, error } = await supabaseAdmin
      .from('training_pairs')
      .update({ status: 'excluded' })
      .eq('training_run_id', trainingRunId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .lt('quality_score', threshold)
      .select('id');

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      excluded: data?.length || 0,
      threshold,
      message: `${data?.length || 0} pairs excluded with quality < ${threshold}`,
    });
  }

  return NextResponse.json({ error: 'scope required (low_quality)' }, { status: 400 });
}