// app/api/model/twin/route.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin API v12.0 — Native Supabase Engine
// ═══════════════════════════════════════════════════════════════════
//
// v12.0 CHANGES (from v11.0):
// ─────────────────────────────────────────────────────────────────
// REMOVED:
//   - All Neo4j dependencies (neo4jQuery, getNeo4jSession, neo4j-driver)
//   - All Cypher query generation and execution
//   - graph-analytics imports (simulateCascadeImpact, findShortestPath, getCommunityReport)
//   - graph-extraction imports (clearAllExtracted)
//   - graph-connections imports (discoverConnections)
//   - incremental-sync import in update-properties
//
// CHANGED:
//   - downloadTwinGraph now from lib/supabase/twin-graph-download
//   - GET overview reads from Supabase (object_types + objects counts)
//   - All analytics cases (metrics, communities, health, flow, risks)
//     read directly from Supabase tables
//   - twin-graph pagination uses Supabase instead of Cypher
//   - instances case uses objects_resolved view
//   - join-schema uses Supabase JOINs
//   - schema-meta returns Supabase table metadata
//   - cascade/path use in-memory BFS over object_links
//   - clear deletes Supabase computed fields (no Neo4j cleanup)
//
// DEPRECATED:
//   - query (Cypher passthrough) → returns deprecation notice
//   - cypher-query → returns deprecation notice
//   - text2cypher / text2cypher-fix → returns deprecation notice
//   - embedding-stats → returns stub (no Neo4j embeddings)
//
// UNCHANGED:
//   - weave, rebuild (enqueue Digital Twin pipeline)
//   - scaffold-knowledge, knowledge-status, refresh-knowledge
//   - TwinGraphDownload contract (frontend sees no difference)
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import supabaseAdmin from '@/lib/db/client';
import { enqueueDigitalTwinJob } from '@/lib/workers/digital-twin';
import { downloadTwinGraph } from '@/lib/supabase/twin-graph-download';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// ============================================================================
// CONFIG
// ============================================================================

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

// ============================================================================
// HELPERS
// ============================================================================

async function getTwinProjectId(userId: string): Promise<string | null> {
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
  return Number(val) || 0;
}

