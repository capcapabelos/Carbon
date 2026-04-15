// app/api/studio/analyze/route.ts — v2 (workspace migration)
/**
 * Studio Analyze API — Digest generation + polling
 *
 * POST /api/studio/analyze
 *   Body: { sources: SelectedDataSource[] }
 *   → Enqueues digest job, returns { digestId, status: 'processing' }
 *   → OR if sources are small enough, runs synchronously and returns result
 *
 * GET /api/studio/analyze?digestId=xxx
 *   → Polls for job completion, returns digest result when ready
 *
 * The digest is a compact statistical summary of the selected data sources
 * that can be fed into an LLM for purpose suggestion (Capa 2).
 *
 * SYNC vs ASYNC:
 *   - ≤3 sources, all twin/knowledge → synchronous (instant, no BullMQ)
 *   - >3 sources or any datasets → async via BullMQ worker
 *   This keeps the UI snappy for simple cases while handling heavy loads.
 *
 * v2: Clerk Organizations + RLS — auth via requirePermission; userId now
 * comes from session. `workspaceId` is forwarded to the BullMQ worker so
 * downstream INSERTs into tenant-scoped tables (training_purposes,
 * training_pairs) carry workspace context.
 */

import { NextRequest, NextResponse } from 'next/server';
import { enqueueDigestJob, getDigestQueue } from '@/lib/workers/studio/digest-worker';
import type { DigestJobData } from '@/lib/workers/studio/digest-worker';
import { requirePermission } from '@/lib/graphs/auth';
import crypto from 'crypto';

