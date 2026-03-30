// app/api/model/twin/route.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin API v11.0 — Knowledge Sync Reactor
// ═══════════════════════════════════════════════════════════════════
//
// v11.0 CHANGES (from v10.0):
// ─────────────────────────────────────────────────────────────────
// ADDED:
//   - GET 'scaffold-status': Returns scaffold generation counter +
//     last indexed timestamp. Frontend polls this every 10s to detect
//     when new Knowledge data is available. Single metadata read.
//   - POST 'refresh-knowledge': Two modes:
//       mode='quick' — Tier 1 structural refresh (~2s). Updates
//         object counts + re-scaffolds with existing enrichment.
//       mode='full'  — Enqueues full Digital Twin pipeline.
//         All engines re-run, Tier 2 scaffold at the end.
//
// v10.0 (retained): text2cypher, text2cypher-fix.
// v9.0 (retained): Smart read-only filter, CYPHER 25 passthrough.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { neo4jQuery, getNeo4jSession } from '@/lib/db/neo4j';
import { enqueueDigitalTwinJob } from '@/lib/workers/digital-twin';
import { simulateCascadeImpact, findShortestPath, getCommunityReport } from '@/lib/neo4j/graph-analytics';
import { clearAllExtracted } from '@/lib/neo4j/graph-extraction';
import { discoverConnections } from '@/lib/neo4j/graph-connections';
import { downloadTwinGraph } from '@/lib/neo4j/twin-graph-download';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// ============================================================================
// CONFIG
// ============================================================================

const MAX_QUERY_LIMIT = parseInt(process.env.TWIN_MAX_QUERY_LIMIT || '1000', 10);
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const QUERY_TIMEOUT_MS = 15_000;

// ============================================================================
// HELPERS
// ============================================================================

async function getTwinProjectId(userId: string): Promise<string | null> {
  const supabaseAdmin = (await import('@/lib/db/client')).default;
  const { data } = await supabaseAdmin
    .from('user_projects')
    .select('id')
    .eq('user_id', userId)
    .ilike('name', '%Digital Twin%')
    .order('created_at', { ascending: true })
    .limit(1)
    .single();
  return data?.id ?? null;
}

function toNum(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toNumber === 'function') return val.toNumber();
  return Number(val) || 0;
}

function enforceLimit(cypher: string, maxLimit: number): string {
  if (/\bLIMIT\s+\d+/i.test(cypher)) {
    return cypher.replace(
      /\bLIMIT\s+(\d+)/i,
      (match, num) => `LIMIT ${Math.min(parseInt(num, 10), maxLimit)}`,
    );
  }
  return `${cypher.trimEnd()}\nLIMIT ${maxLimit}`;
}

/**
 * v8.0: User isolation — inject WHERE n.userId = $userId into queries.
 *
 * Strategy: Only inject a userId filter on the FIRST MATCH clause's
 * node variables. Variables introduced in OPTIONAL MATCH or later
 * MATCH clauses may not yet be bound — filtering them would cause
 * Neo4j "Variable not defined" errors.
 *
 * For OPTIONAL MATCH variables, Neo4j will naturally scope them
 * through the relationship pattern to already-filtered nodes.
 * Since the root nodes are userId-scoped, downstream patterns
 * are transitively safe.
 *
 * Uses a line-based parser instead of regex over the full query
 * to correctly handle multi-line MATCH patterns and multi-MATCH queries.
 */
function injectUserIdFilter(cypher: string, _userId: string): string {
  // Step 1: find the first MATCH clause and its node variables
  const firstMatchRegex = /\bMATCH\b\s+(.*?)(?=\s*\b(?:WHERE|RETURN|WITH|ORDER|OPTIONAL|MATCH|UNWIND|CALL|LIMIT|SKIP)\b)/is;
  const firstMatchResult = firstMatchRegex.exec(cypher);

  if (!firstMatchResult) return cypher;

  const firstMatchPattern = firstMatchResult[1];
  const nodeVarPattern = /\(\s*([a-zA-Z_]\w*)\s*(?::[A-Za-z_]\w*)?(?:\s*\{[^}]*\})?\s*\)/g;
  const nodeVars: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = nodeVarPattern.exec(firstMatchPattern)) !== null) {
    const varName = m[1];
    if (!['path', 'p', 'shortestPath', 'allShortestPaths'].includes(varName)) {
      nodeVars.push(varName);
    }
  }
  if (nodeVars.length === 0) return cypher;

  const uniqueVars = [...new Set(nodeVars)];
  const conditions = uniqueVars.map(v => `${v}.userId = $userId`).join(' AND ');

  // Step 2: line-based injection — find where to insert the WHERE
  const lines = cypher.split('\n');
  let inFirstMatch = false;
  let existingWhereIdx = -1;
  let nextClauseStart = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim().toUpperCase();

    if (!inFirstMatch && /^MATCH\b/.test(trimmed)) {
      inFirstMatch = true;
      continue;
    }
    if (inFirstMatch) {
      if (/^WHERE\b/.test(trimmed)) {
        existingWhereIdx = i;
        continue;
      }
      if (/^(MATCH|OPTIONAL|RETURN|WITH|ORDER|UNWIND|CALL|LIMIT|SKIP)\b/.test(trimmed)) {
        nextClauseStart = i;
        break;
      }
    }
  }

  if (existingWhereIdx >= 0) {
    // Inject into existing WHERE clause of the first MATCH
    lines[existingWhereIdx] = lines[existingWhereIdx].replace(
      /\bWHERE\b/i,
      `WHERE ${conditions} AND`,
    );
    return lines.join('\n');
  }

  if (nextClauseStart > 0) {
    // Insert WHERE before the next clause
    lines.splice(nextClauseStart, 0, `WHERE ${conditions}`);
    return lines.join('\n');
  }

  // Fallback: insert before RETURN
  const returnIdx = lines.findIndex(l => /^\s*RETURN\b/i.test(l));
  if (returnIdx >= 0) {
    lines.splice(returnIdx, 0, `WHERE ${conditions}`);
    return lines.join('\n');
  }

  return cypher;
}

