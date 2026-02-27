// app/api/model/twin/route.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin API v2.0 — Graph Engineering Interface
// ═══════════════════════════════════════════════════════════════════
//
// GET  /api/model/twin?userId=xxx             → Full twin overview
//
// POST /api/model/twin { userId, action }
//   weave        → Trigger full pipeline (extract → compute → analyze → synthesize)
//   rebuild      → Force clear + full rebuild
//   graph        → Full graph: backbone + extracted + computed props + all edges
//   metrics      → Computed metrics for all ObjectTypes
//   communities  → Community map with members and cohesion
//   health       → Health map: scores, anomalies, contagion risk
//   flow         → Data flow analysis: sources, transforms, sinks, depth
//   risks        → Risk analysis: scored types, anomalies, critical path
//   connections  → All inferred cross-type relationships (FKs, deps, gravity, cohorts)
//   cascade      → Cascade impact simulation (requires sourceTypeId)
//   path         → Shortest path between two types (requires fromId, toId)
//   community    → Detailed community report (requires communityId)
//   query        → Custom read-only Cypher
//   clear        → Clear extracted layer (requires confirm: true)
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { neo4jQuery } from '@/lib/db/neo4j';
import { enqueueDigitalTwinJob } from '@/lib/workers/digital-twin';
import { simulateCascadeImpact, findShortestPath, getCommunityReport } from '@/lib/neo4j/graph-analytics';
import { clearAllExtracted } from '@/lib/neo4j/graph-extraction';
import { discoverConnections } from '@/lib/neo4j/graph-connections';

