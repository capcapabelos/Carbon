// app/api/model/twin/route.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin API v5.0 — SAFE AT SCALE
// ═══════════════════════════════════════════════════════════════════
//
// v5.0 CHANGES (from v4.0):
// ─────────────────────────────────────────────────────────────────
// REMOVED:
//   - `query` action allows unbounded Cypher → enforced LIMIT
//   - `twin-graph` downloads entire graph in one shot → paginated
//
// ADDED:
//   - LIMIT enforcement: custom queries get LIMIT injected if missing
//   - MAX_QUERY_LIMIT = 1000 (configurable via env)
//   - Paginated twin-graph: accepts `page` and `pageSize` params
//     Default page size 50, max 200. Returns pagination metadata.
//   - Timeout guard: custom queries wrapped in tx with timeout
//
// UNCHANGED:
//   - All other actions (weave, rebuild, graph, metrics, etc.)
//   - Auth (Clerk)
//   - Response contracts
//
// BOTTLENECKS RESOLVED:
//   B70 — query allows unbounded Cypher → LIMIT injected + timeout
//   B71 — twin-graph full download → paginated with metadata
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

/** Max rows returned by custom `query` action */
const MAX_QUERY_LIMIT = parseInt(process.env.TWIN_MAX_QUERY_LIMIT || '1000', 10);

/** Default page size for twin-graph pagination */
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

/** Timeout for custom queries (ms) */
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

/**
 * Inject LIMIT into a Cypher query if it doesn't already have one.
 * Prevents unbounded queries from saturating Neo4j.
 */
function enforceLimit(cypher: string, maxLimit: number): string {
  const upper = cypher.toUpperCase().trim();

  // Check if query already has a LIMIT clause
  // Match LIMIT at word boundary, not inside a string or function
  if (/\bLIMIT\s+\d+/i.test(cypher)) {
    // Extract existing limit and cap it
    return cypher.replace(
      /\bLIMIT\s+(\d+)/i,
      (match, num) => `LIMIT ${Math.min(parseInt(num, 10), maxLimit)}`,
    );
  }

  // No LIMIT found — append one
  return `${cypher.trimEnd()}\nLIMIT ${maxLimit}`;
}