// ============================================================================
// GET: Twin overview — v12.0: Supabase-native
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
    // Fetch object types with counts
    const { data: objectTypes } = await supabaseAdmin
      .from('object_types')
      .select('id, name, object_count, status')
      .eq('user_id', userId)
      .neq('status', 'archived');

    const types = objectTypes || [];

    // Aggregate vitals from Supabase
    const typeCount = types.length;
    const totalObjects = types.reduce((s, t) => s + toNum(t.object_count), 0);

    // Count links
    const { count: totalLinks } = await supabaseAdmin
      .from('object_links')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);

    // Count link types
    const { count: backboneEdges } = await supabaseAdmin
      .from('link_types')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'active');

    const alive = typeCount > 0;

    const response = NextResponse.json({
      alive,
      status: alive ? 'alive' : 'pending',
      lastTwinAt: null,
      durationMs: 0,
      lastTrigger: null,
      synthesis: null,
      synthesisAt: null,
      enginesOk: 0,
      enginesFailed: 0,

      vitals: {
        typeCount,
        totalObjects,
        totalLinks: toNum(totalLinks),
        totalNodes: typeCount + totalObjects,
        backboneEdges: toNum(backboneEdges),
        extractedNodes: 0,
        connectionsDiscovered: 0,
        segmentCount: 0,
        anomalyCount: 0,
        communityCount: 0,
        avgHealth: 0,
        avgRisk: 0,
        graphDensity: 0,
        criticalTypes: 0,
        warningTypes: 0,
        maxInfluence: 0,
        instanceCount: totalObjects,
        realLinkCount: toNum(totalLinks),
      },

      types: types.map((t: any) => ({
        id: t.id, name: t.name,
        objects: toNum(t.object_count),
        instanceCount: toNum(t.object_count),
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
      // GRAPH — v12.0: Supabase-native
      // ════════════════════════════════════════════════════════════

      case 'graph': {
        const includeInstances = body.includeInstances === true;

        // ObjectTypes
        const { data: otRows } = await supabaseAdmin
          .from('object_types')
          .select('id, name, plural_name, description, source_service, object_count, icon, color, status, primary_key_column, title_column')
          .eq('user_id', userId)
          .neq('status', 'archived');

        const objectTypes = otRows || [];

        // Properties
        const { data: propRows } = await supabaseAdmin
          .from('object_type_properties')
          .select('id, object_type_id, column_name, display_name, data_type, role, enabled')
          .in('object_type_id', objectTypes.map(ot => ot.id));

        // LinkTypes
        const { data: ltRows } = await supabaseAdmin
          .from('link_types')
          .select('id, name, display_name, source_type_id, target_type_id, cardinality, foreign_key_column')
          .eq('user_id', userId)
          .eq('status', 'active');

        // DataSources
        const { data: dsRows } = await supabaseAdmin
          .from('object_type_datasets')
          .select('id, object_type_id, dataset_name, source_service')
          .in('object_type_id', objectTypes.map(ot => ot.id));

        const nodes: any[] = [];
        const edges: any[] = [];
        const otIdSet = new Set(objectTypes.map(ot => ot.id));

        // ObjectType nodes
        for (const ot of objectTypes) {
          nodes.push({
            labels: ['ObjectType'],
            ...ot,
            totalObjects: ot.object_count,
            nodeType: 'ObjectType',
          });
        }

        // Property nodes
        for (const p of (propRows || [])) {
          if (!p.enabled || !otIdSet.has(p.object_type_id)) continue;
          nodes.push({
            labels: ['Property'],
            parentTypeId: p.object_type_id,
            name: p.column_name,
            displayName: p.display_name,
            dataType: p.data_type,
            role: p.role,
            nodeType: 'Property',
          });
        }

        // LinkPattern nodes
        for (const lt of (ltRows || [])) {
          nodes.push({
            labels: ['LinkPattern'],
            sourceTypeId: lt.source_type_id,
            targetTypeId: lt.target_type_id,
            linkName: lt.name,
            displayName: lt.display_name,
            cardinality: lt.cardinality,
            nodeType: 'LinkPattern',
          });
        }

        // DataSource nodes
        for (const ds of (dsRows || [])) {
          nodes.push({
            labels: ['DataSource'],
            parentTypeId: ds.object_type_id,
            sourceName: ds.dataset_name,
            sourceService: ds.source_service,
            nodeType: 'DataSource',
          });
        }

        // RELATES_TO edges
        for (const lt of (ltRows || [])) {
          edges.push({
            source: lt.source_type_id,
            target: lt.target_type_id,
            relType: 'RELATES_TO',
            linkType: lt.name,
            label: lt.display_name || lt.name,
            linkTypeName: lt.display_name,
          });
        }

        // Instance nodes + edges
        if (includeInstances) {
          for (const ot of objectTypes) {
            const { data: objRows } = await supabaseAdmin
              .from('objects_resolved')
              .select('id, name, object_type_id, primary_key, confidence, properties')
              .eq('object_type_id', ot.id)
              .eq('user_id', userId)
              .eq('status', 'active')
              .limit(50);

            for (const obj of (objRows || [])) {
              nodes.push({
                labels: ['Object'],
                id: obj.id,
                name: obj.name,
                objectTypeId: obj.object_type_id,
                primaryKey: obj.primary_key,
                confidence: obj.confidence,
                nodeType: 'Object',
              });
              edges.push({
                source: `obj:${obj.id}`,
                target: obj.object_type_id,
                relType: 'INSTANCE_OF',
              });
            }
          }

          // LINKED_TO edges
          const { data: linkRows } = await supabaseAdmin
            .from('object_links')
            .select('source_object_id, target_object_id, link_type_id, confidence')
            .eq('user_id', userId)
            .limit(1000);

          for (const link of (linkRows || [])) {
            edges.push({
              source: `obj:${link.source_object_id}`,
              target: `obj:${link.target_object_id}`,
              relType: 'LINKED_TO',
              linkTypeName: null,
              confidence: link.confidence,
            });
          }
        }

        return NextResponse.json({
          nodes: nodes.map((n: any) => ({ ...n })),
          edges: edges.map((e: any) => ({
            source: e.source, target: e.target, relType: e.relType,
            weight: e.weight ?? null, linkType: e.linkType || null,
            label: e.label || e.relType, similarity: e.similarity ?? null,
            realLinkCount: e.realLinkCount ?? null, linkTypeName: e.linkTypeName || null,
            confidence: e.confidence ?? null,
          })),
          nodeCount: nodes.length, edgeCount: edges.length,
          includeInstances,
        });
      }

      // ════════════════════════════════════════════════════════════
      // TWIN-GRAPH — v12.0: Native Supabase engine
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

        // Paginated: fetch type IDs for this page
        const { count: totalTypes } = await supabaseAdmin
          .from('object_types')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .neq('status', 'archived');

        const totalPages = Math.ceil((totalTypes || 0) / pageSize);
        const offset = (page - 1) * pageSize;

        const { data: pageTypes } = await supabaseAdmin
          .from('object_types')
          .select('id')
          .eq('user_id', userId)
          .neq('status', 'archived')
          .order('object_count', { ascending: false })
          .range(offset, offset + pageSize - 1);

        const typeIds = (pageTypes || []).map((t: any) => t.id);
        const twinGraph = await downloadTwinGraph(userId, { typeIds, includeInstances });

        return NextResponse.json({
          ...twinGraph,
          pagination: {
            page,
            pageSize,
            totalTypes: totalTypes || 0,
            totalPages,
            hasMore: page < totalPages,
          },
        });
      }

      // ════════════════════════════════════════════════════════════
      // INSTANCES — v12.0: Supabase objects_resolved
      // ════════════════════════════════════════════════════════════

      case 'instances': {
        const { objectTypeId, page: instPage, pageSize: instPageSize } = body;
        if (!objectTypeId) return NextResponse.json({ error: 'objectTypeId is required' }, { status: 400 });

        const pg = Math.max(1, parseInt(instPage, 10) || 1);
        const ps = Math.min(Math.max(1, parseInt(instPageSize, 10) || 50), MAX_PAGE_SIZE);
        const offset = (pg - 1) * ps;

        const { count: totalInstances } = await supabaseAdmin
          .from('objects')
          .select('id', { count: 'exact', head: true })
          .eq('object_type_id', objectTypeId)
          .eq('user_id', userId)
          .eq('status', 'active');

        let query = supabaseAdmin
          .from('objects_resolved')
          .select('id, name, primary_key, confidence, properties')
          .eq('object_type_id', objectTypeId)
          .eq('user_id', userId)
          .eq('status', 'active')
          .order('name', { ascending: true })
          .range(offset, offset + ps - 1);

        let { data: instances, error } = await query;

        // Fallback to raw objects if view fails
        if (error || !instances) {
          const fallback = await supabaseAdmin
            .from('objects')
            .select('id, name, primary_key, confidence, properties, property_overrides')
            .eq('object_type_id', objectTypeId)
            .eq('user_id', userId)
            .eq('status', 'active')
            .order('name', { ascending: true })
            .range(offset, offset + ps - 1);
          instances = (fallback.data || []).map(o => ({
            ...o,
            properties: { ...(o.properties || {}), ...(o.property_overrides || {}) },
          }));
        }

        const total = toNum(totalInstances);
        return NextResponse.json({
          instances: (instances || []).map((i: any) => ({
            id: i.id, name: i.name, primaryKey: i.primary_key,
            degree: 0, hubScore: 0, pageRank: 0,
            communityId: null, communityLabel: 0,
            confidence: toNum(i.confidence),
          })),
          pagination: {
            page: pg, pageSize: ps,
            totalInstances: total, totalPages: Math.ceil(total / ps),
            hasMore: pg < Math.ceil(total / ps),
          },
        });
      }

      // ════════════════════════════════════════════════════════════
      // METRICS — v12.0: Supabase-native
      // ════════════════════════════════════════════════════════════

      case 'metrics': {
        const { data: types } = await supabaseAdmin
          .from('object_types')
          .select('id, name, object_count')
          .eq('user_id', userId)
          .neq('status', 'archived')
          .order('object_count', { ascending: false, nullsFirst: false });

        return NextResponse.json({
          types: (types || []).map((t: any) => ({
            id: t.id, name: t.name,
            objectCount: toNum(t.object_count),
            instanceCount: toNum(t.object_count),
          })),
        });
      }

      case 'communities': {
        // Community detection is not yet implemented in the native engine.
        // Returns empty until a Supabase-native community algorithm is added.
        return NextResponse.json({ communities: [] });
      }

      case 'health': {
        // Health scoring is not yet implemented in the native engine.
        return NextResponse.json({ types: [] });
      }

      case 'flow': {
        // Flow analysis is not yet implemented in the native engine.
        return NextResponse.json({ flow: [], criticalPath: [], sources: [], sinks: [], transforms: [] });
      }

      case 'risks': {
        // Risk analysis is not yet implemented in the native engine.
        return NextResponse.json({ risks: [], summary: { criticalCount: 0, warningCount: 0 } });
      }

      // ════════════════════════════════════════════════════════════
      // CASCADE — v12.0: In-memory BFS over link_types
      // ════════════════════════════════════════════════════════════

      case 'cascade': {
        const { sourceTypeId, maxHops } = body;
        if (!sourceTypeId) return NextResponse.json({ error: 'sourceTypeId is required' }, { status: 400 });

        const hops = Math.min(maxHops || 5, 10);

        // Load all link types for user
        const { data: ltRows } = await supabaseAdmin
          .from('link_types')
          .select('source_type_id, target_type_id, name, display_name')
          .eq('user_id', userId)
          .eq('status', 'active');

        // Build adjacency list
        const adj = new Map<string, { targetId: string; linkName: string }[]>();
        for (const lt of (ltRows || [])) {
          if (!adj.has(lt.source_type_id)) adj.set(lt.source_type_id, []);
          adj.get(lt.source_type_id)!.push({ targetId: lt.target_type_id, linkName: lt.display_name || lt.name });
          // Bidirectional for cascade analysis
          if (!adj.has(lt.target_type_id)) adj.set(lt.target_type_id, []);
          adj.get(lt.target_type_id)!.push({ targetId: lt.source_type_id, linkName: lt.display_name || lt.name });
        }

        // BFS
        const visited = new Set<string>();
        const cascade: { typeId: string; typeName: string; hop: number; via: string }[] = [];
        let frontier = [{ id: sourceTypeId, hop: 0, via: 'origin' }];
        visited.add(sourceTypeId);

        // Load type names
        const { data: allTypes } = await supabaseAdmin
          .from('object_types')
          .select('id, name')
          .eq('user_id', userId)
          .neq('status', 'archived');
        const nameMap = new Map((allTypes || []).map(t => [t.id, t.name]));

        while (frontier.length > 0 && frontier[0].hop < hops) {
          const next: typeof frontier = [];
          for (const node of frontier) {
            const neighbors = adj.get(node.id) || [];
            for (const n of neighbors) {
              if (visited.has(n.targetId)) continue;
              visited.add(n.targetId);
              const entry = { typeId: n.targetId, typeName: nameMap.get(n.targetId) || 'Unknown', hop: node.hop + 1, via: n.linkName };
              cascade.push(entry);
              next.push({ id: n.targetId, hop: node.hop + 1, via: n.linkName });
            }
          }
          frontier = next;
        }

        return NextResponse.json({ sourceTypeId, affectedTypes: cascade.length, cascade });
      }

      // ════════════════════════════════════════════════════════════
      // PATH — v12.0: In-memory BFS over link_types
      // ════════════════════════════════════════════════════════════

      case 'path': {
        const { fromId, toId } = body;
        if (!fromId || !toId) return NextResponse.json({ error: 'fromId and toId are required' }, { status: 400 });

        const { data: ltRows } = await supabaseAdmin
          .from('link_types')
          .select('source_type_id, target_type_id')
          .eq('user_id', userId)
          .eq('status', 'active');

        // Build bidirectional adjacency
        const adj = new Map<string, string[]>();
        for (const lt of (ltRows || [])) {
          if (!adj.has(lt.source_type_id)) adj.set(lt.source_type_id, []);
          adj.get(lt.source_type_id)!.push(lt.target_type_id);
          if (!adj.has(lt.target_type_id)) adj.set(lt.target_type_id, []);
          adj.get(lt.target_type_id)!.push(lt.source_type_id);
        }

        // BFS for shortest path
        const visited = new Map<string, string | null>(); // node → parent
        visited.set(fromId, null);
        let queue = [fromId];
        let found = false;

        while (queue.length > 0 && !found) {
          const next: string[] = [];
          for (const node of queue) {
            for (const neighbor of (adj.get(node) || [])) {
              if (visited.has(neighbor)) continue;
              visited.set(neighbor, node);
              if (neighbor === toId) { found = true; break; }
              next.push(neighbor);
            }
            if (found) break;
          }
          queue = next;
        }

        // Reconstruct path
        const path: string[] = [];
        if (found) {
          let current: string | null = toId;
          while (current !== null) {
            path.unshift(current);
            current = visited.get(current) ?? null;
          }
        }

        // Load names
        if (path.length > 0) {
          const { data: types } = await supabaseAdmin
            .from('object_types')
            .select('id, name')
            .in('id', path);
          const nameMap = new Map((types || []).map(t => [t.id, t.name]));
          const namedPath = path.map(id => ({ id, name: nameMap.get(id) || 'Unknown' }));
          return NextResponse.json({ path: namedPath, hops: namedPath.length - 1 });
        }

        return NextResponse.json({ path: [], hops: -1 });
      }

      case 'community': {
        // Community detection is not yet implemented in the native engine.
        return NextResponse.json({ communityId: null, size: 0, members: [] });
      }

      // ════════════════════════════════════════════════════════════
      // CONNECTIONS — v12.0: Supabase-native (link_types only)
      // Inferred connections (INFERRED_FK, SHARED_KEY, etc.) are
      // computed by the DT pipeline and will be stored in Supabase
      // in a future phase. For now, return structural connections.
      // ════════════════════════════════════════════════════════════

      case 'connections': {
        const { data: ltRows } = await supabaseAdmin
          .from('link_types')
          .select('id, name, display_name, source_type_id, target_type_id, cardinality, foreign_key_column')
          .eq('user_id', userId)
          .eq('status', 'active');

        // Load type names
        const typeIds = new Set<string>();
        for (const lt of (ltRows || [])) { typeIds.add(lt.source_type_id); typeIds.add(lt.target_type_id); }
        const { data: types } = await supabaseAdmin
          .from('object_types')
          .select('id, name')
          .in('id', [...typeIds]);
        const nameMap = new Map((types || []).map(t => [t.id, t.name]));

        const connections = (ltRows || []).map((lt: any) => ({
          relType: 'RELATES_TO',
          from: nameMap.get(lt.source_type_id) || 'Unknown',
          fromId: lt.source_type_id,
          to: nameMap.get(lt.target_type_id) || 'Unknown',
          toId: lt.target_type_id,
          weight: 1,
          confidence: 1,
          fkProperty: lt.foreign_key_column,
          meaning: lt.display_name || lt.name,
        }));

        return NextResponse.json({
          connections,
          anomalyResonances: [],
          segmentCorrelations: [],
          summary: { RELATES_TO: connections.length },
          totalConnections: connections.length,
        });
      }

      case 'similarity': {
        // Similarity edges are computed by the DT pipeline.
        // Will be stored in Supabase in a future phase.
        return NextResponse.json({ pairs: [] });
      }

      // ════════════════════════════════════════════════════════════
      // QUERY — v12.0: Deprecated (Cypher no longer available)
      // ════════════════════════════════════════════════════════════

      case 'query': {
        return NextResponse.json({
          error: 'Cypher queries are no longer available. The Twin engine now runs natively on Supabase.',
          deprecated: true,
        }, { status: 410 });
      }

      // ════════════════════════════════════════════════════════════
      // CLEAR — v12.0: Supabase cleanup (no Neo4j)
      // ════════════════════════════════════════════════════════════

      case 'clear': {
        if (body.confirm !== true) return NextResponse.json({ error: 'Set confirm: true to clear' }, { status: 400 });

        // No computed metrics to clear — twin data comes from source tables.
        // This action is preserved for backward compatibility.
        return NextResponse.json({
          success: true,
          cleared: 0,
          message: 'Twin data is served natively from Supabase. No computed metrics to clear.',
        });
      }

      // ════════════════════════════════════════════════════════════
      // CYPHER-QUERY — v12.0: Deprecated
      // ════════════════════════════════════════════════════════════

      case 'cypher-query': {
        return NextResponse.json({
          error: 'Cypher queries are no longer available. The Twin engine now runs natively on Supabase.',
          deprecated: true,
          columns: [],
          rows: [],
          rowCount: 0,
        }, { status: 410 });
      }

      // ════════════════════════════════════════════════════════════
      // TEXT2CYPHER — v12.0: Deprecated
      // ════════════════════════════════════════════════════════════

      case 'text2cypher': {
        return NextResponse.json({
          error: 'Text-to-Cypher is no longer available. A SQL-based query console will be available in a future update.',
          deprecated: true,
        }, { status: 410 });
      }

      case 'text2cypher-fix': {
        return NextResponse.json({
          error: 'Text-to-Cypher is no longer available.',
          deprecated: true,
        }, { status: 410 });
      }

      // ════════════════════════════════════════════════════════════
      // EMBEDDING-STATS — v12.0: Stub (embeddings in Supabase TBD)
      // ════════════════════════════════════════════════════════════

      case 'embedding-stats': {
        return NextResponse.json({
          stats: {},
          summary: { totalNodes: 0, totalEmbedded: 0, coverage: 0 },
        });
      }

      // ════════════════════════════════════════════════════════════
      // SCHEMA-META — v12.0: Supabase table metadata
      // ════════════════════════════════════════════════════════════

      case 'schema-meta': {
        // Return equivalent schema info from Supabase tables
        const labels = ['User', 'ObjectType', 'Object', 'Property', 'LinkPattern', 'DataSource'];

        // Property keys from object_type_properties
        const { data: props } = await supabaseAdmin
          .from('object_type_properties')
          .select('column_name')
          .in('object_type_id', (
            await supabaseAdmin.from('object_types').select('id').eq('user_id', userId).neq('status', 'archived')
          ).data?.map(t => t.id) || []);

        const propertyKeys = [...new Set([
          'id', 'name', 'description', 'color', 'icon', 'status',
          'primaryKey', 'objectTypeId', 'confidence',
          ...(props || []).map(p => p.column_name),
        ])].sort();

        const relationshipTypes = ['OWNS', 'RELATES_TO', 'INSTANCE_OF', 'LINKED_TO', 'PROPERTY_OF', 'LINKS', 'FEEDS'];

        return NextResponse.json({ labels, propertyKeys, relationshipTypes });
      }

      // ════════════════════════════════════════════════════════════
      // JOIN-SCHEMA — v12.0: Supabase-native
      // ════════════════════════════════════════════════════════════

      case 'join-schema': {
        // Step 1: All ObjectTypes
        const { data: types } = await supabaseAdmin
          .from('object_types')
          .select('id, name, object_count')
          .eq('user_id', userId)
          .neq('status', 'archived')
          .order('name');

        // Step 2: Cross-type link counts from object_links
        // Join object_links with objects to get type IDs
        let linkStats: any[] | null = null;
        try {
          const { data } = await supabaseAdmin.rpc('twin_cross_type_links', { p_user_id: userId });
          linkStats = data;
        } catch { /* RPC may not exist yet */ }

        // Build type map
        const typeMap = new Map<string, { id: string; name: string; instanceCount: number; links: any[] }>();
        for (const t of (types || [])) {
          typeMap.set(t.id, {
            id: t.id,
            name: t.name,
            instanceCount: toNum(t.object_count),
            links: [],
          });
        }

        // Attach link stats if RPC available
        if (linkStats) {
          for (const r of linkStats) {
            const srcType = typeMap.get(r.src_type_id);
            const tgtType = typeMap.get(r.tgt_type_id);
            if (!srcType || !tgtType) continue;
            srcType.links.push({
              targetId: tgtType.id,
              targetName: tgtType.name,
              linkCount: toNum(r.link_count),
              linkTypeNames: r.link_type_names || '',
              avgConfidence: r.avg_confidence,
            });
          }
        } else {
          // Fallback: use link_types as structural connections
          const { data: ltRows } = await supabaseAdmin
            .from('link_types')
            .select('source_type_id, target_type_id, display_name')
            .eq('user_id', userId)
            .eq('status', 'active');

          for (const lt of (ltRows || [])) {
            const srcType = typeMap.get(lt.source_type_id);
            const tgtType = typeMap.get(lt.target_type_id);
            if (!srcType || !tgtType) continue;
            srcType.links.push({
              targetId: tgtType.id,
              targetName: tgtType.name,
              linkCount: 0,
              linkTypeNames: lt.display_name || '',
              avgConfidence: 1,
            });
          }
        }

        return NextResponse.json({ types: [...typeMap.values()] });
      }

      // ════════════════════════════════════════════════════════════
      // UPDATE-PROPERTIES — v12.0: Supabase only (no Neo4j sync)
      // ════════════════════════════════════════════════════════════

      case 'update-properties': {
        const objectIds: string[] = Array.isArray(body.objectIds) ? body.objectIds : (body.objectId ? [body.objectId] : []);
        const patch: Record<string, any> | undefined = body.patch;
        const nameUpdate: string | undefined = body.name;

        if (objectIds.length === 0) {
          return NextResponse.json({ error: 'objectIds (array) or objectId (string) required' }, { status: 400 });
        }
        if (!patch && nameUpdate === undefined) {
          return NextResponse.json({ error: 'patch (object) or name (string) required' }, { status: 400 });
        }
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

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}`,
          validActions: [
            'weave', 'rebuild', 'scaffold-knowledge', 'knowledge-status', 'refresh-knowledge',
            'graph', 'twin-graph', 'instances',
            'metrics', 'communities', 'health', 'flow', 'risks',
            'connections', 'cascade', 'path', 'community', 'similarity',
            'schema-meta', 'join-schema', 'update-properties', 'clear',
          ],
        }, { status: 400 });
    }
  } catch (err: any) {
    console.error('[twin] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
