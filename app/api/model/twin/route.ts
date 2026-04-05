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
import { executeReadOnlyQuery } from '@/lib/db/sql-query-pool';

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

  // ── v12.1: check-knowledge — fast fingerprint check + auto-scaffold ──
  // Returns instantly. If data changed since last scaffold, triggers scaffold
  // in the background and returns stale:true so the frontend can show cached
  // content and refetch when done.
  if (getAction === 'check-knowledge') {
    try {
      const projectId = await getTwinProjectId(userId);
      if (!projectId) return NextResponse.json({ stale: false, exists: false });

      // Build fingerprint: max(updated_at) from object_types + link_types + total object count
      const [otResult, ltResult, objCountResult, lastScaffoldResult] = await Promise.all([
        supabaseAdmin.from('object_types').select('updated_at').eq('user_id', userId).neq('status', 'archived').order('updated_at', { ascending: false }).limit(1).single(),
        supabaseAdmin.from('link_types').select('updated_at').eq('user_id', userId).eq('status', 'active').order('updated_at', { ascending: false }).limit(1).single(),
        supabaseAdmin.from('objects').select('id', { count: 'exact', head: true }).eq('user_id', userId).neq('status', 'archived'),
        supabaseAdmin.from('project_files').select('updated_at').eq('project_id', projectId).eq('user_id', userId).eq('auto_managed', true).eq('trash_status', 'active').order('updated_at', { ascending: false }).limit(1).single(),
      ]);

      const dataFingerprint = `${otResult.data?.updated_at || ''}|${ltResult.data?.updated_at || ''}|${objCountResult.count || 0}`;
      const lastScaffoldAt = lastScaffoldResult.data?.updated_at || null;

      // Check if any knowledge exists at all
      const { count: knowledgeCount } = await supabaseAdmin.from('project_files').select('id', { count: 'exact', head: true }).eq('project_id', projectId).eq('user_id', userId).eq('auto_managed', true).eq('trash_status', 'active');
      const exists = (knowledgeCount || 0) > 0;

      // Count actual object_types
      const { count: otCount } = await supabaseAdmin.from('object_types').select('id', { count: 'exact', head: true }).eq('user_id', userId).neq('status', 'archived');

      // Check ALL Overview snippets for content staleness
      const { data: overviewSnippets } = await supabaseAdmin.from('project_files')
        .select('id, metadata')
        .eq('project_id', projectId).eq('user_id', userId)
        .eq('auto_managed', true).eq('trash_status', 'active')
        .eq('name', 'Twin Overview').eq('type', 'knowledge');
      // Any overview snippet whose body doesn't match current type count → stale
      let contentStale = false;
      for (const snippet of (overviewSnippets || [])) {
        const bodyText = ((snippet.metadata?.content || []) as any[]).map((s: any) => s.body || '').join(' ');
        const m = bodyText.match(/(\d+)\s+entity\s+type/);
        if (m && parseInt(m[1], 10) !== (otCount || 0)) { contentStale = true; break; }
      }

      // Stale if: no knowledge exists, OR data changed after last scaffold,
      // OR the overview content doesn't match current type count
      const latestDataChange = new Date(Math.max(
        new Date(otResult.data?.updated_at || 0).getTime(),
        new Date(ltResult.data?.updated_at || 0).getTime(),
      ));
      const scaffoldTime = lastScaffoldAt ? new Date(lastScaffoldAt).getTime() : 0;
      const stale = !exists || latestDataChange.getTime() > scaffoldTime || contentStale;

      if (stale) {
        console.log(`[check-knowledge] Stale knowledge detected for ${userId.slice(0, 12)}… — triggering background scaffold (exists=${exists}, dataAt=${latestDataChange.toISOString()}, scaffoldAt=${lastScaffoldAt || 'never'})`);
        // Fire scaffold in background — don't await
        (async () => {
          try {
            const { scaffoldTwinKnowledge } = await import('@/lib/ai/twin-scaffolder');
            const result = await scaffoldTwinKnowledge(userId, projectId, true);
            console.log(`[check-knowledge] Background scaffold complete:`, result);
            const { notifyPipelineScaffoldComplete } = await import('@/lib/ai/knowledge-sync-reactor');
            await notifyPipelineScaffoldComplete(userId);
          } catch (err) {
            console.error('[check-knowledge] Background scaffold failed:', err);
          }
        })();
      }

      console.log(`[check-knowledge] stale=${stale} otCount=${otCount} contentStale=${contentStale} overviewCount=${(overviewSnippets || []).length}`);
      return NextResponse.json({ stale, exists, fingerprint: dataFingerprint, projectId });
    } catch {
      return NextResponse.json({ stale: false, exists: false });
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
          const scopedTypeIds: string[] | undefined = Array.isArray(body.typeIds) && body.typeIds.length > 0
            ? body.typeIds : undefined;
          const twinGraph = await downloadTwinGraph(userId, { typeIds: scopedTypeIds, includeInstances });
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

      // ════════════════════════════════════════════════════════════
      // SQL-QUERY — v13.0: Native SQL execution against Twin tables
      // ════════════════════════════════════════════════════════════

      case 'sql-query': {
        const { query: rawSql, params: namedParams } = body;
        if (!rawSql || typeof rawSql !== 'string') {
          return NextResponse.json({ error: 'query (string) is required' }, { status: 400 });
        }

        // Security: read-only check
        const trimmed = rawSql.trim().toUpperCase();
        const isExplain = trimmed.startsWith('EXPLAIN');
        if (!trimmed.startsWith('SELECT') && !trimmed.startsWith('WITH') && !isExplain) {
          return NextResponse.json({ error: 'Only SELECT, WITH, and EXPLAIN statements are allowed' }, { status: 400 });
        }
        const writeOps = ['INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'CREATE', 'TRUNCATE', 'GRANT', 'REVOKE'];
        for (const op of writeOps) {
          if (new RegExp(`(?:^|;)\\s*${op}\\b`, 'i').test(rawSql)) {
            return NextResponse.json({ error: `Write operation "${op}" is not allowed` }, { status: 400 });
          }
        }

        // Security: table allowlist
        const ALLOWED_TABLES = new Set([
          'object_types', 'objects', 'objects_resolved', 'object_links',
          'link_types', 'object_type_properties', 'object_type_actions',
        ]);
        // Extract ALL CTE names: WITH x AS (...), y AS (...), z AS (...)
        // Matches both the first CTE after WITH and chained CTEs after commas
        const cteRe = /(?:\bWITH\s+(?:RECURSIVE\s+)?|,\s*)([a-zA-Z_]\w*)\s+AS\s*\(/gi;
        let cteMatch;
        while ((cteMatch = cteRe.exec(rawSql)) !== null) {
          ALLOWED_TABLES.add(cteMatch[1].toLowerCase());
        }

        const tableRe = /(?:FROM|JOIN)\s+"?([a-zA-Z_]\w*)"?/gi;
        let tableMatch;
        const reserved = new Set(['select', 'where', 'order', 'group', 'having', 'limit', 'offset',
          'lateral', 'as', 'on', 'and', 'or', 'not', 'in', 'exists', 'between', 'like', 'is',
          'null', 'true', 'false', 'case', 'when', 'then', 'else', 'end', 'left', 'right',
          'inner', 'outer', 'cross', 'full', 'natural', 'join', 'union', 'intersect', 'except']);
        // PostgreSQL built-in functions that appear after FROM (set-returning functions)
        const pgFunctions = new Set(['unnest', 'generate_series', 'json_each', 'jsonb_each',
          'json_array_elements', 'jsonb_array_elements', 'json_object_keys', 'jsonb_object_keys',
          'regexp_matches', 'string_to_array', 'json_each_text', 'jsonb_each_text',
          'jsonb_array_elements_text', 'json_to_recordset', 'jsonb_to_recordset',
          'information_schema', 'pg_catalog', 'lateral']);
        while ((tableMatch = tableRe.exec(rawSql)) !== null) {
          const tbl = tableMatch[1].toLowerCase();
          if (reserved.has(tbl) || pgFunctions.has(tbl)) continue;
          if (!ALLOWED_TABLES.has(tbl)) {
            return NextResponse.json({ error: `Table "${tbl}" is not accessible. Allowed: object_types, objects, objects_resolved, object_links, link_types, object_type_properties` }, { status: 400 });
          }
        }

        // Convert named params ($name) to positional ($1, $2...)
        // Auto-inject $userId from auth — always available, never requires manual input
        const allParams: Record<string, any> = { userId, ...(namedParams || {}) };
        const paramNames: string[] = [];
        const paramValues: any[] = [];
        let sql = rawSql;

        const paramRe = /\$([a-zA-Z_]\w*)/g;
        const seen = new Set<string>();
        let m;
        while ((m = paramRe.exec(rawSql)) !== null) {
          if (!seen.has(m[1])) { seen.add(m[1]); paramNames.push(m[1]); }
        }
        if (paramNames.length > 0) {
          for (const name of paramNames) {
            paramValues.push(allParams[name] ?? null);
          }
          sql = rawSql.replace(/\$([a-zA-Z_]\w*)/g, (_, name) => {
            const i = paramNames.indexOf(name);
            return `$${i + 1}`;
          });
        }

        // Ensure LIMIT (max 1000)
        if (!isExplain && !sql.trim().toUpperCase().includes('LIMIT')) {
          sql = sql.trim().replace(/;\s*$/, '') + ' LIMIT 1000';
        }

        // Inject user_id scoping: add WHERE user_id filter for safety
        // (handled by the query itself — templates include user_id = $userId)

        const start = Date.now();
        try {
          let resultSql = sql;
          // EXPLAIN: wrap with FORMAT JSON for structured plan output
          if (isExplain) {
            const inner = sql.replace(/^\s*EXPLAIN\s+(ANALYZE\s+)?/i, '');
            const hasAnalyze = /^\s*EXPLAIN\s+ANALYZE/i.test(sql);
            resultSql = `EXPLAIN (${hasAnalyze ? 'ANALYZE, ' : ''}FORMAT JSON) ${inner}`;
          }

          const result = await executeReadOnlyQuery(resultSql, paramValues);
          const elapsed = Date.now() - start;

          // EXPLAIN result
          if (isExplain) {
            const plan = result.rows[0]?.['QUERY PLAN'] || result.rows[0];
            return NextResponse.json({
              columns: ['plan'],
              rows: [],
              rowCount: 0,
              executionTimeMs: elapsed,
              plan: Array.isArray(plan) ? plan[0]?.Plan || plan[0] : plan,
              planType: 'PostgreSQL',
            });
          }

          // Normal result
          const columns = result.rows.length > 0 ? Object.keys(result.rows[0]) : [];

          // Graph detection: only when results contain explicit source→target relationship pairs
          // (e.g., JOINs on object_links). Single-entity results stay tabular.
          let graphData = null;
          const hasSourceTarget = columns.some(c => /source.*id/i.test(c)) && columns.some(c => /target.*id/i.test(c));
          if (hasSourceTarget) {
            const nodes = new Map<string, { id: string; label: string; displayName: string; properties: Record<string, any> }>();
            const edges: { id: string; from: string; to: string; caption: string; color: string }[] = [];

            for (const row of result.rows) {
              const srcId = row.source_object_id || row.source_id || row.src_id;
              const tgtId = row.target_object_id || row.target_id || row.tgt_id;
              const srcName = row.source_name || row.source || row.src || row.name;
              const tgtName = row.target_name || row.target || row.tgt || row.neighbor;

              if (srcId && tgtId) {
                if (!nodes.has(srcId)) nodes.set(srcId, { id: srcId, label: row.source_type || 'Object', displayName: srcName || srcId, properties: { object_type_id: row.source_type_id || row.object_type_id } });
                if (!nodes.has(tgtId)) nodes.set(tgtId, { id: tgtId, label: row.target_type || row.neighbor_type || 'Object', displayName: tgtName || tgtId, properties: { object_type_id: row.target_type_id || row.object_type_id } });
                edges.push({
                  id: `e:${srcId}:${tgtId}:${edges.length}`,
                  from: srcId, to: tgtId,
                  caption: row.link_type || row.link_type_name || row.link || 'LINKED_TO',
                  color: '#22c55e',
                });
              }
            }

            if (nodes.size > 0 && edges.length > 0) {
              // Enrich nodes with ObjectType colors + names
              const nodeIds = [...nodes.keys()];
              if (nodeIds.length > 0) {
                try {
                  const { data: objRows } = await supabaseAdmin
                    .from('objects')
                    .select('id, object_type_id')
                    .in('id', nodeIds);
                  if (objRows) {
                    const otIds = [...new Set(objRows.map(o => o.object_type_id).filter(Boolean))];
                    const { data: otRows } = otIds.length > 0
                      ? await supabaseAdmin.from('object_types').select('id, color, name').in('id', otIds)
                      : { data: [] };
                    const otMap = new Map((otRows || []).map(ot => [ot.id, ot]));
                    for (const obj of objRows) {
                      const node = nodes.get(obj.id);
                      const ot = otMap.get(obj.object_type_id);
                      if (node && ot) {
                        node.properties.color = ot.color;
                        node.properties.object_type_id = obj.object_type_id;
                        if (node.label === 'Object') node.label = ot.name;
                      }
                    }
                  }
                } catch { /* non-fatal — colors are cosmetic */ }
              }
              graphData = { nodes: [...nodes.values()], edges };
            }
          }

          return NextResponse.json({
            columns,
            rows: result.rows,
            rowCount: result.rowCount,
            executionTimeMs: elapsed,
            graphData,
          });
        } catch (err: any) {
          return NextResponse.json({
            error: err.message || 'SQL execution failed',
            columns: [],
            rows: [],
            rowCount: 0,
            executionTimeMs: Date.now() - start,
          }, { status: 400 });
        }
      }

      // ════════════════════════════════════════════════════════════
      // TEXT2SQL — v13.0: AI natural language → SQL generation
      // ════════════════════════════════════════════════════════════

      case 'text2sql': {
        const { question, selectedNodeId, selectedNodeName } = body;
        if (!question || typeof question !== 'string') {
          return NextResponse.json({ error: 'question is required' }, { status: 400 });
        }

        // Fetch schema context
        const { data: otData } = await supabaseAdmin
          .from('object_types')
          .select('name, object_count')
          .eq('user_id', userId)
          .neq('status', 'archived');
        const { data: ltData } = await supabaseAdmin
          .from('link_types')
          .select('name, display_name, source_type_id, target_type_id, cardinality')
          .eq('user_id', userId)
          .eq('status', 'active');
        const { data: propData } = await supabaseAdmin
          .from('object_type_properties')
          .select('display_name, column_name, data_type, object_types!inner(name)')
          .in('object_type_id', (otData || []).map((t: any) => t.id) || []);

        const schemaContext = `
Twin database schema (PostgreSQL):

Tables:
- object_types (id uuid, user_id text, name text, description text, object_count int, status text, icon text, color text, primary_key_column text, title_column text)
- objects (id uuid, user_id text, name text, object_type_id uuid FK→object_types, primary_key text, properties jsonb, status text, confidence real)
- objects_resolved (view: id, user_id, name, object_type_id, primary_key, properties jsonb — merges property_overrides)
- object_links (id uuid, user_id text, source_object_id uuid FK→objects, target_object_id uuid FK→objects, link_type_id uuid FK→link_types, confidence real, properties jsonb)
- link_types (id uuid, user_id text, name text, display_name text, source_type_id uuid FK→object_types, target_type_id uuid FK→object_types, cardinality text, status text)
- object_type_properties (id uuid, object_type_id uuid FK→object_types, column_name text, display_name text, data_type text, role text, enabled bool)

User's object types: ${(otData || []).map((t: any) => `${t.name} (${t.object_count} objects)`).join(', ') || 'none'}
User's link types: ${(ltData || []).map((l: any) => `${l.display_name || l.name} (${l.cardinality})`).join(', ') || 'none'}

IMPORTANT: Always filter by user_id = '${userId}' on object_types, objects, object_links, link_types.
Use objects_resolved instead of objects when reading property values.
Object properties are stored in the "properties" JSONB column — access with: properties->>'column_name'.
Only generate SELECT/WITH statements. Always include LIMIT (max 200).`;

        const nodeContext = selectedNodeId
          ? `\nContext: The user has selected a node: "${selectedNodeName}" (id: ${selectedNodeId}).`
          : '';

        try {
          const Anthropic = (await import('@anthropic-ai/sdk')).default;
          const client = new Anthropic();

          const msg = await client.messages.create({
            model: 'claude-sonnet-4-20250514',
            max_tokens: 1000,
            system: `You are a PostgreSQL expert. Given a natural language question about a digital twin database, generate a SQL query.
${schemaContext}${nodeContext}

Respond with ONLY a JSON object: { "sql": "...", "explanation": "...", "confidence": "high"|"medium"|"low", "outputMode": "table"|"graph" }
Set outputMode to "graph" if the query returns relationships/links between objects.
Do not include markdown code fences. Return raw JSON only.`,
            messages: [{ role: 'user', content: question }],
          });

          const text = msg.content[0].type === 'text' ? msg.content[0].text : '';
          const parsed = JSON.parse(text.trim());
          return NextResponse.json({
            sql: parsed.sql,
            explanation: parsed.explanation || '',
            confidence: parsed.confidence || 'medium',
            outputMode: parsed.outputMode || 'table',
          });
        } catch (err: any) {
          return NextResponse.json({ error: `AI generation failed: ${err.message}` }, { status: 500 });
        }
      }

      case 'text2sql-fix': {
        const { question, failedSql, error: sqlError } = body;
        if (!failedSql) return NextResponse.json({ error: 'failedSql is required' }, { status: 400 });

        try {
          const Anthropic = (await import('@anthropic-ai/sdk')).default;
          const client = new Anthropic();

          const msg = await client.messages.create({
            model: 'claude-sonnet-4-20250514',
            max_tokens: 1000,
            system: `You are a PostgreSQL expert. Fix the failed SQL query based on the error message.
Only use tables: object_types, objects, objects_resolved, object_links, link_types, object_type_properties.
Respond with ONLY a JSON object: { "sql": "...", "explanation": "..." }`,
            messages: [{ role: 'user', content: `Original question: ${question || 'N/A'}
Failed SQL: ${failedSql}
Error: ${sqlError || 'Unknown error'}

Fix the SQL query.` }],
          });

          const text = msg.content[0].type === 'text' ? msg.content[0].text : '';
          const parsed = JSON.parse(text.trim());
          return NextResponse.json({
            sql: parsed.sql,
            explanation: parsed.explanation || 'Auto-fixed query',
            confidence: 'medium',
            outputMode: 'table',
          });
        } catch (err: any) {
          return NextResponse.json({ error: `AI fix failed: ${err.message}` }, { status: 500 });
        }
      }

      // Legacy aliases — redirect to sql-query
      case 'query':
      case 'cypher-query': {
        return NextResponse.json({
          error: 'Cypher is deprecated. Use action: "sql-query" with SQL syntax.',
          deprecated: true, columns: [], rows: [], rowCount: 0,
        }, { status: 410 });
      }
      case 'text2cypher':
      case 'text2cypher-fix': {
        return NextResponse.json({
          error: 'Text-to-Cypher is deprecated. Use action: "text2sql".',
          deprecated: true,
        }, { status: 410 });
      }

      // ════════════════════════════════════════════════════════════
      // CLEAR — v12.0: Supabase cleanup (no Neo4j)
      // ════════════════════════════════════════════════════════════

      case 'clear': {
        if (body.confirm !== true) return NextResponse.json({ error: 'Set confirm: true to clear' }, { status: 400 });
        return NextResponse.json({
          success: true, cleared: 0,
          message: 'Twin data is served natively from Supabase. No computed metrics to clear.',
        });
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
        // Return schema info: legacy fields + SQL table DDL for autocompletion
        const labels = ['User', 'ObjectType', 'Object', 'Property', 'LinkPattern', 'DataSource'];

        // Fetch user's OT IDs
        const { data: userOts } = await supabaseAdmin
          .from('object_types')
          .select('id, name')
          .eq('user_id', userId)
          .neq('status', 'archived');
        const otIds = (userOts || []).map(t => t.id);

        // Property keys from object_type_properties
        const { data: props } = await supabaseAdmin
          .from('object_type_properties')
          .select('column_name, display_name, data_type, object_type_id')
          .in('object_type_id', otIds.length > 0 ? otIds : ['__none__']);

        const propertyKeys = [...new Set([
          'id', 'name', 'description', 'color', 'icon', 'status',
          'primaryKey', 'objectTypeId', 'confidence',
          ...(props || []).map(p => p.column_name),
        ])].sort();

        const relationshipTypes = ['OWNS', 'RELATES_TO', 'INSTANCE_OF', 'LINKED_TO', 'PROPERTY_OF', 'LINKS', 'FEEDS'];

        // SQL table DDL for Monaco SQL autocompletion
        const tables = [
          { name: 'object_types', columns: [
            { name: 'id', type: 'uuid' }, { name: 'user_id', type: 'text' }, { name: 'name', type: 'text' },
            { name: 'plural_name', type: 'text' }, { name: 'description', type: 'text' },
            { name: 'object_count', type: 'integer' }, { name: 'status', type: 'text' },
            { name: 'icon', type: 'text' }, { name: 'color', type: 'text' },
            { name: 'primary_key_column', type: 'text' }, { name: 'title_column', type: 'text' },
            { name: 'dataset_id', type: 'uuid' }, { name: 'dataset_name', type: 'text' },
            { name: 'source_service', type: 'text' }, { name: 'twin_sync_config', type: 'jsonb' },
            { name: 'created_at', type: 'timestamptz' }, { name: 'updated_at', type: 'timestamptz' },
          ]},
          { name: 'objects', columns: [
            { name: 'id', type: 'uuid' }, { name: 'user_id', type: 'text' }, { name: 'name', type: 'text' },
            { name: 'object_type_id', type: 'uuid' }, { name: 'primary_key', type: 'text' },
            { name: 'properties', type: 'jsonb' }, { name: 'property_overrides', type: 'jsonb' },
            { name: 'confidence', type: 'real' }, { name: 'status', type: 'text' },
            { name: 'created_at', type: 'timestamptz' }, { name: 'updated_at', type: 'timestamptz' },
          ]},
          { name: 'objects_resolved', columns: [
            { name: 'id', type: 'uuid' }, { name: 'user_id', type: 'text' }, { name: 'name', type: 'text' },
            { name: 'object_type_id', type: 'uuid' }, { name: 'primary_key', type: 'text' },
            { name: 'properties', type: 'jsonb' }, { name: 'confidence', type: 'real' },
            { name: 'status', type: 'text' },
          ]},
          { name: 'object_links', columns: [
            { name: 'id', type: 'uuid' }, { name: 'user_id', type: 'text' },
            { name: 'source_object_id', type: 'uuid' }, { name: 'target_object_id', type: 'uuid' },
            { name: 'link_type_id', type: 'uuid' }, { name: 'confidence', type: 'real' },
            { name: 'properties', type: 'jsonb' },
            { name: 'created_at', type: 'timestamptz' },
          ]},
          { name: 'link_types', columns: [
            { name: 'id', type: 'uuid' }, { name: 'user_id', type: 'text' }, { name: 'name', type: 'text' },
            { name: 'display_name', type: 'text' }, { name: 'description', type: 'text' },
            { name: 'source_type_id', type: 'uuid' }, { name: 'target_type_id', type: 'uuid' },
            { name: 'cardinality', type: 'text' }, { name: 'foreign_key_column', type: 'text' },
            { name: 'status', type: 'text' },
            { name: 'created_at', type: 'timestamptz' },
          ]},
          { name: 'object_type_properties', columns: [
            { name: 'id', type: 'uuid' }, { name: 'object_type_id', type: 'uuid' },
            { name: 'column_name', type: 'text' }, { name: 'display_name', type: 'text' },
            { name: 'data_type', type: 'text' }, { name: 'role', type: 'text' },
            { name: 'enabled', type: 'boolean' }, { name: 'searchable', type: 'boolean' },
            { name: 'sort_order', type: 'integer' },
          ]},
        ];

        // Enrich with user's actual property columns (for properties->>'col' suggestions)
        const userPropertyColumns = (props || []).map(p => ({
          objectTypeName: (userOts || []).find(ot => ot.id === p.object_type_id)?.name || '',
          columnName: p.column_name,
          displayName: p.display_name,
          dataType: p.data_type,
        }));

        return NextResponse.json({
          labels, propertyKeys, relationshipTypes,
          tables, userPropertyColumns,
          objectTypeNames: (userOts || []).map(t => t.name),
        });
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