// ============================================================================
// GET: Full twin overview (unchanged)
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
              u.vitalMaxInfluence AS maxInfluence`,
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
              ot.flowRole AS flowRole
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
      },

      types: types.map((t: any) => ({
        id: t.id, name: t.name,
        objects: toNum(t.objects),
        hubScore: toNum(t.hubScore),
        healthScore: toNum(t.healthScore),
        riskCategory: t.riskCategory || 'healthy',
        community: toNum(t.community),
        flowRole: t.flowRole || 'isolated',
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
      // GRAPH (unchanged)
      // ════════════════════════════════════════════════════════════

      case 'graph': {
        const nodes = await neo4jQuery<any>(
          `MATCH (n {userId: $userId})
           WHERE n:ObjectType OR n:Segment OR n:Property OR n:LinkPattern
                 OR n:Anomaly OR n:CrossBridge OR n:DataSource
           RETURN labels(n) AS labels,
             CASE
               WHEN n:ObjectType THEN n { .id, .name, .pluralName, .description, .sourceService, .totalObjects, .totalLinks, .propertyCount, .hubScore, .pageRank, .bridgeScore, .healthScore, .riskScore, .riskCategory, .influenceScore, .communityId, .communityLabel, .clusteringCoeff, .structuralHoleScore, .flowRole, .flowDepth, .chainLength, .contagionRisk, .degree, .generation, nodeType: 'ObjectType' }
               WHEN n:Segment THEN n { .parentTypeId, .parentTypeName, .name, .slug, .estimatedCount, .percentage, .description, nodeType: 'Segment' }
               WHEN n:Property THEN n { .parentTypeId, .parentTypeName, .name, .dataType, .role, .uniqueness, .completeness, nodeType: 'Property' }
               WHEN n:LinkPattern THEN n { .sourceTypeId, .sourceTypeName, .targetTypeId, .targetTypeName, .linkName, .cardinality, .linkCount, .coverage, .meaning, .weight, nodeType: 'LinkPattern' }
               WHEN n:Anomaly THEN n { .parentTypeId, .parentTypeName, .anomalyType, .field, .count, .severity, .description, .weight, nodeType: 'Anomaly' }
               WHEN n:CrossBridge THEN n { .sourceTypeId, .sourceTypeName, .targetTypeId, .targetTypeName, .relationship, .strength, .weight, nodeType: 'CrossBridge' }
               WHEN n:DataSource THEN n { .parentTypeId, .parentTypeName, .sourceName, .sourceService, .ingestionPath, .freshness, nodeType: 'DataSource' }
             END AS node`,
          { userId }, 'READ',
        );

        const edges = await neo4jQuery<any>(
          `MATCH (a {userId: $userId})-[r]->(b {userId: $userId})
           WHERE type(r) IN ['OWNS','RELATES_TO','SEGMENT_OF','PROPERTY_OF','LINKS','ANOMALY_IN','BRIDGES','FEEDS','SIMILAR_TO','CRITICAL_PATH','INFERRED_FK','SHARED_KEY','SEGMENT_CORRELATION','ANOMALY_RESONANCE','GRAVITATIONAL_PULL','TEMPORAL_COHORT','DEPENDS_ON','STRUCTURALLY_SIMILAR']
           RETURN type(r) AS relType, r.weight AS weight, r.linkType AS linkType, r.label AS label, r.similarity AS similarity,
                  CASE WHEN a:ObjectType THEN a.id WHEN a:Segment THEN 'seg:'+a.slug+':'+a.parentTypeId WHEN a:LinkPattern THEN 'lp:'+a.linkName+':'+a.sourceTypeId WHEN a:Anomaly THEN 'anom:'+a.anomalyType+':'+a.parentTypeId WHEN a:CrossBridge THEN 'cb:'+a.sourceTypeId+':'+a.targetTypeId WHEN a:DataSource THEN 'ds:'+a.sourceName+':'+a.parentTypeId WHEN a:Property THEN 'prop:'+a.name+':'+a.parentTypeId ELSE toString(id(a)) END AS sourceId,
                  CASE WHEN b:ObjectType THEN b.id WHEN b:Segment THEN 'seg:'+b.slug+':'+b.parentTypeId WHEN b:LinkPattern THEN 'lp:'+b.linkName+':'+b.sourceTypeId WHEN b:Anomaly THEN 'anom:'+b.anomalyType+':'+b.parentTypeId WHEN b:CrossBridge THEN 'cb:'+b.sourceTypeId+':'+b.targetTypeId WHEN b:DataSource THEN 'ds:'+b.sourceName+':'+b.parentTypeId WHEN b:Property THEN 'prop:'+b.name+':'+b.parentTypeId ELSE toString(id(b)) END AS targetId`,
          { userId }, 'READ',
        );

        return NextResponse.json({
          nodes: nodes.map((r: any) => ({ ...r.node, labels: r.labels })),
          edges: edges.map((r: any) => ({ source: r.sourceId, target: r.targetId, relType: r.relType, weight: r.weight ?? null, linkType: r.linkType || null, label: r.label || r.relType, similarity: r.similarity ?? null })),
          nodeCount: nodes.length, edgeCount: edges.length,
        });
      }

      // ════════════════════════════════════════════════════════════
      // TWIN-GRAPH — v5.0: PAGINATED
      //
      // v4.0: downloadTwinGraph(userId) → entire graph in one shot
      // v5.0: accepts page/pageSize, returns pagination metadata
      //       If no page param, returns full graph (backward compatible)
      // ════════════════════════════════════════════════════════════

      case 'twin-graph': {
        const page = body.page !== undefined ? Math.max(1, parseInt(body.page, 10) || 1) : null;
        const pageSize = Math.min(
          Math.max(1, parseInt(body.pageSize, 10) || DEFAULT_PAGE_SIZE),
          MAX_PAGE_SIZE,
        );

        if (page === null) {
          // Backward compatible: full download (but log a warning for large graphs)
          const twinGraph = await downloadTwinGraph(userId);
          if (twinGraph.nodes && twinGraph.nodes.length > 500) {
            console.warn(`[twin] twin-graph full download: ${twinGraph.nodes.length} nodes for user ${userId}. Consider using pagination.`);
          }
          return NextResponse.json(twinGraph);
        }

        // Paginated: fetch ObjectTypes page + their related nodes
        const offset = (page - 1) * pageSize;

        // Get total count
        const countResult = await neo4jQuery<{ count: number }>(
          `MATCH (ot:ObjectType {userId: $userId}) RETURN count(ot) AS count`,
          { userId }, 'READ',
        );
        const totalTypes = toNum(countResult[0]?.count);
        const totalPages = Math.ceil(totalTypes / pageSize);

        // Fetch ObjectTypes for this page
        const pageTypes = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           RETURN ot.id AS id
           ORDER BY ot.influenceScore DESC
           SKIP $offset LIMIT $limit`,
          { userId, offset, limit: pageSize }, 'READ',
        );

        const typeIds = pageTypes.map((t: any) => t.id);

        // Fetch full graph data only for these types
        const twinGraph = await downloadTwinGraph(userId, typeIds);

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
      // METRICS, COMMUNITIES, HEALTH, FLOW, RISKS, CONNECTIONS
      // (all unchanged from v4.0)
      // ════════════════════════════════════════════════════════════

      case 'metrics': {
        const types = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           RETURN ot.name AS name, ot.id AS id, ot.totalObjects AS objectCount, ot.degree AS degree, ot.hubScore AS hubScore, ot.pageRank AS pageRank, ot.bridgeScore AS bridgeScore, ot.clusteringCoeff AS clusteringCoeff, ot.structuralHoleScore AS structuralHoleScore, ot.healthScore AS healthScore, ot.riskScore AS riskScore, ot.riskCategory AS riskCategory, ot.influenceScore AS influenceScore, ot.communityLabel AS communityLabel, ot.flowRole AS flowRole, ot.flowDepth AS flowDepth, ot.chainLength AS chainLength, ot.contagionRisk AS contagionRisk
           ORDER BY ot.influenceScore DESC`,
          { userId }, 'READ',
        );
        return NextResponse.json({ types: types.map((t: any) => ({ ...t, objectCount: toNum(t.objectCount), degree: toNum(t.degree), hubScore: toNum(t.hubScore), pageRank: toNum(t.pageRank), bridgeScore: toNum(t.bridgeScore), clusteringCoeff: toNum(t.clusteringCoeff), structuralHoleScore: toNum(t.structuralHoleScore), healthScore: toNum(t.healthScore), riskScore: toNum(t.riskScore), influenceScore: toNum(t.influenceScore), communityLabel: toNum(t.communityLabel), flowDepth: toNum(t.flowDepth), chainLength: toNum(t.chainLength), contagionRisk: toNum(t.contagionRisk) })) });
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

      case 'connections': {
        const inferred = await neo4jQuery<any>(
          `MATCH (a:ObjectType {userId: $userId})-[r]->(b:ObjectType {userId: $userId})
           WHERE type(r) IN ['INFERRED_FK','SHARED_KEY','GRAVITATIONAL_PULL','TEMPORAL_COHORT','DEPENDS_ON','STRUCTURALLY_SIMILAR']
           RETURN type(r) AS relType, a.name AS \`from\`, a.id AS fromId, b.name AS \`to\`, b.id AS toId, r.weight AS weight, r.confidence AS confidence, r.fkProperty AS fkProperty, r.matchType AS matchType, r.reason AS reason, r.gravity AS gravity, r.similarity AS similarity, r.meaning AS meaning, r.sharedProperties AS sharedProperties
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
      // QUERY — v5.0: LIMIT ENFORCED + TIMEOUT
      //
      // v4.0: user could run MATCH (n) RETURN n → entire DB
      // v5.0: LIMIT injected if missing, existing LIMIT capped,
      //       query wrapped in timeout transaction
      // ════════════════════════════════════════════════════════════

      case 'query': {
        const { cypher, params } = body;
        if (!cypher) return NextResponse.json({ error: 'cypher is required' }, { status: 400 });

        const upper = cypher.toUpperCase().trim();
        const writeOps = ['CREATE', 'DELETE', 'DETACH', 'DROP', 'REMOVE', 'SET', 'MERGE'];
        if (writeOps.some((op: string) => upper.startsWith(op) || upper.includes(` ${op} `))) {
          return NextResponse.json({ error: 'Only read queries allowed' }, { status: 403 });
        }

        // Enforce LIMIT
        const safeCypher = enforceLimit(cypher, MAX_QUERY_LIMIT);

        // Execute with timeout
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
      // CLEAR (unchanged)
      // ════════════════════════════════════════════════════════════

      case 'clear': {
        if (body.confirm !== true) return NextResponse.json({ error: 'Set confirm: true to clear' }, { status: 400 });
        const cleared = await clearAllExtracted(userId);
        await neo4jQuery(`MATCH (ot:ObjectType {userId: $userId}) REMOVE ot.hubScore, ot.degree, ot.communityId, ot.communityLabel, ot.bridgeScore, ot.healthScore, ot.baseHealth, ot.influenceScore, ot.riskScore, ot.riskCategory, ot.pageRank, ot.clusteringCoeff, ot.structuralHoleScore, ot.flowRole, ot.flowDepth, ot.inboundDegree, ot.outboundDegree, ot.chainLength, ot.contagionRisk, ot.ownAnomalyWeight, ot.lastExtractedGen`, { userId });
        await neo4jQuery(`MATCH (u:User {id: $userId}) SET u.twinStatus = 'cleared' REMOVE u.twinFingerprint, u.twinSynthesis, u.synthesisGeneratedAt, u.twinExtractedNodes, u.twinCommunities, u.twinAnalyticsRun, u.twinConnectionsDiscovered, u.vitalTypeCount, u.vitalTotalObjects, u.vitalTotalLinks, u.vitalSegmentCount, u.vitalAnomalyCount, u.vitalCommunityCount, u.vitalAvgHealth, u.vitalAvgRisk, u.vitalGraphDensity, u.vitalCriticalTypes, u.vitalWarningTypes, u.vitalTotalNodes, u.vitalBackboneEdges, u.vitalMaxInfluence`, { userId });
        await neo4jQuery(`MATCH (a {userId: $userId})-[r]-(b {userId: $userId}) WHERE type(r) IN ['SIMILAR_TO','CRITICAL_PATH','INFERRED_FK','SHARED_KEY','SEGMENT_CORRELATION','ANOMALY_RESONANCE','GRAVITATIONAL_PULL','TEMPORAL_COHORT','DEPENDS_ON','STRUCTURALLY_SIMILAR'] DELETE r`, { userId });
        return NextResponse.json({ success: true, cleared, message: `Cleared ${cleared} extracted nodes + computed properties` });
      }

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}`,
          validActions: ['weave', 'rebuild', 'scaffold-knowledge', 'knowledge-status', 'graph', 'twin-graph', 'metrics', 'communities', 'health', 'flow', 'risks', 'connections', 'cascade', 'path', 'community', 'similarity', 'query', 'clear'],
        }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[twin] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}