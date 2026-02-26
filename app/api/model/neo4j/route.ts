// app/api/model/neo4j/route.ts
//
// GET  /api/model/neo4j?userId=xxx                    → sync status + graph stats
// POST /api/model/neo4j { userId, action, ... }       → trigger sync, query graph, health
//
// Actions:
//   sync     — trigger full sync of all ready nets to Neo4j
//   status   — lightweight sync status from Neo4j
//   health   — Neo4j connection health check
//   graph    — return full graph (nodes + relationships) from Neo4j
//   query    — run a custom Cypher query (read-only)
//   purge    — delete all user data from Neo4j

import { NextRequest, NextResponse } from 'next/server';
import { neo4jQuery } from '@/lib/db/neo4j';
import { checkNeo4jHealth } from '@/lib/db/neo4j';
import { enqueueNeo4jSyncJob } from '@/lib/workers/neo4j-sync';

// ── GET: Graph stats for a user ──
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  try {
    // Node counts
    const nodeStats = await neo4jQuery(
      `MATCH (ot:ObjectType {userId: $userId})
       RETURN count(ot) AS objectTypeCount,
              sum(ot.totalObjects) AS totalObjects,
              sum(ot.totalLinks) AS totalLinks,
              avg(ot.dataQualityScore) AS avgDataQuality,
              collect({
                name: ot.name,
                generation: ot.generation,
                totalObjects: ot.totalObjects,
                graphPosition: ot.graphPosition,
                lastSyncAt: toString(ot.lastSyncAt)
              }) AS types`,
      { userId },
      'READ',
    );

    // Relationship counts
    const relStats = await neo4jQuery(
      `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
       RETURN count(r) AS relationshipCount,
              collect(DISTINCT r.linkType) AS linkTypes`,
      { userId },
      'READ',
    );

    const nodes = nodeStats[0] || {};
    const rels = relStats[0] || {};

    return NextResponse.json({
      exists: (nodes.objectTypeCount?.toNumber?.() ?? nodes.objectTypeCount ?? 0) > 0,
      stats: {
        objectTypeCount: nodes.objectTypeCount?.toNumber?.() ?? nodes.objectTypeCount ?? 0,
        totalObjects: nodes.totalObjects?.toNumber?.() ?? nodes.totalObjects ?? 0,
        totalLinks: nodes.totalLinks?.toNumber?.() ?? nodes.totalLinks ?? 0,
        avgDataQuality: nodes.avgDataQuality ?? null,
        relationshipCount: rels.relationshipCount?.toNumber?.() ?? rels.relationshipCount ?? 0,
        linkTypes: rels.linkTypes ?? [],
      },
      types: nodes.types ?? [],
    });
  } catch (err: any) {
    console.error('[neo4j] GET error:', err);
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

      // ── Trigger sync ──
      case 'sync': {
        const jobId = await enqueueNeo4jSyncJob({
          userId,
          triggerType: body.triggerType || 'manual',
          objectTypeId: body.objectTypeId,
        });
        return NextResponse.json({ success: true, jobId, message: 'Neo4j sync enqueued' });
      }

      // ── Lightweight status ──
      case 'status': {
        const result = await neo4jQuery(
          `MATCH (ot:ObjectType {userId: $userId})
           RETURN count(ot) AS nodeCount,
                  max(ot.generation) AS maxGeneration,
                  max(toString(ot.lastSyncAt)) AS lastSyncAt`,
          { userId },
          'READ',
        );
        const row = result[0] || {};
        return NextResponse.json({
          nodeCount: row.nodeCount?.toNumber?.() ?? row.nodeCount ?? 0,
          maxGeneration: row.maxGeneration?.toNumber?.() ?? row.maxGeneration ?? 0,
          lastSyncAt: row.lastSyncAt ?? null,
        });
      }

      // ── Health check ──
      case 'health': {
        const health = await checkNeo4jHealth();
        return NextResponse.json(health);
      }

      // ── Full graph (nodes + relationships) ──
      case 'graph': {
        const nodes = await neo4jQuery(
          `MATCH (ot:ObjectType {userId: $userId})
           RETURN ot {
             .id, .name, .pluralName, .description, .sourceService,
             .totalObjects, .totalLinks, .propertyCount,
             .graphPosition, .centralityScore, .workspaceRole,
             .dataQualityScore, .generation, .synthesis,
             lastSyncAt: toString(ot.lastSyncAt)
           } AS node`,
          { userId },
          'READ',
        );

        const edges = await neo4jQuery(
          `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
           RETURN a.id AS sourceId, b.id AS targetId,
                  r {
                    .linkType, .displayName, .cardinality,
                    .linkCount, .coveragePct, .avgLinksPerObject, .meaning
                  } AS relationship`,
          { userId },
          'READ',
        );

        return NextResponse.json({
          nodes: nodes.map(r => r.node),
          edges: edges.map(r => ({
            source: r.sourceId,
            target: r.targetId,
            ...r.relationship,
          })),
          nodeCount: nodes.length,
          edgeCount: edges.length,
        });
      }

      // ── Custom read-only Cypher query ──
      case 'query': {
        const { cypher, params } = body;
        if (!cypher) {
          return NextResponse.json({ error: 'cypher query is required' }, { status: 400 });
        }

        // Safety: only allow read operations
        const upperCypher = cypher.toUpperCase().trim();
        if (upperCypher.startsWith('CREATE') ||
            upperCypher.startsWith('DELETE') ||
            upperCypher.startsWith('DETACH') ||
            upperCypher.startsWith('DROP') ||
            upperCypher.startsWith('REMOVE') ||
            upperCypher.startsWith('SET') ||
            upperCypher.startsWith('MERGE')) {
          return NextResponse.json(
            { error: 'Only read queries (MATCH) are allowed via this endpoint' },
            { status: 403 },
          );
        }

        // Inject userId constraint for tenant isolation
        const safeParams = { ...params, userId };
        const result = await neo4jQuery(cypher, safeParams, 'READ');

        return NextResponse.json({
          records: result,
          count: result.length,
        });
      }

      // ── Purge all user data from Neo4j ──
      case 'purge': {
        const confirm = body.confirm === true;
        if (!confirm) {
          return NextResponse.json(
            { error: 'Set confirm: true to purge all Neo4j data for this user' },
            { status: 400 },
          );
        }

        const purgeResult = await neo4jQuery(
          `MATCH (n {userId: $userId})
           DETACH DELETE n
           RETURN count(n) AS deleted`,
          { userId },
          'WRITE',
        );

        const deleted = purgeResult[0]?.deleted?.toNumber?.() ?? purgeResult[0]?.deleted ?? 0;
        return NextResponse.json({
          success: true,
          deleted,
          message: `Purged ${deleted} nodes for user ${userId}`,
        });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid: sync, status, health, graph, query, purge` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[neo4j] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}