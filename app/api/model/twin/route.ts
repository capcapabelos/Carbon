// app/api/model/twin/route.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin API v7.0 — Cypher Console
// ═══════════════════════════════════════════════════════════════════
//
// v7.0 CHANGES (from v6.0):
// ─────────────────────────────────────────────────────────────────
// ADDED:
//   - 'cypher-query' action: Enhanced query handler for Twin Console.
//     Like 'query' but extracts Neo4j Node/Relationship/Path objects
//     from records into a flat { nodes, edges } graphData structure.
//     This enables the Twin Cypher Console to render results both as
//     a table and as nodes/edges on the NVL canvas.
//     Read-only enforcement, LIMIT auto-append, timeout — all inherited.
//
// v6.0 (retained): All other actions unchanged.
//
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

// ============================================================================
// GET: Twin overview — v6.0: +instance vitals
// ============================================================================

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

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
    const body = await req.json();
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

      case 'cypher-query': {
        const rawQuery = body.query;
        if (!rawQuery || typeof rawQuery !== 'string') {
          return NextResponse.json({ error: 'query (string) is required' }, { status: 400 });
        }

        // Read-only enforcement (same as 'query' action)
        const upper = rawQuery.toUpperCase().trim();
        const writeOps = ['CREATE', 'DELETE', 'DETACH', 'DROP', 'REMOVE', 'SET', 'MERGE'];
        if (writeOps.some((op: string) => upper.startsWith(op) || upper.includes(` ${op} `))) {
          return NextResponse.json({ error: 'Only read queries allowed. Write operations are blocked for safety.' }, { status: 403 });
        }

        const safeCypher = enforceLimit(rawQuery, MAX_QUERY_LIMIT);

        const session = getNeo4jSession('READ');
        try {
          const tx = session.beginTransaction();
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Query timeout exceeded')), QUERY_TIMEOUT_MS),
          );

          const queryPromise = tx.run(safeCypher, { userId }).then(async (result) => {
            await tx.commit();
            return result;
          });

          const result = await Promise.race([queryPromise, timeoutPromise]);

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
          for (const record of result.records) {
            for (const key of columns) {
              const val = record.get(key);
              if (val && val.labels && val.properties && val.elementId) {
                const ourId = val.properties.id || val.identity?.toString();
                if (ourId) elementIdToOurId.set(val.elementId, ourId);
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
            'weave', 'rebuild', 'scaffold-knowledge', 'knowledge-status',
            'graph', 'twin-graph', 'instances',
            'metrics', 'communities', 'health', 'flow', 'risks',
            'connections', 'cascade', 'path', 'community', 'similarity',
            'query', 'cypher-query', 'clear',
          ],
        }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[twin] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}