// Force dynamic — twin data is live, never cache
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// ── GET: Full twin overview ──
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  try {
    // ── User vitals ──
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
      { userId },
      'READ',
    );

    const u = userResult[0] || {};

    // ── Type summary (lightweight) ──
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
      { userId },
      'READ',
    );

    // Live types override stale twinStatus
    const alive = u.status === 'alive' || types.length > 0;

    // ── Diagnostic: check for ObjectTypes with ANY userId ──
    const allTypes = await neo4jQuery<any>(
      `MATCH (ot:ObjectType)
       WHERE ot.userId IS NOT NULL
       RETURN ot.id AS id, ot.name AS name, ot.userId AS uid`,
      {},
      'READ',
    );
    console.log('[twin] GET diagnostic:', {
      requestedUserId: userId,
      matchedTypes: types.length,
      matchedNames: types.map((t: any) => t.name),
      allObjectTypes: allTypes.map((t: any) => ({
        id: t.id,
        name: t.name,
        userId: t.uid,
        matches: t.uid === userId,
      })),
    });

    // ── Build response with live-corrected vitals ──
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

      vitals: {
        typeCount: liveTypeCount, // LIVE — not cached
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
        id: t.id,
        name: t.name,
        objects: toNum(t.objects),
        hubScore: toNum(t.hubScore),
        healthScore: toNum(t.healthScore),
        riskCategory: t.riskCategory || 'healthy',
        community: toNum(t.community),
        flowRole: t.flowRole || 'isolated',
      })),
    });

    // Prevent any caching — twin data is live
    response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    response.headers.set('Pragma', 'no-cache');
    return response;
  } catch (err: any) {
    console.error('[twin] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ── POST: Actions ──
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, action } = body;

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    switch (action) {

      // ════════════════════════════════════════════════════════════
      // TRIGGERS
      // ════════════════════════════════════════════════════════════

      case 'weave': {
        const jobId = await enqueueDigitalTwinJob({
          userId,
          triggerType: 'manual',
        });
        return NextResponse.json({ success: true, jobId, message: 'Digital twin pipeline enqueued' });
      }

      case 'rebuild': {
        const jobId = await enqueueDigitalTwinJob({
          userId,
          triggerType: 'manual',
          forceRebuild: true,
        });
        return NextResponse.json({ success: true, jobId, message: 'Full rebuild enqueued (clear + extract + compute + analyze + synthesize)' });
      }

      // ════════════════════════════════════════════════════════════
      // FULL GRAPH
      // ════════════════════════════════════════════════════════════

      case 'graph': {
        // All nodes: ObjectType (backbone) + extracted layer
        const nodes = await neo4jQuery<any>(
          `MATCH (n {userId: $userId})
           WHERE n:ObjectType OR n:Segment OR n:Property OR n:LinkPattern
                 OR n:Anomaly OR n:CrossBridge OR n:DataSource
           RETURN
             labels(n) AS labels,
             CASE
               WHEN n:ObjectType THEN n {
                 .id, .name, .pluralName, .description, .sourceService,
                 .totalObjects, .totalLinks, .propertyCount,
                 .hubScore, .pageRank, .bridgeScore, .healthScore,
                 .riskScore, .riskCategory, .influenceScore,
                 .communityId, .communityLabel, .clusteringCoeff,
                 .structuralHoleScore, .flowRole, .flowDepth,
                 .chainLength, .contagionRisk, .degree,
                 .generation, nodeType: 'ObjectType'
               }
               WHEN n:Segment THEN n {
                 .parentTypeId, .parentTypeName, .name, .slug,
                 .estimatedCount, .percentage, .description,
                 nodeType: 'Segment'
               }
               WHEN n:Property THEN n {
                 .parentTypeId, .parentTypeName, .name, .dataType,
                 .role, .uniqueness, .completeness,
                 nodeType: 'Property'
               }
               WHEN n:LinkPattern THEN n {
                 .sourceTypeId, .sourceTypeName, .targetTypeId, .targetTypeName,
                 .linkName, .cardinality, .linkCount, .coverage, .meaning, .weight,
                 nodeType: 'LinkPattern'
               }
               WHEN n:Anomaly THEN n {
                 .parentTypeId, .parentTypeName, .anomalyType, .field,
                 .count, .severity, .description, .weight,
                 nodeType: 'Anomaly'
               }
               WHEN n:CrossBridge THEN n {
                 .sourceTypeId, .sourceTypeName, .targetTypeId, .targetTypeName,
                 .relationship, .strength, .weight,
                 nodeType: 'CrossBridge'
               }
               WHEN n:DataSource THEN n {
                 .parentTypeId, .parentTypeName, .sourceName, .sourceService,
                 .ingestionPath, .freshness,
                 nodeType: 'DataSource'
               }
             END AS node`,
          { userId },
          'READ',
        );

        // All edges
        const edges = await neo4jQuery<any>(
          `MATCH (a {userId: $userId})-[r]->(b {userId: $userId})
           WHERE type(r) IN [
             'OWNS', 'RELATES_TO', 'SEGMENT_OF', 'PROPERTY_OF',
             'LINKS', 'ANOMALY_IN', 'BRIDGES', 'FEEDS',
             'SIMILAR_TO', 'CRITICAL_PATH',
             'INFERRED_FK', 'SHARED_KEY', 'SEGMENT_CORRELATION',
             'ANOMALY_RESONANCE', 'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT',
             'DEPENDS_ON', 'STRUCTURALLY_SIMILAR'
           ]
           RETURN type(r) AS relType,
                  r.weight AS weight,
                  r.linkType AS linkType,
                  r.label AS label,
                  r.similarity AS similarity,
                  // Source ID
                  CASE
                    WHEN a:ObjectType THEN a.id
                    WHEN a:Segment THEN 'seg:' + a.slug + ':' + a.parentTypeId
                    WHEN a:LinkPattern THEN 'lp:' + a.linkName + ':' + a.sourceTypeId
                    WHEN a:Anomaly THEN 'anom:' + a.anomalyType + ':' + a.parentTypeId
                    WHEN a:CrossBridge THEN 'cb:' + a.sourceTypeId + ':' + a.targetTypeId
                    WHEN a:DataSource THEN 'ds:' + a.sourceName + ':' + a.parentTypeId
                    WHEN a:Property THEN 'prop:' + a.name + ':' + a.parentTypeId
                    ELSE toString(id(a))
                  END AS sourceId,
                  // Target ID
                  CASE
                    WHEN b:ObjectType THEN b.id
                    WHEN b:Segment THEN 'seg:' + b.slug + ':' + b.parentTypeId
                    WHEN b:LinkPattern THEN 'lp:' + b.linkName + ':' + b.sourceTypeId
                    WHEN b:Anomaly THEN 'anom:' + b.anomalyType + ':' + b.parentTypeId
                    WHEN b:CrossBridge THEN 'cb:' + b.sourceTypeId + ':' + b.targetTypeId
                    WHEN b:DataSource THEN 'ds:' + b.sourceName + ':' + b.parentTypeId
                    WHEN b:Property THEN 'prop:' + b.name + ':' + b.parentTypeId
                    ELSE toString(id(b))
                  END AS targetId`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          nodes: nodes.map((r: any) => ({ ...r.node, labels: r.labels })),
          edges: edges.map((r: any) => ({
            source: r.sourceId,
            target: r.targetId,
            relType: r.relType,
            weight: r.weight ?? null,
            linkType: r.linkType || null,
            label: r.label || r.relType,
            similarity: r.similarity ?? null,
          })),
          nodeCount: nodes.length,
          edgeCount: edges.length,
        });
      }

      // ════════════════════════════════════════════════════════════
      // METRICS
      // ════════════════════════════════════════════════════════════

      case 'metrics': {
        const types = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           RETURN ot.name AS name, ot.id AS id,
                  ot.totalObjects AS objectCount,
                  ot.degree AS degree,
                  ot.hubScore AS hubScore,
                  ot.pageRank AS pageRank,
                  ot.bridgeScore AS bridgeScore,
                  ot.clusteringCoeff AS clusteringCoeff,
                  ot.structuralHoleScore AS structuralHoleScore,
                  ot.healthScore AS healthScore,
                  ot.riskScore AS riskScore,
                  ot.riskCategory AS riskCategory,
                  ot.influenceScore AS influenceScore,
                  ot.communityLabel AS communityLabel,
                  ot.flowRole AS flowRole,
                  ot.flowDepth AS flowDepth,
                  ot.chainLength AS chainLength,
                  ot.contagionRisk AS contagionRisk
           ORDER BY ot.influenceScore DESC`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          types: types.map((t: any) => ({
            ...t,
            objectCount: toNum(t.objectCount),
            degree: toNum(t.degree),
            hubScore: toNum(t.hubScore),
            pageRank: toNum(t.pageRank),
            bridgeScore: toNum(t.bridgeScore),
            clusteringCoeff: toNum(t.clusteringCoeff),
            structuralHoleScore: toNum(t.structuralHoleScore),
            healthScore: toNum(t.healthScore),
            riskScore: toNum(t.riskScore),
            influenceScore: toNum(t.influenceScore),
            communityLabel: toNum(t.communityLabel),
            flowDepth: toNum(t.flowDepth),
            chainLength: toNum(t.chainLength),
            contagionRisk: toNum(t.contagionRisk),
          })),
        });
      }

      // ════════════════════════════════════════════════════════════
      // COMMUNITIES
      // ════════════════════════════════════════════════════════════

      case 'communities': {
        const communities = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           WITH ot.communityLabel AS label,
                collect({
                  id: ot.id, name: ot.name,
                  hubScore: ot.hubScore,
                  influenceScore: ot.influenceScore,
                  healthScore: ot.healthScore,
                  objects: ot.totalObjects
                }) AS members,
                count(ot) AS size,
                avg(ot.healthScore) AS avgHealth,
                sum(ot.totalObjects) AS totalObjects
           WHERE label IS NOT NULL
           RETURN label, size, avgHealth, totalObjects, members
           ORDER BY size DESC`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          communities: communities.map((c: any) => ({
            label: toNum(c.label),
            size: toNum(c.size),
            avgHealth: toNum(c.avgHealth),
            totalObjects: toNum(c.totalObjects),
            members: c.members,
          })),
        });
      }

      // ════════════════════════════════════════════════════════════
      // HEALTH MAP
      // ════════════════════════════════════════════════════════════

      case 'health': {
        const types = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
           WITH ot,
                collect({type: a.anomalyType, severity: a.severity, count: a.count, field: a.field}) AS anomalies,
                count(a) AS anomalyCount
           RETURN ot.name AS name, ot.id AS id,
                  ot.baseHealth AS baseHealth,
                  ot.healthScore AS healthScore,
                  ot.contagionRisk AS contagionRisk,
                  ot.riskScore AS riskScore,
                  ot.riskCategory AS riskCategory,
                  anomalyCount,
                  anomalies
           ORDER BY ot.healthScore ASC`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          types: types.map((t: any) => ({
            ...t,
            baseHealth: toNum(t.baseHealth),
            healthScore: toNum(t.healthScore),
            contagionRisk: toNum(t.contagionRisk),
            riskScore: toNum(t.riskScore),
            anomalyCount: toNum(t.anomalyCount),
            anomalies: (t.anomalies || []).filter((a: any) => a.type),
          })),
        });
      }

      // ════════════════════════════════════════════════════════════
      // DATA FLOW
      // ════════════════════════════════════════════════════════════

      case 'flow': {
        const flow = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           OPTIONAL MATCH (ds:DataSource {userId: $userId, parentTypeId: ot.id})
           RETURN ot.name AS name, ot.id AS id,
                  ot.flowRole AS role,
                  ot.flowDepth AS depth,
                  ot.inboundDegree AS inbound,
                  ot.outboundDegree AS outbound,
                  ot.chainLength AS chainLength,
                  ds.sourceName AS dataSource,
                  ds.freshness AS freshness
           ORDER BY ot.flowDepth ASC`,
          { userId },
          'READ',
        );

        // Critical path
        const critPath = await neo4jQuery<any>(
          `MATCH (a:ObjectType {userId: $userId})-[:CRITICAL_PATH]->(b:ObjectType {userId: $userId})
           RETURN a.name AS from, b.name AS to
           ORDER BY a.flowDepth ASC`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          flow: flow.map((f: any) => ({
            ...f,
            depth: toNum(f.depth),
            inbound: toNum(f.inbound),
            outbound: toNum(f.outbound),
            chainLength: toNum(f.chainLength),
          })),
          criticalPath: critPath,
          sources: flow.filter((f: any) => f.role === 'source').map((f: any) => f.name),
          sinks: flow.filter((f: any) => f.role === 'sink').map((f: any) => f.name),
          transforms: flow.filter((f: any) => f.role === 'transform').map((f: any) => f.name),
        });
      }

      // ════════════════════════════════════════════════════════════
      // RISK ANALYSIS
      // ════════════════════════════════════════════════════════════

      case 'risks': {
        const risks = await neo4jQuery<any>(
          `MATCH (ot:ObjectType {userId: $userId})
           WHERE ot.riskCategory IN ['critical', 'warning']
           OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
           WITH ot, collect({type: a.anomalyType, severity: a.severity, count: a.count}) AS anomalies
           RETURN ot.name AS name, ot.id AS id,
                  ot.riskScore AS riskScore,
                  ot.riskCategory AS category,
                  ot.healthScore AS healthScore,
                  ot.contagionRisk AS contagionRisk,
                  ot.degree AS degree,
                  ot.totalObjects AS objects,
                  anomalies
           ORDER BY ot.riskScore DESC`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          risks: risks.map((r: any) => ({
            ...r,
            riskScore: toNum(r.riskScore),
            healthScore: toNum(r.healthScore),
            contagionRisk: toNum(r.contagionRisk),
            degree: toNum(r.degree),
            objects: toNum(r.objects),
            anomalies: (r.anomalies || []).filter((a: any) => a.type),
          })),
          summary: {
            criticalCount: risks.filter((r: any) => r.category === 'critical').length,
            warningCount: risks.filter((r: any) => r.category === 'warning').length,
          },
        });
      }

      // ════════════════════════════════════════════════════════════
      // ON-DEMAND: CASCADE SIMULATION
      // ════════════════════════════════════════════════════════════

      case 'cascade': {
        const { sourceTypeId, maxHops } = body;
        if (!sourceTypeId) {
          return NextResponse.json({ error: 'sourceTypeId is required' }, { status: 400 });
        }
        const impact = await simulateCascadeImpact(userId, sourceTypeId, maxHops || 5);
        return NextResponse.json({
          sourceTypeId,
          affectedTypes: impact.length,
          cascade: impact,
        });
      }

      // ════════════════════════════════════════════════════════════
      // ON-DEMAND: SHORTEST PATH
      // ════════════════════════════════════════════════════════════

      case 'path': {
        const { fromId, toId } = body;
        if (!fromId || !toId) {
          return NextResponse.json({ error: 'fromId and toId are required' }, { status: 400 });
        }
        const path = await findShortestPath(userId, fromId, toId);
        return NextResponse.json({ path, hops: path.length - 1 });
      }

      // ════════════════════════════════════════════════════════════
      // ON-DEMAND: COMMUNITY DETAIL
      // ════════════════════════════════════════════════════════════

      case 'community': {
        const { communityId } = body;
        if (communityId === undefined || communityId === null) {
          return NextResponse.json({ error: 'communityId is required' }, { status: 400 });
        }
        // communityId stored as the original ObjectType ID string
        // communityLabel is the numeric label. User may pass either.
        // If numeric, resolve to the actual communityId
        let resolvedCommunityId = communityId;
        if (typeof communityId === 'number' || /^\d+$/.test(communityId)) {
          const resolved = await neo4jQuery<any>(
            `MATCH (ot:ObjectType {userId: $userId, communityLabel: $label})
             RETURN ot.communityId AS cid LIMIT 1`,
            { userId, label: Number(communityId) },
            'READ',
          );
          resolvedCommunityId = resolved[0]?.cid || communityId;
        }
        const report = await getCommunityReport(userId, String(resolvedCommunityId));
        return NextResponse.json(report);
      }

      // ════════════════════════════════════════════════════════════
      // CONNECTIONS (inferred cross-type relationships)
      // ════════════════════════════════════════════════════════════

      case 'connections': {
        const inferred = await neo4jQuery<any>(
          `MATCH (a:ObjectType {userId: $userId})-[r]->(b:ObjectType {userId: $userId})
           WHERE type(r) IN [
             'INFERRED_FK', 'SHARED_KEY', 'GRAVITATIONAL_PULL',
             'TEMPORAL_COHORT', 'DEPENDS_ON', 'STRUCTURALLY_SIMILAR'
           ]
           RETURN type(r) AS relType,
                  a.name AS from, a.id AS fromId,
                  b.name AS to, b.id AS toId,
                  r.weight AS weight,
                  r.confidence AS confidence,
                  r.fkProperty AS fkProperty,
                  r.matchType AS matchType,
                  r.reason AS reason,
                  r.gravity AS gravity,
                  r.similarity AS similarity,
                  r.meaning AS meaning,
                  r.sharedProperties AS sharedProperties
           ORDER BY r.weight DESC`,
          { userId },
          'READ',
        );

        // Anomaly resonances (cross different node types)
        const resonances = await neo4jQuery<any>(
          `MATCH (a:Anomaly {userId: $userId})-[r:ANOMALY_RESONANCE]->(target {userId: $userId})
           RETURN a.parentTypeName AS sourceType,
                  a.anomalyType AS anomalyType,
                  a.severity AS severity,
                  r.resonanceType AS resonanceType,
                  r.meaning AS meaning,
                  r.impact AS impact,
                  CASE WHEN target:ObjectType THEN target.name
                       WHEN target:Anomaly THEN target.parentTypeName + ':' + target.anomalyType
                       ELSE 'unknown' END AS target`,
          { userId },
          'READ',
        );

        // Segment correlations
        const segCorrelations = await neo4jQuery<any>(
          `MATCH (s1:Segment {userId: $userId})-[r:SEGMENT_CORRELATION]->(s2:Segment {userId: $userId})
           RETURN s1.parentTypeName + ':' + s1.name AS from,
                  s2.parentTypeName + ':' + s2.name AS to,
                  r.correlationType AS correlationType,
                  r.correlation AS correlation,
                  r.weight AS weight`,
          { userId },
          'READ',
        );

        // Summary by type
        const summary: Record<string, number> = {};
        for (const r of inferred) {
          summary[r.relType] = (summary[r.relType] || 0) + 1;
        }
        summary['ANOMALY_RESONANCE'] = resonances.length;
        summary['SEGMENT_CORRELATION'] = segCorrelations.length;

        return NextResponse.json({
          connections: inferred,
          anomalyResonances: resonances,
          segmentCorrelations: segCorrelations,
          summary,
          totalConnections: inferred.length + resonances.length + segCorrelations.length,
        });
      }

      // ════════════════════════════════════════════════════════════
      // SIMILARITY
      // ════════════════════════════════════════════════════════════

      case 'similarity': {
        const similar = await neo4jQuery<any>(
          `MATCH (a:ObjectType {userId: $userId})-[r:SIMILAR_TO]->(b:ObjectType {userId: $userId})
           RETURN a.name AS from, a.id AS fromId,
                  b.name AS to, b.id AS toId,
                  r.similarity AS similarity
           ORDER BY r.similarity DESC`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          pairs: similar.map((s: any) => ({
            ...s,
            similarity: toNum(s.similarity),
          })),
        });
      }

      // ════════════════════════════════════════════════════════════
      // CUSTOM CYPHER (read-only)
      // ════════════════════════════════════════════════════════════

      case 'query': {
        const { cypher, params } = body;
        if (!cypher) {
          return NextResponse.json({ error: 'cypher is required' }, { status: 400 });
        }
        const upper = cypher.toUpperCase().trim();
        const writeOps = ['CREATE', 'DELETE', 'DETACH', 'DROP', 'REMOVE', 'SET', 'MERGE'];
        if (writeOps.some((op: string) => upper.startsWith(op))) {
          return NextResponse.json({ error: 'Only read queries allowed' }, { status: 403 });
        }
        const result = await neo4jQuery(cypher, { ...params, userId }, 'READ');
        return NextResponse.json({ records: result, count: result.length });
      }

      // ════════════════════════════════════════════════════════════
      // CLEAR EXTRACTED LAYER
      // ════════════════════════════════════════════════════════════

      case 'clear': {
        if (body.confirm !== true) {
          return NextResponse.json({ error: 'Set confirm: true to clear' }, { status: 400 });
        }
        const cleared = await clearAllExtracted(userId);

        // Also clear computed props from ObjectTypes
        await neo4jQuery(
          `MATCH (ot:ObjectType {userId: $userId})
           REMOVE ot.hubScore, ot.degree, ot.communityId, ot.communityLabel,
                  ot.bridgeScore, ot.healthScore, ot.baseHealth,
                  ot.influenceScore, ot.riskScore, ot.riskCategory,
                  ot.pageRank, ot.clusteringCoeff, ot.structuralHoleScore,
                  ot.flowRole, ot.flowDepth, ot.inboundDegree, ot.outboundDegree,
                  ot.chainLength, ot.contagionRisk, ot.ownAnomalyWeight,
                  ot.lastExtractedGen`,
          { userId },
        );

        // Clear twin state on User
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
                  u.vitalBackboneEdges, u.vitalMaxInfluence`,
          { userId },
        );

        // Clear SIMILAR_TO, CRITICAL_PATH, and all INFERRED edges
        await neo4jQuery(
          `MATCH (a {userId: $userId})-[r]-(b {userId: $userId})
           WHERE type(r) IN [
             'SIMILAR_TO', 'CRITICAL_PATH',
             'INFERRED_FK', 'SHARED_KEY', 'SEGMENT_CORRELATION',
             'ANOMALY_RESONANCE', 'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT',
             'DEPENDS_ON', 'STRUCTURALLY_SIMILAR'
           ]
           DELETE r`,
          { userId },
        );

        return NextResponse.json({
          success: true,
          cleared,
          message: `Cleared ${cleared} extracted nodes + all computed properties (backbone preserved)`,
        });
      }

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}`,
          validActions: [
            'weave', 'rebuild', 'graph', 'metrics', 'communities',
            'health', 'flow', 'risks', 'connections', 'cascade',
            'path', 'community', 'similarity', 'query', 'clear',
          ],
        }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[twin] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ── Helper ──
function toNum(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toNumber === 'function') return val.toNumber();
  return Number(val) || 0;
}