// ============================================================================
// POST — Start digest generation
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { sources } = body;

  if (!sources || !Array.isArray(sources) || sources.length === 0) {
    return NextResponse.json({ error: 'sources array required (non-empty)' }, { status: 400 });
  }

  // Validate source structure
  for (const src of sources) {
    if (!src.id || !src.sourceType) {
      return NextResponse.json({
        error: 'Each source must have id and sourceType',
      }, { status: 400 });
    }
    if (!['dataset', 'knowledge', 'twin'].includes(src.sourceType)) {
      return NextResponse.json({
        error: `Invalid sourceType: ${src.sourceType}. Must be dataset, knowledge, or twin`,
      }, { status: 400 });
    }
  }

  const digestId = `digest_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;

  const jobData: DigestJobData = {
    userId,
    workspaceId,
    sources: sources.map((s: any) => ({
      id: s.id,
      name: s.name || 'Unknown',
      type: s.type || s.sourceType,
      sourceType: s.sourceType,
      count: s.count || 0,
      meta: s.meta || {},
    })),
  };

  try {
    // ── Check if we can run synchronously ──
    // Small selections without datasets are fast enough to run inline
    const hasDatasets = sources.some((s: any) => s.sourceType === 'dataset');
    const isSmall = sources.length <= 3;

    if (!hasDatasets && isSmall) {
      // Synchronous: import and run directly (no BullMQ needed)
      // Twin types + knowledge are already pre-computed, takes <200ms
      try {
        const { default: workerDb } = await import('@/lib/db/worker-pool');

        // Quick health check — if worker-pool isn't available, fall back to async
        const health = await workerDb.healthCheck();
        if (!health.alive) throw new Error('DB not available');

        // Import the processor directly
        // We'll re-implement a lightweight version here to avoid circular deps
        const result = await runSyncDigest(userId, digestId, jobData.sources);
        return NextResponse.json({ ...result, sync: true }, { status: 200 });
      } catch {
        // Fall through to async if sync fails
      }
    }

    // ── Async: enqueue to BullMQ with digestId as jobId ──
    await enqueueDigestJob(jobData, digestId);

    return NextResponse.json({
      digestId,
      status: 'processing',
      message: 'Digest generation started. Poll GET /api/studio/analyze?digestId=xxx for results.',
      estimatedMs: hasDatasets ? 3000 + (sources.length * 500) : 500,
    }, { status: 202 });

  } catch (err: any) {
    console.error('[studio/analyze] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// GET — Poll for digest results
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const digestId = sp.get('digestId');

  if (!digestId) {
    return NextResponse.json({ error: 'digestId required' }, { status: 400 });
  }

  try {
    const queue = getDigestQueue();
    const job = await queue.getJob(digestId);

    if (!job) {
      return NextResponse.json({
        digestId,
        status: 'not_found',
        error: 'Digest job not found. It may have expired.',
      }, { status: 404 });
    }

    const state = await job.getState();

    switch (state) {
      case 'completed': {
        const result = job.returnvalue;
        return NextResponse.json({
          digestId,
          status: 'completed',
          ...result,
        });
      }

      case 'failed': {
        return NextResponse.json({
          digestId,
          status: 'failed',
          error: job.failedReason || 'Unknown error during digest generation',
        }, { status: 500 });
      }

      case 'active': {
        const progress = job.progress;
        return NextResponse.json({
          digestId,
          status: 'processing',
          progress: typeof progress === 'number' ? progress : 0,
        });
      }

      case 'waiting':
      case 'delayed': {
        return NextResponse.json({
          digestId,
          status: 'queued',
        });
      }

      default: {
        return NextResponse.json({
          digestId,
          status: state || 'unknown',
        });
      }
    }
  } catch (err: any) {
    console.error('[studio/analyze] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// SYNC DIGEST — Lightweight inline processor for small non-dataset selections
// ============================================================================

async function runSyncDigest(
  userId: string,
  digestId: string,
  sources: DigestJobData['sources'],
): Promise<any> {
  const startTime = Date.now();

  const twinSources = sources.filter(s => s.sourceType === 'twin');
  const knowledgeSources = sources.filter(s => s.sourceType === 'knowledge');

  let twinTypes: any[] = [];
  let knowledge: any[] = [];

  // ── Twin types ──
  if (twinSources.length > 0) {
    try {
      const { neo4jQuery } = await import('@/lib/db/neo4j');
      const typeIds = twinSources.map(s => s.id);

      const types = await neo4jQuery<any>(
        `MATCH (ot:ObjectType {userId: $userId})
         WHERE ot.id IN $typeIds
         OPTIONAL MATCH (s:Segment {userId: $userId, parentTypeId: ot.id})
         OPTIONAL MATCH (p:Property {userId: $userId, parentTypeId: ot.id})
         OPTIONAL MATCH (ot)-[lp:RELATES_TO|LINKS]->(other:ObjectType {userId: $userId})
         WITH ot,
           collect(DISTINCT {name: s.name, percentage: s.percentage}) AS segments,
           collect(DISTINCT {name: p.name, type: p.dataType, role: p.role}) AS properties,
           collect(DISTINCT {name: other.name, relationship: type(lp)}) AS linkedTypes
         RETURN ot.id AS id, ot.name AS name,
           COALESCE(ot.instanceCount, ot.totalObjects, 0) AS instanceCount,
           COALESCE(ot.realLinkCount, ot.totalLinks, 0) AS realLinkCount,
           COALESCE(ot.healthScore, 0) AS healthScore,
           ot.riskCategory AS riskCategory, ot.flowRole AS flowRole,
           segments, properties, linkedTypes`,
        { userId, typeIds }, 'READ',
      );

      twinTypes = types.map((t: any) => {
        const toNum = (v: any) => typeof v?.toNumber === 'function' ? v.toNumber() : Number(v) || 0;
        return {
          id: t.id, name: t.name,
          instanceCount: toNum(t.instanceCount),
          realLinkCount: toNum(t.realLinkCount),
          healthScore: toNum(t.healthScore),
          riskCategory: t.riskCategory || 'healthy',
          flowRole: t.flowRole || 'isolated',
          community: 0,
          segments: (t.segments || []).filter((s: any) => s.name),
          anomalies: [],
          properties: (t.properties || []).filter((p: any) => p.name),
          linkedTypes: (t.linkedTypes || []).filter((l: any) => l.name),
        };
      });
    } catch (err: any) {
      console.warn('[studio/analyze] Twin sync failed:', err.message);
    }
  }

  // ── Knowledge ──
  // project_files is RLS-scoped at the worker-pool level via user_id (legacy
  // column); workspace RLS visibility is enforced at the API entry above. The
  // worker-pool query retains user_id scoping since it runs under a service
  // connection outside the request's Clerk JWT context.
  if (knowledgeSources.length > 0) {
    try {
      const { default: workerDb } = await import('@/lib/db/worker-pool');
      const ids = knowledgeSources.map(s => s.id);

      const { rows: files } = await workerDb.query(
        `SELECT id, name, type, metadata FROM project_files
         WHERE id = ANY($1) AND user_id = $2 AND trash_status = 'active'`,
        [ids, userId],
      );

      knowledge = files.map((f: any) => ({
        id: f.id, name: f.name, type: f.type,
        snippetCount: f.type === 'folder' ? (f.metadata?.item_count || 0) : 1,
        contentPreview: f.metadata?.content?.substring(0, 500),
        topics: f.metadata?.topics || [],
      }));
    } catch (err: any) {
      console.warn('[studio/analyze] Knowledge sync failed:', err.message);
    }
  }

  // ── Compose digest text ──
  const parts: string[] = [];

  if (twinTypes.length > 0) {
    parts.push('## SEMANTIC MODEL (Digital Twin)');
    for (const t of twinTypes) {
      parts.push(`\n### ${t.name}`);
      parts.push(`- Instances: ${t.instanceCount.toLocaleString()}, Links: ${t.realLinkCount.toLocaleString()}`);
      parts.push(`- Health: ${Math.round(t.healthScore * 100)}%, Risk: ${t.riskCategory}, Flow: ${t.flowRole}`);
      if (t.properties.length > 0) {
        parts.push(`- Properties: ${t.properties.map((p: any) => `${p.name} (${p.type})`).join(', ')}`);
      }
      if (t.segments.length > 0) {
        parts.push(`- Segments: ${t.segments.map((s: any) => `${s.name} (${s.percentage}%)`).join(', ')}`);
      }
      if (t.linkedTypes.length > 0) {
        parts.push(`- Relationships: ${t.linkedTypes.map((l: any) => `→ ${l.name} (${l.relationship})`).join(', ')}`);
      }
    }
  }

  if (knowledge.length > 0) {
    parts.push('\n## KNOWLEDGE BASE');
    for (const k of knowledge) {
      parts.push(`- ${k.type === 'folder' ? 'Folder' : 'Snippet'} "${k.name}": ${k.snippetCount} items`);
      if (k.contentPreview) parts.push(`  Preview: ${k.contentPreview.substring(0, 200)}…`);
    }
  }

  const digest = parts.join('\n');
  const durationMs = Date.now() - startTime;

  return {
    digestId,
    userId,
    digest,
    stats: {
      totalSources: sources.length,
      datasets: [],
      twinTypes,
      knowledge,
      totalRows: 0,
      totalInstances: twinTypes.reduce((s: number, t: any) => s + t.instanceCount, 0),
      totalSnippets: knowledge.reduce((s: number, k: any) => s + k.snippetCount, 0),
    },
    generatedAt: new Date().toISOString(),
    durationMs,
    status: 'completed',
  };
}