// ============================================================================
// GET: Twin overview — v6.0: +instance vitals
// ============================================================================

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // ── v11.0: scaffold-status — lightweight generation polling ──
  const url = new URL(req.url);
  const getAction = url.searchParams.get('action');

  if (getAction === 'scaffold-status') {
    const projectId = url.searchParams.get('projectId');
    if (!projectId) {
      return NextResponse.json({ error: 'projectId required' }, { status: 400 });
    }
    try {
      const { getScaffoldGeneration } = await import('@/lib/ai/knowledge-sync-reactor');
      const result = await getScaffoldGeneration(userId);
      return NextResponse.json(result);
    } catch (err: any) {
      return NextResponse.json({ generation: 0, updatedAt: null });
    }
  }

  try {
    const userResult = await neo4jQuery<any>(
      `MATCH (u:User {id: $userId})
       RETURN u.twinStatus AS status,
              u.twinFingerprint AS fingerprint,
              toString(u.lastTwinAt) AS lastTwinAt,
              u.twinDurationMs AS durationMs,
              u.twinSynthesis AS synthesis,
              toString(u.synthesisGeneratedAt) AS synthesisAt,
              u.twinExtractedNodes AS extractedNodes,
              u.twinCommunities AS communities,
              u.twinAnalyticsRun AS analyticsRun,
              u.twinConnectionsDiscovered AS connectionsDiscovered,
              u.twinTrigger AS lastTrigger,
              u.twinEnginesOk AS enginesOk,
              u.twinEnginesFailed AS enginesFailed,
              u.vitalTypeCount AS typeCount,
              u.vitalTotalObjects AS totalObjects,
              u.vitalTotalLinks AS totalLinks,
              u.vitalSegmentCount AS segmentCount,
              u.vitalAnomalyCount AS anomalyCount,
              u.vitalCommunityCount AS communityCount,
              u.vitalAvgHealth AS avgHealth,
              u.vitalAvgRisk AS avgRisk,
              u.vitalGraphDensity AS graphDensity,
              u.vitalCriticalTypes AS criticalTypes,
              u.vitalWarningTypes AS warningTypes,
              u.vitalTotalNodes AS totalNodes,
              u.vitalBackboneEdges AS backboneEdges,
              u.vitalMaxInfluence AS maxInfluence,
              COALESCE(u.vitalInstanceCount, 0) AS instanceCount,
              COALESCE(u.vitalRealLinkCount, 0) AS realLinkCount`,
      { userId }, 'READ',
    );

    const u = userResult[0] || {};

    const types = await neo4jQuery<any>(
      `MATCH (ot:ObjectType {userId: $userId})
       RETURN ot.name AS name, ot.id AS id,
              ot.totalObjects AS objects,
              ot.hubScore AS hubScore,
              ot.healthScore AS healthScore,
              ot.riskCategory AS riskCategory,
              ot.communityLabel AS community,
              ot.flowRole AS flowRole,
              COALESCE(ot.instanceCount, 0) AS instanceCount,
              COALESCE(ot.avgInstanceDegree, 0) AS avgInstanceDegree,
              COALESCE(ot.realLinkCount, 0) AS realLinkCount
       ORDER BY ot.influenceScore DESC`,
      { userId }, 'READ',
    );

    const alive = u.status === 'alive' || u.status === 'degraded' || types.length > 0;
    const liveTypeCount = types.length;
    const liveTotalObjects = types.reduce((s: number, t: any) => s + toNum(t.objects), 0);

    const response = NextResponse.json({
      alive,
      status: u.status || 'pending',
      lastTwinAt: u.lastTwinAt || null,
      durationMs: toNum(u.durationMs),
      lastTrigger: u.lastTrigger || null,
      synthesis: u.synthesis || null,
      synthesisAt: u.synthesisAt || null,
      enginesOk: toNum(u.enginesOk),
      enginesFailed: toNum(u.enginesFailed),

      vitals: {
        typeCount: liveTypeCount,
        totalObjects: liveTotalObjects > 0 ? liveTotalObjects : toNum(u.totalObjects),
        totalLinks: toNum(u.totalLinks),
        totalNodes: toNum(u.totalNodes),
        backboneEdges: toNum(u.backboneEdges),
        extractedNodes: toNum(u.extractedNodes),
        connectionsDiscovered: toNum(u.connectionsDiscovered),
        segmentCount: toNum(u.segmentCount),
        anomalyCount: toNum(u.anomalyCount),
        communityCount: toNum(u.communityCount),
        avgHealth: toNum(u.avgHealth),
        avgRisk: toNum(u.avgRisk),
        graphDensity: toNum(u.graphDensity),
        criticalTypes: toNum(u.criticalTypes),
        warningTypes: toNum(u.warningTypes),
        maxInfluence: toNum(u.maxInfluence),
        /** v6.0: Real instance counts from Neo4j */
        instanceCount: toNum(u.instanceCount),
        realLinkCount: toNum(u.realLinkCount),
      },

      types: types.map((t: any) => ({
        id: t.id, name: t.name,
        objects: toNum(t.objects),
        hubScore: toNum(t.hubScore),
        healthScore: toNum(t.healthScore),
        riskCategory: t.riskCategory || 'healthy',
        community: toNum(t.community),
        flowRole: t.flowRole || 'isolated',
        /** v6.0 */
        instanceCount: toNum(t.instanceCount),
        avgInstanceDegree: toNum(t.avgInstanceDegree),
        realLinkCount: toNum(t.realLinkCount),
      })),
    });

    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    response.headers.set('Pragma', 'no-cache');
    return response;
  } catch (err: any) {
    console.error('[twin] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// POST: Actions
// ============================================================================

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    let body: any;
    try { body = await req.json(); } catch {
      return NextResponse.json({ error: 'Invalid or empty JSON body' }, { status: 400 });
    }
    const { action } = body;

    switch (action) {

      // ════════════════════════════════════════════════════════════
      // TRIGGERS (unchanged)
      // ════════════════════════════════════════════════════════════

      case 'weave': {
        const jobId = await enqueueDigitalTwinJob({ userId, triggerType: 'manual' });
        return NextResponse.json({ success: true, jobId, message: 'Digital twin pipeline enqueued' });
      }

      case 'rebuild': {
        const jobId = await enqueueDigitalTwinJob({ userId, triggerType: 'manual', forceRebuild: true });
        return NextResponse.json({ success: true, jobId, message: 'Full rebuild enqueued' });
      }

      // ════════════════════════════════════════════════════════════
      // KNOWLEDGE SCAFFOLD (unchanged)
      // ════════════════════════════════════════════════════════════

      case 'scaffold-knowledge': {
        try {
          const { scaffoldTwinKnowledge } = await import('@/lib/ai/twin-scaffolder');
          const projectId = body.projectId || await getTwinProjectId(userId);
          if (!projectId) {
            return NextResponse.json({ error: 'No twin project found.' }, { status: 400 });
          }
          const result = await scaffoldTwinKnowledge(userId, projectId, true);
          return NextResponse.json({ success: true, ...result });
        } catch (err: any) {
          return NextResponse.json({ error: err.message }, { status: 500 });
        }
      }

      case 'knowledge-status': {
        try {
          const supabaseAdmin = (await import('@/lib/db/client')).default;
          const projectId = body.projectId || await getTwinProjectId(userId);
          if (!projectId) {
            return NextResponse.json({ exists: false, active: 0, stale: 0, folders: 0, snippets: 0, lastUpdated: null, lastTwinGen: null });
          }

          const { count: activeCount } = await supabaseAdmin.from('project_files').select('id', { count: 'exact', head: true }).eq('project_id', projectId).eq('user_id', userId).eq('trash_status', 'active').eq('auto_managed', true);
          const { count: trashedCount } = await supabaseAdmin.from('project_files').select('id', { count: 'exact', head: true }).eq('project_id', projectId).eq('user_id', userId).eq('trash_status', 'trashed').eq('auto_managed', true);
          const { count: folderCount } = await supabaseAdmin.from('project_files').select('id', { count: 'exact', head: true }).eq('project_id', projectId).eq('user_id', userId).eq('trash_status', 'active').eq('auto_managed', true).eq('type', 'folder');
          const { count: snippetCount } = await supabaseAdmin.from('project_files').select('id', { count: 'exact', head: true }).eq('project_id', projectId).eq('user_id', userId).eq('trash_status', 'active').eq('type', 'knowledge');
          const { data: latestItem } = await supabaseAdmin.from('project_files').select('updated_at, twin_gen').eq('project_id', projectId).eq('user_id', userId).eq('trash_status', 'active').eq('auto_managed', true).order('updated_at', { ascending: false }).limit(1).single();

          return NextResponse.json({
            exists: (activeCount || 0) > 0, active: activeCount || 0, stale: trashedCount || 0,
            folders: folderCount || 0, snippets: snippetCount || 0,
            lastUpdated: latestItem?.updated_at || null, lastTwinGen: latestItem?.twin_gen || null,
          });
        } catch {
          return NextResponse.json({ exists: false, active: 0, stale: 0, folders: 0, snippets: 0, lastUpdated: null, lastTwinGen: null });
        }
      }

      // ════════════════════════════════════════════════════════════
      // KNOWLEDGE REFRESH — v11.0: Two-tier reactive sync
      // ════════════════════════════════════════════════════════════

      case 'refresh-knowledge': {
        const { mode = 'quick' } = body;
        const { quickRefresh, fullRefresh } = await import(
          '@/lib/ai/knowledge-sync-reactor'
        );

        if (mode === 'full') {
          const result = await fullRefresh(userId);
          return NextResponse.json({
            success: result.success,
            jobId: result.jobId,
            generation: result.generation,
            mode: 'full',
          });
        }

        // Quick: Tier 1 structural refresh — updates counts + re-scaffolds
        const result = await quickRefresh(userId);
        return NextResponse.json({
          success: result.success,
          generation: result.generation,
          updatedAt: new Date().toISOString(),
          mode: 'quick',
          foldersCreated: result.foldersCreated,
          snippetsCreated: result.snippetsCreated,
          totalItems: result.totalItems,
          durationMs: result.durationMs,
        });
      }

      // ════════════════════════════════════════════════════════════
      // GRAPH — v6.0: +includeInstances option
      // ════════════════════════════════════════════════════════════

      case 'graph': {
        const includeInstances = body.includeInstances === true;

        // Schema-level nodes (always included)
        const nodeLabels = 'n:ObjectType OR n:Segment OR n:Property OR n:LinkPattern OR n:Anomaly OR n:CrossBridge OR n:DataSource';
        const instanceUnion = includeInstances ? `
          UNION ALL
          MATCH (n:Object {userId: $userId})
          RETURN labels(n) AS labels,
            n { .id, .name, .objectTypeId, .primaryKey, .degree, .hubScore, .pageRank, .communityId, .communityLabel, .confidence, nodeType: 'Object' } AS node
        ` : '';

        const nodes = await neo4jQuery<any>(
          `MATCH (n {userId: $userId})
           WHERE ${nodeLabels}
           RETURN labels(n) AS labels,
             CASE
               WHEN n:ObjectType THEN n { .id, .name, .pluralName, .description, .sourceService, .totalObjects, .totalLinks, .propertyCount, .hubScore, .pageRank, .bridgeScore, .healthScore, .riskScore, .riskCategory, .influenceScore, .communityId, .communityLabel, .clusteringCoeff, .structuralHoleScore, .flowRole, .flowDepth, .chainLength, .contagionRisk, .degree, .generation, .instanceCount, .realLinkCount, .avgInstanceDegree, .maxInstanceDegree, .instanceCommunityCount, nodeType: 'ObjectType' }
               WHEN n:Segment THEN n { .parentTypeId, .parentTypeName, .name, .slug, .estimatedCount, .percentage, .description, nodeType: 'Segment' }
               WHEN n:Property THEN n { .parentTypeId, .parentTypeName, .name, .dataType, .role, .uniqueness, .completeness, nodeType: 'Property' }
               WHEN n:LinkPattern THEN n { .sourceTypeId, .sourceTypeName, .targetTypeId, .targetTypeName, .linkName, .cardinality, .linkCount, .coverage, .meaning, .weight, nodeType: 'LinkPattern' }
               WHEN n:Anomaly THEN n { .parentTypeId, .parentTypeName, .anomalyType, .field, .count, .severity, .description, .weight, nodeType: 'Anomaly' }
               WHEN n:CrossBridge THEN n { .sourceTypeId, .sourceTypeName, .targetTypeId, .targetTypeName, .relationship, .strength, .weight, nodeType: 'CrossBridge' }
               WHEN n:DataSource THEN n { .parentTypeId, .parentTypeName, .sourceName, .sourceService, .ingestionPath, .freshness, nodeType: 'DataSource' }
             END AS node
           ${instanceUnion}`,
          { userId }, 'READ',
        );

        // Edge types — v6.0: +REAL_LINK, +CO_PATH, +LINKED_TO, +INSTANCE_OF
        const edgeTypes = [
          'OWNS', 'RELATES_TO', 'SEGMENT_OF', 'PROPERTY_OF', 'LINKS', 'ANOMALY_IN',
          'BRIDGES', 'FEEDS', 'SIMILAR_TO', 'CRITICAL_PATH',
          'INFERRED_FK', 'SHARED_KEY', 'SEGMENT_CORRELATION', 'ANOMALY_RESONANCE',
          'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT', 'DEPENDS_ON', 'STRUCTURALLY_SIMILAR',
          'REAL_LINK', 'CO_PATH',
          ...(includeInstances ? ['LINKED_TO', 'INSTANCE_OF'] : []),
        ];

        const edges = await neo4jQuery<any>(
          `MATCH (a {userId: $userId})-[r]->(b {userId: $userId})
           WHERE type(r) IN $edgeTypes
           RETURN type(r) AS relType, r.weight AS weight, r.linkType AS linkType, r.label AS label, r.similarity AS similarity,
                  r.realLinkCount AS realLinkCount, r.linkTypeName AS linkTypeName, r.confidence AS confidence,
                  CASE
                    WHEN a:ObjectType THEN a.id
                    WHEN a:Object THEN 'obj:'+a.id
                    WHEN a:Segment THEN 'seg:'+a.slug+':'+a.parentTypeId
                    WHEN a:LinkPattern THEN 'lp:'+a.linkName+':'+a.sourceTypeId
                    WHEN a:Anomaly THEN 'anom:'+a.anomalyType+':'+a.parentTypeId
                    WHEN a:CrossBridge THEN 'cb:'+a.sourceTypeId+':'+a.targetTypeId
                    WHEN a:DataSource THEN 'ds:'+a.sourceName+':'+a.parentTypeId
                    WHEN a:Property THEN 'prop:'+a.name+':'+a.parentTypeId
                    ELSE toString(id(a))
                  END AS sourceId,
                  CASE
                    WHEN b:ObjectType THEN b.id
                    WHEN b:Object THEN 'obj:'+b.id
                    WHEN b:Segment THEN 'seg:'+b.slug+':'+b.parentTypeId
                    WHEN b:LinkPattern THEN 'lp:'+b.linkName+':'+b.sourceTypeId
                    WHEN b:Anomaly THEN 'anom:'+b.anomalyType+':'+b.parentTypeId
                    WHEN b:CrossBridge THEN 'cb:'+b.sourceTypeId+':'+b.targetTypeId
                    WHEN b:DataSource THEN 'ds:'+b.sourceName+':'+b.parentTypeId
                    WHEN b:Property THEN 'prop:'+b.name+':'+b.parentTypeId
                    ELSE toString(id(b))
                  END AS targetId`,
          { userId, edgeTypes }, 'READ',
        );

        return NextResponse.json({
          nodes: nodes.map((r: any) => ({ ...r.node, labels: r.labels })),
          edges: edges.map((r: any) => ({
            source: r.sourceId, target: r.targetId, relType: r.relType,
            weight: r.weight ?? null, linkType: r.linkType || null,
            label: r.label || r.relType, similarity: r.similarity ?? null,
            realLinkCount: r.realLinkCount ?? null, linkTypeName: r.linkTypeName || null,
            confidence: r.confidence ?? null,
          })),
          nodeCount: nodes.length, edgeCount: edges.length,
          includeInstances,
        });
      }

      // ════════════════════════════════════════════════════════════
      // TWIN-GRAPH — v6.0: +includeInstances
      // ════════════════════════════════════════════════════════════

      case 'twin-graph': {
        const page = body.page !== undefined ? Math.max(1, parseInt(body.page, 10) || 1) : null;
        const pageSize = Math.min(
          Math.max(1, parseInt(body.pageSize, 10) || DEFAULT_PAGE_SIZE),
          MAX_PAGE_SIZE,
        );
        const includeInstances = body.includeInstances === true;

        if (page === null) {
          const twinGraph = await downloadTwinGraph(userId, { includeInstances });
          if (twinGraph.nodes && twinGraph.nodes.length > 500) {
            console.warn(`[twin] twin-graph full download: ${twinGraph.nodes.length} nodes for user ${userId}. Consider using pagination.`);
          }
          return NextResponse.json(twinGraph);
        }

        const offset = (page - 1) * pageSize;

        const countResult = await neo4jQuery<{ count: number }>(
          `MATCH (ot:ObjectType {userId: $userId}) RETURN count(ot) AS count`,
          { userId }, 'READ',
        );
        const totalTypes = toNum(countResult[0]?.count);
        const totalPages = Math.ceil(totalTypes / pageSize);

        const pageTypes = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           RETURN ot.id AS id
           ORDER BY ot.influenceScore DESC
           SKIP $offset LIMIT $limit`,
          { userId, offset, limit: pageSize }, 'READ',
        );

        const typeIds = pageTypes.map((t: any) => t.id);

        const twinGraph = await downloadTwinGraph(userId, { typeIds, includeInstances });

        return NextResponse.json({
          ...twinGraph,
          pagination: {
            page,
            pageSize,
            totalTypes,
            totalPages,
            hasMore: page < totalPages,
          },
        });
      }

      // ════════════════════════════════════════════════════════════
      // INSTANCES — v6.0 NEW: Query instances of a specific type
      // ════════════════════════════════════════════════════════════

      case 'instances': {
        const { objectTypeId, page: instPage, pageSize: instPageSize, minDegree, communityId: instCommunityId } = body;
        if (!objectTypeId) return NextResponse.json({ error: 'objectTypeId is required' }, { status: 400 });

        const pg = Math.max(1, parseInt(instPage, 10) || 1);
        const ps = Math.min(Math.max(1, parseInt(instPageSize, 10) || 50), MAX_PAGE_SIZE);
        const offset = (pg - 1) * ps;

        let whereClause = 'o.objectTypeId = $objectTypeId AND o.userId = $userId';
        const params: Record<string, any> = { userId, objectTypeId, offset, limit: ps };

        if (minDegree !== undefined && minDegree > 0) {
          whereClause += ' AND COALESCE(o.degree, 0) >= $minDegree';
          params.minDegree = parseInt(minDegree, 10) || 0;
        }
        if (instCommunityId !== undefined) {
          whereClause += ' AND o.communityId = $communityId';
          params.communityId = String(instCommunityId);
        }

        const countResult = await neo4jQuery<{ count: number }>(
          `MATCH (o:Object) WHERE ${whereClause} RETURN count(o) AS count`,
          params, 'READ',
        );
        const totalInstances = toNum(countResult[0]?.count);

        const instances = await neo4jQuery<any>(
          `MATCH (o:Object) WHERE ${whereClause}
           RETURN o.id AS id, o.name AS name, o.primaryKey AS primaryKey,
                  COALESCE(o.degree, 0) AS degree,
                  COALESCE(o.hubScore, 0) AS hubScore,
                  COALESCE(o.pageRank, 0) AS pageRank,
                  o.communityId AS communityId,
                  COALESCE(o.communityLabel, 0) AS communityLabel,
                  COALESCE(o.confidence, 1) AS confidence
           ORDER BY o.degree DESC
           SKIP $offset LIMIT $limit`,
          params, 'READ',
        );

        return NextResponse.json({
          instances: instances.map((i: any) => ({
            id: i.id, name: i.name, primaryKey: i.primaryKey,
            degree: toNum(i.degree), hubScore: toNum(i.hubScore),
            pageRank: toNum(i.pageRank), communityId: i.communityId,
            communityLabel: toNum(i.communityLabel), confidence: toNum(i.confidence),
          })),
          pagination: {
            page: pg, pageSize: ps,
            totalInstances, totalPages: Math.ceil(totalInstances / ps),
            hasMore: pg < Math.ceil(totalInstances / ps),
          },
        });
      }

      // ════════════════════════════════════════════════════════════
      // METRICS, COMMUNITIES, HEALTH, FLOW, RISKS, CONNECTIONS
      // ════════════════════════════════════════════════════════════

      case 'metrics': {
        const types = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           RETURN ot.name AS name, ot.id AS id, ot.totalObjects AS objectCount, ot.degree AS degree, ot.hubScore AS hubScore, ot.pageRank AS pageRank, ot.bridgeScore AS bridgeScore, ot.clusteringCoeff AS clusteringCoeff, ot.structuralHoleScore AS structuralHoleScore, ot.healthScore AS healthScore, ot.riskScore AS riskScore, ot.riskCategory AS riskCategory, ot.influenceScore AS influenceScore, ot.communityLabel AS communityLabel, ot.flowRole AS flowRole, ot.flowDepth AS flowDepth, ot.chainLength AS chainLength, ot.contagionRisk AS contagionRisk,
                  COALESCE(ot.instanceCount, 0) AS instanceCount, COALESCE(ot.realLinkCount, 0) AS realLinkCount, COALESCE(ot.avgInstanceDegree, 0) AS avgInstanceDegree, COALESCE(ot.maxInstanceDegree, 0) AS maxInstanceDegree, COALESCE(ot.instanceCommunityCount, 0) AS instanceCommunityCount, COALESCE(ot.avgInstancePageRank, 0) AS avgInstancePageRank
           ORDER BY ot.influenceScore DESC`,
          { userId }, 'READ',
        );
        return NextResponse.json({ types: types.map((t: any) => ({ ...t, objectCount: toNum(t.objectCount), degree: toNum(t.degree), hubScore: toNum(t.hubScore), pageRank: toNum(t.pageRank), bridgeScore: toNum(t.bridgeScore), clusteringCoeff: toNum(t.clusteringCoeff), structuralHoleScore: toNum(t.structuralHoleScore), healthScore: toNum(t.healthScore), riskScore: toNum(t.riskScore), influenceScore: toNum(t.influenceScore), communityLabel: toNum(t.communityLabel), flowDepth: toNum(t.flowDepth), chainLength: toNum(t.chainLength), contagionRisk: toNum(t.contagionRisk), instanceCount: toNum(t.instanceCount), realLinkCount: toNum(t.realLinkCount), avgInstanceDegree: toNum(t.avgInstanceDegree), maxInstanceDegree: toNum(t.maxInstanceDegree), instanceCommunityCount: toNum(t.instanceCommunityCount), avgInstancePageRank: toNum(t.avgInstancePageRank) })) });
      }

      case 'communities': {
        const communities = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           WITH ot.communityLabel AS label, collect({id: ot.id, name: ot.name, hubScore: ot.hubScore, influenceScore: ot.influenceScore, healthScore: ot.healthScore, objects: ot.totalObjects}) AS members, count(ot) AS size, avg(ot.healthScore) AS avgHealth, sum(ot.totalObjects) AS totalObjects
           WHERE label IS NOT NULL
           RETURN label, size, avgHealth, totalObjects, members ORDER BY size DESC`,
          { userId }, 'READ',
        );
        return NextResponse.json({ communities: communities.map((c: any) => ({ label: toNum(c.label), size: toNum(c.size), avgHealth: toNum(c.avgHealth), totalObjects: toNum(c.totalObjects), members: c.members })) });
      }

      case 'health': {
        const types = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
           WITH ot, collect({type: a.anomalyType, severity: a.severity, count: a.count, field: a.field}) AS anomalies, count(a) AS anomalyCount
           RETURN ot.name AS name, ot.id AS id, ot.baseHealth AS baseHealth, ot.healthScore AS healthScore, ot.contagionRisk AS contagionRisk, ot.riskScore AS riskScore, ot.riskCategory AS riskCategory, anomalyCount, anomalies ORDER BY ot.healthScore ASC`,
          { userId }, 'READ',
        );
        return NextResponse.json({ types: types.map((t: any) => ({ ...t, baseHealth: toNum(t.baseHealth), healthScore: toNum(t.healthScore), contagionRisk: toNum(t.contagionRisk), riskScore: toNum(t.riskScore), anomalyCount: toNum(t.anomalyCount), anomalies: (t.anomalies || []).filter((a: any) => a.type) })) });
      }

      case 'flow': {
        const flow = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId}) OPTIONAL MATCH (ds:DataSource {userId: $userId, parentTypeId: ot.id})
           RETURN ot.name AS name, ot.id AS id, ot.flowRole AS role, ot.flowDepth AS depth, ot.inboundDegree AS inbound, ot.outboundDegree AS outbound, ot.chainLength AS chainLength, ds.sourceName AS dataSource, ds.freshness AS freshness ORDER BY ot.flowDepth ASC`,
          { userId }, 'READ',
        );
        const critPath = await neo4jQuery<any>(
          `MATCH (a:ObjectType {userId: $userId})-[:CRITICAL_PATH]->(b:ObjectType {userId: $userId}) RETURN a.name AS \`from\`, b.name AS \`to\` ORDER BY a.flowDepth ASC`,
          { userId }, 'READ',
        );
        return NextResponse.json({ flow: flow.map((f: any) => ({ ...f, depth: toNum(f.depth), inbound: toNum(f.inbound), outbound: toNum(f.outbound), chainLength: toNum(f.chainLength) })), criticalPath: critPath, sources: flow.filter((f: any) => f.role === 'source').map((f: any) => f.name), sinks: flow.filter((f: any) => f.role === 'sink').map((f: any) => f.name), transforms: flow.filter((f: any) => f.role === 'transform').map((f: any) => f.name) });
      }

      case 'risks': {
        const risks = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId}) WHERE ot.riskCategory IN ['critical','warning']
           OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
           WITH ot, collect({type: a.anomalyType, severity: a.severity, count: a.count}) AS anomalies
           RETURN ot.name AS name, ot.id AS id, ot.riskScore AS riskScore, ot.riskCategory AS category, ot.healthScore AS healthScore, ot.contagionRisk AS contagionRisk, ot.degree AS degree, ot.totalObjects AS objects, anomalies ORDER BY ot.riskScore DESC`,
          { userId }, 'READ',
        );
        return NextResponse.json({ risks: risks.map((r: any) => ({ ...r, riskScore: toNum(r.riskScore), healthScore: toNum(r.healthScore), contagionRisk: toNum(r.contagionRisk), degree: toNum(r.degree), objects: toNum(r.objects), anomalies: (r.anomalies || []).filter((a: any) => a.type) })), summary: { criticalCount: risks.filter((r: any) => r.category === 'critical').length, warningCount: risks.filter((r: any) => r.category === 'warning').length } });
      }

      case 'cascade': {
        const { sourceTypeId, maxHops } = body;
        if (!sourceTypeId) return NextResponse.json({ error: 'sourceTypeId is required' }, { status: 400 });
        const impact = await simulateCascadeImpact(userId, sourceTypeId, maxHops || 5);
        return NextResponse.json({ sourceTypeId, affectedTypes: impact.length, cascade: impact });
      }

      case 'path': {
        const { fromId, toId } = body;
        if (!fromId || !toId) return NextResponse.json({ error: 'fromId and toId are required' }, { status: 400 });
        const path = await findShortestPath(userId, fromId, toId);
        return NextResponse.json({ path, hops: path.length - 1 });
      }

      case 'community': {
        const { communityId } = body;
        if (communityId === undefined || communityId === null) return NextResponse.json({ error: 'communityId is required' }, { status: 400 });
        let resolvedId = communityId;
        if (typeof communityId === 'number' || /^\d+$/.test(communityId)) {
          const resolved = await neo4jQuery<any>(
            `MATCH (ot:ObjectType {userId: $userId, communityLabel: $label}) RETURN ot.communityId AS cid LIMIT 1`,
            { userId, label: Number(communityId) }, 'READ',
          );
          resolvedId = resolved[0]?.cid || communityId;
        }
        const report = await getCommunityReport(userId, String(resolvedId));
        return NextResponse.json(report);
      }

      // ════════════════════════════════════════════════════════════
      // CONNECTIONS — v6.0: +REAL_LINK, +CO_PATH
      // ════════════════════════════════════════════════════════════

      case 'connections': {
        const inferred = await neo4jQuery<any>(
          `MATCH (a:ObjectType {userId: $userId})-[r]->(b:ObjectType {userId: $userId})
           WHERE type(r) IN ['INFERRED_FK','SHARED_KEY','GRAVITATIONAL_PULL','TEMPORAL_COHORT','DEPENDS_ON','STRUCTURALLY_SIMILAR','REAL_LINK','CO_PATH']
           RETURN type(r) AS relType, a.name AS \`from\`, a.id AS fromId, b.name AS \`to\`, b.id AS toId,
                  r.weight AS weight, r.confidence AS confidence, r.fkProperty AS fkProperty,
                  r.matchType AS matchType, r.reason AS reason, r.gravity AS gravity,
                  r.similarity AS similarity, r.meaning AS meaning, r.sharedProperties AS sharedProperties,
                  r.realLinkCount AS realLinkCount, r.avgConfidence AS avgConfidence,
                  r.linkTypeNames AS linkTypeNames, r.coPathScore AS coPathScore,
                  r.sharedNeighborCount AS sharedNeighborCount
           ORDER BY r.weight DESC`,
          { userId }, 'READ',
        );
        const resonances = await neo4jQuery<any>(
          `MATCH (a:Anomaly {userId: $userId})-[r:ANOMALY_RESONANCE]->(target {userId: $userId})
           RETURN a.parentTypeName AS sourceType, a.anomalyType AS anomalyType, a.severity AS severity, r.resonanceType AS resonanceType, r.meaning AS meaning, r.impact AS impact,
                  CASE WHEN target:ObjectType THEN target.name WHEN target:Anomaly THEN target.parentTypeName+':'+target.anomalyType ELSE 'unknown' END AS target`,
          { userId }, 'READ',
        );
        const segCorr = await neo4jQuery<any>(
          `MATCH (s1:Segment {userId: $userId})-[r:SEGMENT_CORRELATION]->(s2:Segment {userId: $userId})
           RETURN s1.parentTypeName+':'+s1.name AS \`from\`, s2.parentTypeName+':'+s2.name AS \`to\`, r.correlationType AS correlationType, r.correlation AS correlation, r.weight AS weight`,
          { userId }, 'READ',
        );
        const summary: Record<string, number> = {};
        for (const r of inferred) summary[r.relType] = (summary[r.relType] || 0) + 1;
        summary['ANOMALY_RESONANCE'] = resonances.length;
        summary['SEGMENT_CORRELATION'] = segCorr.length;
        return NextResponse.json({ connections: inferred, anomalyResonances: resonances, segmentCorrelations: segCorr, summary, totalConnections: inferred.length + resonances.length + segCorr.length });
      }

      case 'similarity': {
        const similar = await neo4jQuery<any>(
          `MATCH (a:ObjectType {userId: $userId})-[r:SIMILAR_TO]->(b:ObjectType {userId: $userId})
           RETURN a.name AS \`from\`, a.id AS fromId, b.name AS \`to\`, b.id AS toId, r.similarity AS similarity ORDER BY r.similarity DESC`,
          { userId }, 'READ',
        );
        return NextResponse.json({ pairs: similar.map((s: any) => ({ ...s, similarity: toNum(s.similarity) })) });
      }

      // ════════════════════════════════════════════════════════════
      // QUERY — v5.0: LIMIT enforced + timeout (unchanged)
      // ════════════════════════════════════════════════════════════

      case 'query': {
        const { cypher, params } = body;
        if (!cypher) return NextResponse.json({ error: 'cypher is required' }, { status: 400 });

        const upper = cypher.toUpperCase().trim();
        const writeOps = ['CREATE', 'DELETE', 'DETACH', 'DROP', 'REMOVE', 'SET', 'MERGE'];
        if (writeOps.some((op: string) => upper.startsWith(op) || upper.includes(` ${op} `))) {
          return NextResponse.json({ error: 'Only read queries allowed' }, { status: 403 });
        }

        const safeCypher = enforceLimit(cypher, MAX_QUERY_LIMIT);

        const session = getNeo4jSession('READ');
        try {
          const tx = session.beginTransaction();
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Query timeout exceeded')), QUERY_TIMEOUT_MS),
          );

          const queryPromise = tx.run(safeCypher, { ...params, userId }).then(async (result) => {
            await tx.commit();
            return result;
          });

          const result = await Promise.race([queryPromise, timeoutPromise]);

          return NextResponse.json({
            records: result.records.map((r: any) => r.toObject()),
            count: result.records.length,
            limitApplied: MAX_QUERY_LIMIT,
          });
        } catch (err: any) {
          if (err.message === 'Query timeout exceeded') {
            return NextResponse.json({
              error: `Query exceeded ${QUERY_TIMEOUT_MS / 1000}s timeout. Try a more specific query or add a LIMIT clause.`,
            }, { status: 408 });
          }
          throw err;
        } finally {
          await session.close();
        }
      }

      // ════════════════════════════════════════════════════════════
      // CLEAR — v6.0: +Object nodes, +LINKED_TO, +instance properties
      // ════════════════════════════════════════════════════════════

      case 'clear': {
        if (body.confirm !== true) return NextResponse.json({ error: 'Set confirm: true to clear' }, { status: 400 });

        const cleared = await clearAllExtracted(userId);

        // v6.0: Delete Object instances and their edges
        await neo4jQuery(
          `MATCH (o:Object {userId: $userId}) DETACH DELETE o`,
          { userId },
        );

        // Remove type-level computed properties
        await neo4jQuery(
          `MATCH (ot:ObjectType {userId: $userId})
           REMOVE ot.hubScore, ot.degree, ot.communityId, ot.communityLabel, ot.bridgeScore,
                  ot.healthScore, ot.baseHealth, ot.influenceScore, ot.riskScore, ot.riskCategory,
                  ot.pageRank, ot.clusteringCoeff, ot.structuralHoleScore,
                  ot.flowRole, ot.flowDepth, ot.inboundDegree, ot.outboundDegree,
                  ot.chainLength, ot.contagionRisk, ot.ownAnomalyWeight, ot.lastExtractedGen,
                  ot.instanceCount, ot.realLinkCount, ot.avgInstanceDegree, ot.maxInstanceDegree,
                  ot.instanceCommunityCount, ot.avgInstancePageRank, ot.maxInstancePageRank,
                  ot.topInstanceNames`,
          { userId },
        );

        // Remove user vitals (v6.0: +instance vitals)
        await neo4jQuery(
          `MATCH (u:User {id: $userId})
           SET u.twinStatus = 'cleared'
           REMOVE u.twinFingerprint, u.twinSynthesis, u.synthesisGeneratedAt,
                  u.twinExtractedNodes, u.twinCommunities, u.twinAnalyticsRun,
                  u.twinConnectionsDiscovered,
                  u.vitalTypeCount, u.vitalTotalObjects, u.vitalTotalLinks,
                  u.vitalSegmentCount, u.vitalAnomalyCount, u.vitalCommunityCount,
                  u.vitalAvgHealth, u.vitalAvgRisk, u.vitalGraphDensity,
                  u.vitalCriticalTypes, u.vitalWarningTypes, u.vitalTotalNodes,
                  u.vitalBackboneEdges, u.vitalMaxInfluence,
                  u.vitalInstanceCount, u.vitalRealLinkCount,
                  u.twinInstanceCount, u.twinRealLinkCount,
                  u.twinInstanceDegreeComputed, u.twinInstanceCommunitiesFound,
                  u.twinInstancePageRankComputed`,
          { userId },
        );

        // Remove inferred edges (v6.0: +REAL_LINK, +CO_PATH)
        await neo4jQuery(
          `MATCH (a {userId: $userId})-[r]-(b {userId: $userId})
           WHERE type(r) IN ['SIMILAR_TO','CRITICAL_PATH','INFERRED_FK','SHARED_KEY',
                              'SEGMENT_CORRELATION','ANOMALY_RESONANCE','GRAVITATIONAL_PULL',
                              'TEMPORAL_COHORT','DEPENDS_ON','STRUCTURALLY_SIMILAR',
                              'REAL_LINK','CO_PATH']
           DELETE r`,
          { userId },
        );

        return NextResponse.json({
          success: true, cleared,
          message: `Cleared ${cleared} extracted nodes + computed properties + Object instances`,
        });
      }

      // ════════════════════════════════════════════════════════════
      // CYPHER-QUERY — v9.0: Twin Cypher Console
      //
      // Like 'query' but returns structured graphData alongside
      // tabular records, enabling the Twin console to render
      // results both as a table and as nodes on the NVL canvas.
      //
      // Extra features over 'query':
      //   - Extracts Neo4j Node/Relationship objects from records
      //     into a flat { nodes, edges } structure for canvas rendering
      //   - Auto-injects $userId param for user isolation
      //   - Returns column names explicitly
      // ════════════════════════════════════════════════════════════

      // ════════════════════════════════════════════════════════════
      // TEXT2CYPHER — v10.0: Natural language → Cypher generation
      //
      // Takes a natural language question, assembles schema context
      // + few-shot examples, calls Gemini Flash to generate Cypher,
      // validates deterministically, and returns the Cypher + explanation.
      // The user always sees the Cypher before executing it.
      // ════════════════════════════════════════════════════════════

      case 'text2cypher': {
        const { question, selectedNodeId: selNode, selectedNodeName: selName } = body;
        if (!question || typeof question !== 'string') {
          return NextResponse.json({ error: 'question (string) is required' }, { status: 400 });
        }

        const geminiKey = process.env.GEMINI_API_KEY;
        if (!geminiKey) {
          return NextResponse.json({ error: 'GEMINI_API_KEY is not configured. Natural language queries require an AI provider.' }, { status: 501 });
        }

        try {
          // ── Step 1: Assemble schema context ──
          const schemaSession = getNeo4jSession('READ');
          let schemaCtx = '';
          try {
            const labelsR = await schemaSession.run(
              `MATCH (n {userId: $userId}) WITH DISTINCT labels(n) AS lbls UNWIND lbls AS l RETURN DISTINCT l AS label ORDER BY l`, { userId });
            const labels = labelsR.records.map((r: any) => r.get('label'));

            const relsR = await schemaSession.run(
              `MATCH (a {userId: $userId})-[r]->(b {userId: $userId}) RETURN DISTINCT type(r) AS t ORDER BY t`, { userId });
            const relTypes = relsR.records.map((r: any) => r.get('t'));

            const propsR = await schemaSession.run(
              `MATCH (n {userId: $userId}) WITH n LIMIT 300 UNWIND keys(n) AS k RETURN DISTINCT k AS key ORDER BY k`, { userId });
            const propKeys = propsR.records.map((r: any) => r.get('key'));

            schemaCtx = [
              `Node labels: ${labels.join(', ')}`,
              `Relationship types: ${relTypes.join(', ')}`,
              `Property keys: ${propKeys.slice(0, 40).join(', ')}`,
              '',
              'Key patterns:',
              '  (:User)-[:OWNS]->(:ObjectType)',
              '  (:Object)-[:INSTANCE_OF]->(:ObjectType)',
              '  (:Object)-[:LINKED_TO]->(:Object)',
              '  (:Segment)-[:SEGMENT_OF]->(:ObjectType)',
              '  (:Anomaly)-[:ANOMALY_IN]->(:ObjectType)',
              '  (:ObjectType)-[:RELATES_TO]->(:ObjectType)',
              '  (:ObjectType)-[:DEPENDS_ON]->(:ObjectType)',
              '  (:ObjectType)-[:SIMILAR_TO]->(:ObjectType)',
              '',
              'All nodes have a userId property. $userId is always available as a parameter.',
              'Object nodes have: name, objectTypeId, propertiesJson, primaryKey, degree, embedding',
              'ObjectType nodes have: name, description, instanceCount, healthScore, hubScore, riskCategory, flowRole',
              'LINKED_TO edges have: linkTypeName, linkTypeId, confidence',
            ].join('\n');
          } finally {
            await schemaSession.close();
          }

          // ── Step 2: Select few-shot examples ──
          // Pick templates most relevant to the question via keyword match
          const FEW_SHOTS = [
            { q: 'show me all object types', c: "MATCH (t:ObjectType)\nRETURN t.name AS type, t.description, COALESCE(t.instanceCount, 0) AS instances\nORDER BY instances DESC" },
            { q: 'find objects by name', c: "MATCH (o:Object)\nWHERE o.name CONTAINS $search\nRETURN o.name, o.objectTypeId\nORDER BY o.degree DESC LIMIT 50" },
            { q: 'neighbors of a node', c: "MATCH (n {id: $nodeId})-[r]-(neighbor)\nRETURN n, r, neighbor LIMIT 50" },
            { q: 'shortest path between two nodes', c: "MATCH path = shortestPath((a {name: $nameA})-[*]-(b {name: $nameB}))\nRETURN path" },
            { q: 'most connected objects', c: "MATCH (o:Object)-[r]-()\nRETURN o.name AS name, count(r) AS degree\nORDER BY degree DESC LIMIT 30" },
            { q: 'anomalies and their impact', c: "MATCH (a:Anomaly)-[r:ANOMALY_RESONANCE]->(target)\nRETURN a.parentTypeName AS source, a.anomalyType AS anomaly, a.severity\nORDER BY a.severity DESC" },
            { q: 'types and their relationships as graph', c: "MATCH (t:ObjectType)\nOPTIONAL MATCH (t)-[r:RELATES_TO]->(t2:ObjectType)\nRETURN t, r, t2 LIMIT 200" },
            { q: 'objects without connections', c: "MATCH (o:Object)\nWHERE NOT (o)-[:LINKED_TO]-()\nRETURN o.name, o.objectTypeId LIMIT 50" },
            { q: 'cross type link distribution', c: "MATCH (a:Object)-[:LINKED_TO]->(b:Object)\nMATCH (a)-[:INSTANCE_OF]->(ta:ObjectType)\nMATCH (b)-[:INSTANCE_OF]->(tb:ObjectType)\nRETURN ta.name AS source, tb.name AS target, count(*) AS links\nORDER BY links DESC" },
            { q: 'community members', c: "MATCH (ot:ObjectType)\nWHERE ot.communityLabel = toInteger($communityId)\nRETURN ot.name, ot.hubScore, ot.influenceScore\nORDER BY ot.influenceScore DESC" },
          ];

          // Simple keyword scoring — fast, no embedding needed
          const qLower = question.toLowerCase();
          const scored = FEW_SHOTS.map(fs => {
            const words = fs.q.toLowerCase().split(/\s+/);
            const score = words.filter(w => qLower.includes(w)).length;
            return { ...fs, score };
          }).sort((a, b) => b.score - a.score);
          const topShots = scored.slice(0, 3);

          const fewShotText = topShots.map(fs =>
            `Question: ${fs.q}\nCypher:\n${fs.c}`
          ).join('\n\n');

          // ── Step 3: Build prompt and call Gemini ──
          const nodeCtx = selNode
            ? `\nThe user has selected a node: id="${selNode}"${selName ? `, name="${selName}"` : ''}. Use this as context if the question refers to "this node", "selected", etc.`
            : '';

          // ── Step 3: Detect intent — graph vs table ──
          const questionLc = question.toLowerCase();
          const wantsGraph = /show|visuali|graph|map|draw|connect|relationship|neighbor|path|network|linked|tree|cluster/i.test(questionLc);
          const wantsTable = /count|how many|list|rank|top|bottom|distribution|percentage|average|sum|compare|stat/i.test(questionLc);
          const wantsSimilar = /similar|like|resembl|closest|nearest|embedding/i.test(questionLc);

          // Default: if ambiguous, prefer graph (it's more visual and useful)
          const outputMode = wantsTable && !wantsGraph ? 'table' : 'graph';

          const outputInstruction = outputMode === 'graph'
            ? [
                'OUTPUT FORMAT: The user wants VISUAL graph results.',
                'RETURN full node variables (e.g. RETURN n, r, m) — NOT properties with AS aliases.',
                'This allows the frontend to render nodes and edges on a canvas.',
                'Example: MATCH (t:ObjectType) RETURN t  — NOT RETURN t.name AS type',
                'Example: MATCH (a)-[r]->(b) RETURN a, r, b  — NOT RETURN a.name, type(r)',
                'For paths: RETURN path — the frontend extracts nodes and edges automatically.',
              ].join('\n')
            : [
                'OUTPUT FORMAT: The user wants TABULAR results.',
                'RETURN named columns with AS aliases for clean table headers.',
                'Example: RETURN t.name AS type, count(o) AS count',
                'Use ORDER BY and LIMIT for ranking queries.',
              ].join('\n');

          const systemPrompt = [
            'You are a Cypher query expert for Neo4j. Generate ONLY valid read-only Cypher.',
            'Output ONLY the Cypher query — no markdown, no backticks, no explanation.',
            'Always use $userId parameter for user isolation (it is auto-injected).',
            outputInstruction,
            'Never use CREATE, DELETE, SET, MERGE, DROP, or REMOVE.',
            'Use OPTIONAL MATCH when a pattern might not exist.',
            'Always add LIMIT (50-200) to avoid overwhelming results.',
            'Available indexes: fulltext (capability_search), vector (twin_object_embedding), spatial (obj_location_idx).',
          ].join('\n');

          const userPrompt = [
            '## Database Schema',
            schemaCtx,
            '',
            '## Examples',
            fewShotText,
            nodeCtx,
            '',
            `## Question`,
            question,
            '',
            'Generate the Cypher query:',
          ].join('\n');

          const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`;

          const geminiRes = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                { role: 'user', parts: [{ text: systemPrompt + '\n\n' + userPrompt }] },
              ],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 1024,
                topP: 0.95,
              },
            }),
          });

          if (!geminiRes.ok) {
            const errText = await geminiRes.text().catch(() => `HTTP ${geminiRes.status}`);
            return NextResponse.json({ error: `Gemini API error: ${errText}` }, { status: 502 });
          }

          const geminiData = await geminiRes.json();
          let cypher = geminiData.candidates?.[0]?.content?.parts?.[0]?.text || '';

          // ── Step 4: Clean + validate ──
          // Strip markdown fences if LLM wrapped it
          cypher = cypher.replace(/^```(?:cypher)?\n?/i, '').replace(/\n?```$/i, '').trim();

          // Remove any leading/trailing whitespace lines
          cypher = cypher.split('\n').map((l: string) => l.trimEnd()).join('\n').trim();

          if (!cypher || cypher.length < 5) {
            return NextResponse.json({ error: 'AI could not generate a valid query for this question. Try rephrasing.' }, { status: 422 });
          }

          // Validate: no write ops
          const upperCypher = cypher.toUpperCase();
          const hasWrite = ['CREATE ', 'DELETE ', 'DETACH ', 'DROP ', 'REMOVE ', ' SET ', 'MERGE ']
            .some(op => upperCypher.includes(op));
          if (hasWrite) {
            return NextResponse.json({
              error: 'AI generated a write query which is not allowed. Try asking a read-only question.',
              cypher, // Still return it so user can see what was generated
            }, { status: 403 });
          }

          // ── Step 5: Generate explanation ──
          // Simple heuristic explanation from the Cypher structure
          const returnMatch = cypher.match(/RETURN\s+(.+?)(?:\s+ORDER|\s+LIMIT|\s*$)/is);
          const matchCount = (cypher.match(/\bMATCH\b/gi) || []).length;
          const hasPath = /shortestPath|path/i.test(cypher);
          const hasAgg = /count\(|sum\(|avg\(|collect\(/i.test(cypher);
          const hasVector = /vector\.queryNodes/i.test(cypher);
          const hasFulltext = /fulltext\.queryNodes/i.test(cypher);

          let explanation = 'Queries your graph';
          if (hasPath) explanation = 'Finds paths in your graph';
          else if (hasVector) explanation = 'Searches by semantic similarity';
          else if (hasFulltext) explanation = 'Searches with fuzzy text matching';
          else if (hasAgg) explanation = 'Aggregates data from your graph';
          else if (matchCount > 2) explanation = 'Traverses multiple patterns in your graph';
          else if (outputMode === 'graph') explanation = 'Visualizes nodes and relationships';
          else explanation = 'Retrieves data from your graph';

          const confidence: 'high' | 'medium' | 'low' =
            topShots[0]?.score >= 3 ? 'high' :
            topShots[0]?.score >= 1 ? 'medium' : 'low';

          return NextResponse.json({ cypher, explanation, confidence, outputMode });
        } catch (err: any) {
          return NextResponse.json({ error: err.message || 'Text2Cypher failed' }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════
      // TEXT2CYPHER-FIX — v10.0: Self-healing query correction
      //
      // When a generated query fails, the user can send the failed
      // Cypher + error message back for AI-powered correction.
      // Max 2 retries to prevent infinite loops.
      // ════════════════════════════════════════════════════════════

      case 'text2cypher-fix': {
        const { question: fixQ, failedCypher, error: fixError } = body;
        if (!failedCypher || !fixError) {
          return NextResponse.json({ error: 'failedCypher and error are required' }, { status: 400 });
        }

        const geminiKey = process.env.GEMINI_API_KEY;
        if (!geminiKey) {
          return NextResponse.json({ error: 'GEMINI_API_KEY not configured' }, { status: 501 });
        }

        try {
          const fixPrompt = [
            'You are a Cypher query expert. A query failed with an error.',
            'Fix the query. Output ONLY the corrected Cypher — no markdown, no backticks, no explanation.',
            'Never use CREATE, DELETE, SET, MERGE, DROP, or REMOVE.',
            '',
            fixQ ? `Original question: ${fixQ}` : '',
            '',
            'Failed Cypher:',
            failedCypher,
            '',
            'Error message:',
            fixError,
            '',
            'Corrected Cypher:',
          ].filter(Boolean).join('\n');

          const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`;

          const res = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: fixPrompt }] }],
              generationConfig: { temperature: 0.05, maxOutputTokens: 1024 },
            }),
          });

          if (!res.ok) {
            return NextResponse.json({ error: 'Gemini API error during fix' }, { status: 502 });
          }

          const data = await res.json();
          let cypher = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
          cypher = cypher.replace(/^```(?:cypher)?\n?/i, '').replace(/\n?```$/i, '').trim();

          if (!cypher || cypher.length < 5) {
            return NextResponse.json({ error: 'AI could not fix the query. Try rewriting manually.' }, { status: 422 });
          }

          return NextResponse.json({ cypher, explanation: 'AI-corrected query' });
        } catch (err: any) {
          return NextResponse.json({ error: err.message }, { status: 500 });
        }
      }

      // ════════════════════════════════════════════════════════════
      // EMBEDDING-STATS — v9.0: Check embedding coverage
      // ════════════════════════════════════════════════════════════

      case 'embedding-stats': {
        const labels = ['ObjectType', 'Object', 'Segment', 'Property', 'LinkPattern', 'Anomaly', 'CrossBridge', 'DataSource'];
        const stats: Record<string, { total: number; embedded: number }> = {};
        const session = getNeo4jSession('READ');
        try {
          for (const label of labels) {
            const result = await session.run(
              `MATCH (n:${label} {userId: $userId})
               RETURN count(n) AS total, count(n.embeddingAt) AS embedded`,
              { userId },
            );
            const row = result.records[0];
            stats[label] = {
              total: row?.get('total')?.toNumber?.() ?? row?.get('total') ?? 0,
              embedded: row?.get('embedded')?.toNumber?.() ?? row?.get('embedded') ?? 0,
            };
          }
          const totalNodes = Object.values(stats).reduce((s, v) => s + v.total, 0);
          const totalEmbedded = Object.values(stats).reduce((s, v) => s + v.embedded, 0);
          return NextResponse.json({
            stats,
            summary: { totalNodes, totalEmbedded, coverage: totalNodes > 0 ? Math.round(totalEmbedded / totalNodes * 100) : 0 },
          });
        } finally {
          await session.close();
        }
      }

      // ════════════════════════════════════════════════════════════
      // SCHEMA-META — v8.0: Returns labels, property keys, and
      // relationship types for Monaco autocompletion in the console.
      // Lightweight: reads from already-indexed metadata.
      // ════════════════════════════════════════════════════════════

      // ════════════════════════════════════════════════════════════
      // JOIN-SCHEMA — ObjectTypes + REAL_LINK edges for cross-type join builder
      // Returns the "joinable" graph: which types exist and how they're connected
      // via actual instance-level LINKED_TO relationships (aggregated as REAL_LINK).
      // ════════════════════════════════════════════════════════════
      case 'join-schema': {
        const session = getNeo4jSession('READ');
        try {
          // Step 1: Get all ObjectTypes
          const typesResult = await session.run(
            `MATCH (ot:ObjectType {userId: $userId})
             RETURN ot.id AS id, ot.name AS name,
                    COALESCE(ot.totalObjects, 0) AS instanceCount
             ORDER BY ot.name`,
            { userId },
          );

          // Step 2: Discover actual cross-type links from LINKED_TO edges.
          // This is the ground truth — works even if REAL_LINK hasn't been computed.
          const linksResult = await session.run(
            `MATCH (src:Object {userId: $userId})-[r:LINKED_TO]->(tgt:Object {userId: $userId})
             WHERE src.objectTypeId <> tgt.objectTypeId
             WITH src.objectTypeId AS srcTypeId,
                  tgt.objectTypeId AS tgtTypeId,
                  count(r) AS linkCount,
                  collect(DISTINCT r.linkTypeName) AS linkTypeNames,
                  avg(COALESCE(r.confidence, 1.0)) AS avgConf
             RETURN srcTypeId, tgtTypeId, linkCount,
                    linkTypeNames, avgConf
             ORDER BY linkCount DESC`,
            { userId },
          );

          // Build type map
          const typeMap = new Map<string, { id: string; name: string; instanceCount: number; links: any[] }>();
          for (const r of typesResult.records) {
            const raw = r.get('instanceCount');
            typeMap.set(r.get('id'), {
              id: r.get('id'),
              name: r.get('name'),
              instanceCount: typeof raw === 'object' ? (raw as any).toNumber?.() ?? raw : raw,
              links: [],
            });
          }

          // Attach links
          for (const r of linksResult.records) {
            const srcType = typeMap.get(r.get('srcTypeId'));
            const tgtType = typeMap.get(r.get('tgtTypeId'));
            if (!srcType || !tgtType) continue;
            const rawCount = r.get('linkCount');
            const names: string[] = r.get('linkTypeNames') || [];
            srcType.links.push({
              targetId: tgtType.id,
              targetName: tgtType.name,
              linkCount: typeof rawCount === 'object' ? (rawCount as any).toNumber?.() ?? rawCount : rawCount,
              linkTypeNames: names.filter(Boolean).join(', '),
              avgConfidence: r.get('avgConf'),
            });
          }

          return NextResponse.json({ types: [...typeMap.values()] });
        } catch (err: any) {
          return NextResponse.json({ error: err.message }, { status: 500 });
        } finally {
          await session.close();
        }
      }

      // ════════════════════════════════════════════════════════════
      // UPDATE-PROPERTIES — Mutate Object properties (inline + bulk)
      // Writes to Supabase, then triggers incremental Neo4j sync.
      // Accepts single or multiple object IDs with a property patch.
      // ════════════════════════════════════════════════════════════
      case 'update-properties': {
        const objectIds: string[] = Array.isArray(body.objectIds) ? body.objectIds : (body.objectId ? [body.objectId] : []);
        const patch: Record<string, any> | undefined = body.patch;       // { status: 'standby', year: 2024 }
        const nameUpdate: string | undefined = body.name;                 // Optional name change (single only)

        if (objectIds.length === 0) {
          return NextResponse.json({ error: 'objectIds (array) or objectId (string) required' }, { status: 400 });
        }
        if (!patch && nameUpdate === undefined) {
          return NextResponse.json({ error: 'patch (object) or name (string) required' }, { status: 400 });
        }
        const supabaseAdmin = (await import('@/lib/db/client')).default;
        if (objectIds.length > 500) {
          return NextResponse.json({ error: 'Max 500 objects per batch' }, { status: 400 });
        }

        try {
          const results: { id: string; ok: boolean; error?: string }[] = [];

          for (const objId of objectIds) {
            try {
              // 1. Read current object
              const { data: obj, error: readErr } = await supabaseAdmin
                .from('objects').select('id, object_type_id, properties, name')
                .eq('id', objId).eq('user_id', userId).single();
              if (readErr || !obj) {
                results.push({ id: objId, ok: false, error: 'Not found' });
                continue;
              }

              // 2. Merge patch into properties
              const updates: Record<string, any> = { updated_at: new Date().toISOString() };
              if (patch) {
                const merged = { ...(obj.properties || {}), ...patch };
                // Remove keys explicitly set to null (user wants to delete)
                for (const [k, v] of Object.entries(patch)) {
                  if (v === null) delete merged[k];
                }
                updates.properties = merged;
              }
              if (nameUpdate !== undefined && objectIds.length === 1) {
                updates.name = nameUpdate.trim();
                const { generatePrimaryKey } = await import('@/lib/utils/primary-key');
                updates.primary_key = generatePrimaryKey(nameUpdate);
              }

              // 3. Write to Supabase
              const { error: writeErr } = await supabaseAdmin
                .from('objects').update(updates).eq('id', objId).eq('user_id', userId);
              if (writeErr) {
                results.push({ id: objId, ok: false, error: writeErr.message });
                continue;
              }

              // 4. Incremental Neo4j sync (fire-and-forget)
              const { incrementalObjectUpsert } = await import('@/lib/canvas/helper/incremental-sync');
              incrementalObjectUpsert(userId, obj.object_type_id, [objId]).catch(() => {});

              results.push({ id: objId, ok: true });
            } catch (err: any) {
              results.push({ id: objId, ok: false, error: err.message });
            }
          }

          const successCount = results.filter(r => r.ok).length;
          return NextResponse.json({
            updated: successCount,
            total: objectIds.length,
            results,
          });
        } catch (err: any) {
          return NextResponse.json({ error: err.message }, { status: 500 });
        }
      }

      case 'schema-meta': {
        const session = getNeo4jSession('READ');
        try {
          // Labels in user's graph
          const labelsResult = await session.run(
            `MATCH (n {userId: $userId})
             WITH DISTINCT labels(n) AS lbls
             UNWIND lbls AS lbl
             RETURN DISTINCT lbl AS label
             ORDER BY lbl`,
            { userId },
          );
          const labels = labelsResult.records.map((r: any) => r.get('label') as string);

          // Property keys (sample from nodes — top 500 to stay fast)
          const propsResult = await session.run(
            `MATCH (n {userId: $userId})
             WITH n LIMIT 500
             UNWIND keys(n) AS k
             RETURN DISTINCT k AS key
             ORDER BY k`,
            { userId },
          );
          const propertyKeys = propsResult.records.map((r: any) => r.get('key') as string);

          // Relationship types
          const relTypesResult = await session.run(
            `MATCH (a {userId: $userId})-[r]->(b {userId: $userId})
             RETURN DISTINCT type(r) AS relType
             ORDER BY relType`,
            { userId },
          );
          const relationshipTypes = relTypesResult.records.map((r: any) => r.get('relType') as string);

          return NextResponse.json({ labels, propertyKeys, relationshipTypes });
        } catch (err: any) {
          return NextResponse.json({ error: err.message }, { status: 500 });
        } finally {
          await session.close();
        }
      }

      case 'cypher-query': {
        const rawQuery = body.query;
        if (!rawQuery || typeof rawQuery !== 'string') {
          return NextResponse.json({ error: 'query (string) is required' }, { status: 400 });
        }

        // Accept user-provided params (for parameterized queries)
        const userParams: Record<string, any> = body.params || {};

        // ── v9.0: Smart read-only enforcement ──
        // Instead of blocking keywords naively, we:
        //   1. Strip CYPHER 25 / CYPHER 5 prefix (pass through to driver)
        //   2. Block mutation statements (CREATE, DELETE, SET, MERGE, DROP, REMOVE)
        //   3. Whitelist safe CALL procedures (db.index.*, apoc read-only, dbms.*)
        //   4. Block any other CALL that's not whitelisted
        let cypherPrefix = '';
        let queryBody = rawQuery;
        const prefixMatch = rawQuery.match(/^\s*(CYPHER\s+(?:25|5))\s+/i);
        if (prefixMatch) {
          cypherPrefix = prefixMatch[1].toUpperCase() + ' ';
          queryBody = rawQuery.slice(prefixMatch[0].length);
        }

        const upperBody = queryBody.toUpperCase().trim();

        // Block mutation keywords
        const mutationOps = ['CREATE ', 'DELETE ', 'DETACH ', 'DROP ', 'REMOVE ', ' SET ', 'MERGE '];
        const hasMutation = mutationOps.some(op => 
          upperBody.startsWith(op.trim()) || upperBody.includes(op)
        );
        if (hasMutation) {
          return NextResponse.json({ 
            error: 'Write operations are blocked. The console is read-only for safety.' 
          }, { status: 403 });
        }

        // Whitelist safe CALL procedures
        const SAFE_PROCEDURES = [
          'db.index.fulltext.queryNodes',
          'db.index.fulltext.queryRelationships',
          'db.index.vector.queryNodes',
          'db.index.vector.queryRelationships',
          'db.labels',
          'db.relationshipTypes',
          'db.propertyKeys',
          'db.indexes',
          'db.constraints',
          'db.schema.nodeTypeProperties',
          'db.schema.relTypeProperties',
          'db.schema.visualization',
          'db.stats.retrieve',
          'dbms.components',
          'dbms.queryJmx',
          // APOC read-only procedures
          'apoc.path.expand',
          'apoc.path.expandConfig',
          'apoc.path.subgraphAll',
          'apoc.path.subgraphNodes',
          'apoc.path.spanningTree',
          'apoc.neighbors.tohop',
          'apoc.neighbors.tohop.count',
          'apoc.neighbors.byhop',
          'apoc.neighbors.byhop.count',
          'apoc.node.degree',
          'apoc.node.degree.in',
          'apoc.node.degree.out',
          'apoc.node.relationship.types',
          'apoc.nodes.connected',
          'apoc.nodes.isDense',
          'apoc.coll.sort',
          'apoc.coll.sortNodes',
          'apoc.coll.sortMaps',
          'apoc.coll.union',
          'apoc.coll.intersection',
          'apoc.coll.subtract',
          'apoc.coll.frequencies',
          'apoc.coll.duplicates',
          'apoc.coll.flatten',
          'apoc.coll.zip',
          'apoc.map.fromLists',
          'apoc.map.fromPairs',
          'apoc.map.merge',
          'apoc.map.clean',
          'apoc.map.groupBy',
          'apoc.map.sortedProperties',
          'apoc.text.join',
          'apoc.text.clean',
          'apoc.text.compareCleaned',
          'apoc.text.distance',
          'apoc.text.sorensenDiceSimilarity',
          'apoc.text.fuzzyMatch',
          'apoc.text.levenshteinDistance',
          'apoc.text.levenshteinSimilarity',
          'apoc.convert.toJson',
          'apoc.convert.fromJsonList',
          'apoc.convert.fromJsonMap',
          'apoc.meta.nodeTypeProperties',
          'apoc.meta.relTypeProperties',
          'apoc.meta.schema',
          'apoc.meta.graph',
          'apoc.meta.stats',
          // GenAI (Cypher 25)
          'genai.vector.encode',
          'genai.vector.encodeBatch',
          'ai.text.embed',
          'ai.text.embedBatch',
          'ai.text.completion',
          'ai.text.embed.providers',
          'db.index.fulltext.listAvailableAnalyzers',
        ];

        // Check CALL statements against whitelist
        const callPattern = /\bCALL\s+([a-zA-Z_][\w.]*)/gi;
        let callMatch;
        while ((callMatch = callPattern.exec(queryBody)) !== null) {
          const procName = callMatch[1];
          const isAllowed = SAFE_PROCEDURES.some(safe => 
            procName === safe || procName.startsWith(safe + '.')
          );
          if (!isAllowed) {
            return NextResponse.json({ 
              error: `Procedure "${procName}" is not allowed. Only read-only procedures are permitted.`,
              allowedPrefixes: ['db.index.*', 'db.labels', 'db.schema.*', 'dbms.*', 'apoc.path.*', 'apoc.coll.*', 'apoc.map.*', 'apoc.text.*', 'apoc.convert.*', 'apoc.meta.*', 'apoc.node.*', 'genai.vector.*', 'ai.text.*'],
            }, { status: 403 });
          }
        }

        // ── EXPLAIN / PROFILE support ──
        const isExplain = upperBody.startsWith('EXPLAIN ');
        const isProfile = upperBody.startsWith('PROFILE ');

        // ── User isolation ──
        const needsIsolation = !rawQuery.includes('$userId') && !rawQuery.includes('userId');
        let isolatedQuery = queryBody;
        if (needsIsolation && !isExplain && !isProfile) {
          isolatedQuery = injectUserIdFilter(queryBody, userId);
        }

        // Re-attach CYPHER prefix if present
        const safeCypher = (isExplain || isProfile)
          ? cypherPrefix + queryBody
          : cypherPrefix + enforceLimit(isolatedQuery, MAX_QUERY_LIMIT);

        const session = getNeo4jSession('READ');
        try {
          const tx = session.beginTransaction();
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Query timeout exceeded')), QUERY_TIMEOUT_MS),
          );

          const finalParams = { ...userParams, userId };
          console.log('[cypher-query] DEBUG', { safeCypher, params: finalParams });
          const queryPromise = tx.run(safeCypher, finalParams).then(async (result) => {
            await tx.commit();
            return result;
          });

          const result = await Promise.race([queryPromise, timeoutPromise]);

          // ── EXPLAIN / PROFILE: return plan only ──
          if (isExplain || isProfile) {
            const plan = (result.summary as any)?.plan || (result.summary as any)?.profile || null;
            const profileStats = isProfile ? (result.summary as any)?.profile : null;

            function flattenPlan(p: any): any {
              if (!p) return null;
              return {
                operatorType: p.operatorType || p.operator || 'Unknown',
                arguments: p.arguments || {},
                identifiers: p.identifiers || [],
                dbHits: p.dbHits ?? null,
                rows: p.rows ?? null,
                estRows: p.arguments?.EstimatedRows ?? null,
                children: (p.children || []).map(flattenPlan),
              };
            }

            return NextResponse.json({
              type: isExplain ? 'explain' : 'profile',
              plan: flattenPlan(plan || profileStats),
              columns: [],
              rows: [],
              rowCount: 0,
              executionTimeMs: 0,
            });
          }

          // ── Extract graph data from Neo4j records ──
          // Neo4j Node objects have .labels, .properties, .identity
          // Neo4j Relationship objects have .type, .properties, .start, .end
          // Neo4j Path objects have .segments containing nodes + relationships
          const graphNodes = new Map<string, { id: string; label: string; properties: Record<string, any> }>();
          const graphEdges = new Map<string, { id: string; from: string; to: string; type: string; properties: Record<string, any> }>();

          function extractNode(node: any) {
            if (!node || typeof node !== 'object') return;
            if (node.labels && node.properties && node.identity !== undefined) {
              const id = node.properties.id || node.identity.toString();
              if (!graphNodes.has(id)) {
                graphNodes.set(id, {
                  id,
                  label: node.labels[0] || 'Unknown',
                  properties: { ...node.properties },
                });
              }
            }
          }

          function extractRelationship(rel: any) {
            if (!rel || typeof rel !== 'object') return;
            if (rel.type && rel.start !== undefined && rel.end !== undefined) {
              const id = rel.identity?.toString() || `${rel.start}-${rel.type}-${rel.end}`;
              if (!graphEdges.has(id)) {
                graphEdges.set(id, {
                  id,
                  from: rel.startNodeElementId || rel.start.toString(),
                  to: rel.endNodeElementId || rel.end.toString(),
                  type: rel.type,
                  properties: { ...rel.properties },
                });
              }
            }
          }

          function extractPath(path: any) {
            if (!path || !path.segments) return;
            for (const seg of path.segments) {
              extractNode(seg.start);
              extractNode(seg.end);
              extractRelationship(seg.relationship);
            }
          }

          // Flatten records into tabular rows + extract graph entities
          const columns: string[] = result.records.length > 0
            ? result.records[0].keys as string[]
            : [];

          const rows: Record<string, any>[] = [];

          for (const record of result.records) {
            const row: Record<string, any> = {};

            for (const key of columns) {
              const val = record.get(key);

              // Extract graph entities from values
              if (val && typeof val === 'object') {
                if (val.labels) {
                  // Node
                  extractNode(val);
                  row[key] = val.properties?.name || val.properties?.id || val.labels.join(':');
                } else if (val.type && val.start !== undefined) {
                  // Relationship
                  extractRelationship(val);
                  row[key] = val.type;
                } else if (val.segments) {
                  // Path
                  extractPath(val);
                  row[key] = `Path(${val.segments.length} hops)`;
                } else if (typeof val.toNumber === 'function') {
                  // Neo4j Integer
                  row[key] = val.toNumber();
                } else {
                  row[key] = JSON.stringify(val);
                }
              } else {
                row[key] = val;
              }
            }

            rows.push(row);
          }

          // ── Resolve graph edge from/to to use .id property instead of internal IDs ──
          // Neo4j internal element IDs (like "4:xxx:123") need to map to our .id properties
          const elementIdToOurId = new Map<string, string>();

          function registerNodeElementId(node: any) {
            if (node && node.labels && node.properties && node.elementId) {
              const ourId = node.properties.id || node.identity?.toString();
              if (ourId) elementIdToOurId.set(node.elementId, ourId);
            }
          }

          for (const record of result.records) {
            for (const key of columns) {
              const val = record.get(key);
              if (!val || typeof val !== 'object') continue;

              if (val.labels) {
                // Direct node
                registerNodeElementId(val);
              } else if (val.segments) {
                // Path — register each node in every segment
                for (const seg of val.segments) {
                  registerNodeElementId(seg.start);
                  registerNodeElementId(seg.end);
                }
              }
            }
          }

          // Remap edge from/to
          const finalEdges = [...graphEdges.values()].map(e => ({
            ...e,
            from: elementIdToOurId.get(e.from) || e.from,
            to: elementIdToOurId.get(e.to) || e.to,
          }));

          const hasGraphData = graphNodes.size > 0 || finalEdges.length > 0;

          return NextResponse.json({
            columns,
            rows,
            rowCount: rows.length,
            executionTimeMs: 0, // client computes actual elapsed
            limitApplied: MAX_QUERY_LIMIT,
            ...(hasGraphData ? {
              graphData: {
                nodes: [...graphNodes.values()],
                edges: finalEdges,
              },
            } : {}),
          });
        } catch (err: any) {
          if (err.message === 'Query timeout exceeded') {
            return NextResponse.json({
              error: `Query exceeded ${QUERY_TIMEOUT_MS / 1000}s timeout. Try a more specific query or add a LIMIT clause.`,
            }, { status: 408 });
          }
          return NextResponse.json({ error: err.message }, { status: 400 });
        } finally {
          await session.close();
        }
      }

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}`,
          validActions: [
            'weave', 'rebuild', 'scaffold-knowledge', 'knowledge-status', 'refresh-knowledge',
            'graph', 'twin-graph', 'instances',
            'metrics', 'communities', 'health', 'flow', 'risks',
            'connections', 'cascade', 'path', 'community', 'similarity',
            'query', 'cypher-query', 'text2cypher', 'text2cypher-fix', 'schema-meta', 'embedding-stats', 'clear',
          ],
        }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[twin] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}