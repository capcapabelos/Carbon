// lib/supabase/twin-graph-download.ts
// ═══════════════════════════════════════════════════════════════════
// Twin Graph Download — Native Supabase Engine v2.0
// ═══════════════════════════════════════════════════════════════════
//
// Produces the TwinGraphDownload structure from Supabase tables.
// Zero Neo4j dependency.
//
// Graph structure:
//   Nodes:  User, ObjectType, Object (instances)
//   Edges:  OWNS (User→OT), RELATES_TO (OT→OT), INSTANCE_OF (Obj→OT), LINKED_TO (Obj→Obj)
//
// link_types are EDGES (RELATES_TO), NOT nodes.
// Properties, DataSources are metadata on ObjectType — not separate nodes.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface TwinGraphNode {
  nodeId: string;
  label: string;
  labels: string[];
  displayName: string;
  properties: Record<string, any>;
}

export interface TwinGraphEdge {
  edgeId: string;
  sourceId: string;
  targetId: string;
  relType: string;
  properties: Record<string, any>;
}

export interface TwinGraphDownload {
  nodes: TwinGraphNode[];
  edges: TwinGraphEdge[];
  nodeCount: number;
  edgeCount: number;
  instanceNodeCount: number;
  labelCounts: Record<string, number>;
  relTypeCounts: Record<string, number>;
  excludedCount: number;
  truncated: boolean;
  downloadedAt: string;
}

export interface TwinGraphOptions {
  typeIds?: string[];
  includeInstances?: boolean;
}

// ============================================================================
// CONFIG
// ============================================================================

const CFG = {
  MAX_INSTANCES_PER_TYPE: 50,
  MAX_TOTAL_INSTANCES: 500,
  MAX_DOWNLOAD_NODES: 2_000,
};

// ============================================================================
// CAMO COLOR RESOLUTION
// ============================================================================

const CAMO_BASES: Record<string, string> = {
  'camo:Navy': '#0d2147', 'camo:Ocean': '#0c2d48', 'camo:Arctic': '#142840',
  'camo:Forest': '#1a2e1a', 'camo:Desert': '#3d2e1a', 'camo:Shadow': '#12121e',
};

function resolveCamoColor(props: Record<string, any>): void {
  if (typeof props.color === 'string' && props.color.startsWith('camo:')) {
    props.colorPattern = props.color;
    props.color = CAMO_BASES[props.color] || props.color;
  }
}

// ============================================================================
// TWIN SYNC CONFIG
// ============================================================================

interface TwinSyncConfig {
  excludedPropertyIds: string[];
  excludedLinkTypeIds: string[];
}

function parseTwinSyncConfig(raw: any): TwinSyncConfig | null {
  if (!raw) return null;
  const cfg = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  if (!cfg || typeof cfg !== 'object') return null;
  return {
    excludedPropertyIds: Array.isArray(cfg.excludedPropertyIds) ? cfg.excludedPropertyIds : [],
    excludedLinkTypeIds: Array.isArray(cfg.excludedLinkTypeIds) ? cfg.excludedLinkTypeIds : [],
  };
}

// ============================================================================
// MAIN DOWNLOAD
// ============================================================================

export async function downloadTwinGraph(
  userId: string,
  typeIdsOrOptions?: string[] | TwinGraphOptions,
): Promise<TwinGraphDownload> {

  // ── Parse options ──
  let typeIds: string[] | undefined;
  let includeInstances = false;

  if (Array.isArray(typeIdsOrOptions)) {
    typeIds = typeIdsOrOptions;
  } else if (typeIdsOrOptions && typeof typeIdsOrOptions === 'object') {
    typeIds = typeIdsOrOptions.typeIds;
    includeInstances = typeIdsOrOptions.includeInstances ?? false;
  }

  const isScoped = typeIds && typeIds.length > 0;

  // ══════════════════════════════════════════════════════════════════
  // PARALLEL FETCH
  // ══════════════════════════════════════════════════════════════════

  // ObjectTypes — use select('*') to avoid failing on missing columns
  let otQuery = supabaseAdmin
    .from('object_types')
    .select('*')
    .eq('created_by', userId)
    .neq('status', 'archived');
  if (isScoped) otQuery = otQuery.in('id', typeIds!);

  // LinkTypes (become RELATES_TO edges)
  let ltQuery = supabaseAdmin
    .from('link_types')
    .select('id, name, display_name, source_type_id, target_type_id, cardinality, foreign_key_column, status')
    .eq('user_id', userId)
    .eq('status', 'active');

  const [otResult, ltResult] = await Promise.all([otQuery, ltQuery]);

  if (otResult.error) console.error(`[twin-download] ObjectTypes query error:`, otResult.error.message);
  if (ltResult.error) console.error(`[twin-download] LinkTypes query error:`, ltResult.error.message);

  const objectTypes = otResult.data || [];
  const linkTypes = ltResult.data || [];

  // Fetch property definitions for these ObjectTypes (filtered by OT IDs, not user_id)
  const otIdsForProps = objectTypes.map(ot => ot.id);
  let allProperties: any[] = [];
  if (otIdsForProps.length > 0) {
    const { data: propData } = await supabaseAdmin
      .from('object_type_properties')
      .select('id, object_type_id, column_name, display_name, data_type, role, enabled, sort_order')
      .in('object_type_id', otIdsForProps)
      .order('sort_order', { ascending: true });
    allProperties = propData || [];
  }

  // Group properties by ObjectType ID
  const propsByOt = new Map<string, typeof allProperties>();
  for (const p of allProperties) {
    if (!p.enabled) continue;
    const arr = propsByOt.get(p.object_type_id) || [];
    arr.push(p);
    propsByOt.set(p.object_type_id, arr);
  }
  console.log(`[twin-download] Found ${objectTypes.length} ObjectTypes, ${linkTypes.length} LinkTypes for user ${userId.slice(0, 12)}...`);

  // Build sets
  const otIds = new Set(objectTypes.map(ot => ot.id));

  // Build excluded link type IDs from twin_sync_config
  const excludedLinkTypeIds = new Set<string>();
  for (const ot of objectTypes) {
    const cfg = parseTwinSyncConfig(ot.twin_sync_config);
    if (cfg) {
      for (const id of cfg.excludedLinkTypeIds) excludedLinkTypeIds.add(id);
    }
  }

  // Filter link types
  const filteredLinkTypes = linkTypes.filter(lt => {
    if (excludedLinkTypeIds.has(lt.id)) return false;
    if (isScoped) return otIds.has(lt.source_type_id) || otIds.has(lt.target_type_id);
    return true;
  });

  // ══════════════════════════════════════════════════════════════════
  // BUILD NODES
  // ══════════════════════════════════════════════════════════════════

  const nodes: TwinGraphNode[] = [];
  const nodeIdSet = new Set<string>();
  let truncated = false;
  let instanceNodeCount = 0;

  function addNode(node: TwinGraphNode): boolean {
    if (nodeIdSet.has(node.nodeId)) return false;
    if (nodes.length >= CFG.MAX_DOWNLOAD_NODES) { truncated = true; return false; }
    nodeIdSet.add(node.nodeId);
    nodes.push(node);
    return true;
  }

  // ── User node ──
  addNode({
    nodeId: userId,
    label: 'User',
    labels: ['User'],
    displayName: 'User',
    properties: { id: userId },
  });

  // ── ObjectType nodes ──
  for (const ot of objectTypes) {
    const props: Record<string, any> = {
      id: ot.id,
      userId,
      name: ot.name,
      pluralName: ot.plural_name,
      description: ot.description || '',
      icon: ot.icon || 'cube',
      color: ot.color || '#2d72d2',
      status: ot.status,
      primaryKeyColumn: ot.primary_key_column,
      titleColumn: ot.title_column,
      totalObjects: ot.object_count || 0,
      datasetId: ot.dataset_id,
      datasetName: ot.dataset_name,
      sourceService: ot.source_service,
      createdAt: ot.created_at,
      updatedAt: ot.updated_at,
    };

    resolveCamoColor(props);

    // Inject property definitions (prop_* prefix for detail panel)
    const otProps = propsByOt.get(ot.id);
    if (otProps) {
      for (const p of otProps) {
        const label = p.display_name || p.column_name;
        let val = p.data_type || 'String';
        if (p.role === 'primary') val += ' (PK)';
        else if (p.role === 'title') val += ' (Title)';
        props[`prop_${label}`] = val;
      }
    }

    // Inject link type definitions (link_* prefix for detail panel)
    for (const lt of filteredLinkTypes) {
      if (lt.source_type_id === ot.id) {
        const targetOt = objectTypes.find(o => o.id === lt.target_type_id);
        props[`link_${lt.display_name || lt.name}`] = `→ ${targetOt?.name || 'Unknown'} (${lt.cardinality || '?'})`;
      } else if (lt.target_type_id === ot.id) {
        const sourceOt = objectTypes.find(o => o.id === lt.source_type_id);
        props[`link_${lt.display_name || lt.name}`] = `← ${sourceOt?.name || 'Unknown'} (${lt.cardinality || '?'})`;
      }
    }

    addNode({
      nodeId: ot.id,
      label: 'ObjectType',
      labels: ['ObjectType'],
      displayName: ot.name || 'ObjectType',
      properties: props,
    });
  }

  // ══════════════════════════════════════════════════════════════════
  // INSTANCES (optional)
  // ══════════════════════════════════════════════════════════════════

  const objectTypeMap = new Map<string, string>();

  if (includeInstances && objectTypes.length > 0) {
    // Build excluded column names per OT (reuses allProperties fetched above)
    const excludedColumnsPerOt = new Map<string, Set<string>>();
    for (const ot of objectTypes) {
      const cfg = parseTwinSyncConfig(ot.twin_sync_config);
      if (!cfg || cfg.excludedPropertyIds.length === 0) continue;
      const excludedIds = new Set(cfg.excludedPropertyIds);
      const excludedCols = new Set<string>();
      for (const p of allProperties) {
        if (p.object_type_id === ot.id && excludedIds.has(p.id)) {
          excludedCols.add(p.column_name);
        }
      }
      if (excludedCols.size > 0) excludedColumnsPerOt.set(ot.id, excludedCols);
    }

    let totalInstancesFetched = 0;

    for (const ot of objectTypes) {
      if (totalInstancesFetched >= CFG.MAX_TOTAL_INSTANCES) { truncated = true; break; }

      const remaining = CFG.MAX_TOTAL_INSTANCES - totalInstancesFetched;
      const limit = Math.min(CFG.MAX_INSTANCES_PER_TYPE, remaining);

      // Try objects_resolved first
      let { data: objRows, error: objErr } = await supabaseAdmin
        .from('objects_resolved')
        .select('id, name, object_type_id, primary_key, properties, confidence')
        .eq('object_type_id', ot.id)
        .eq('user_id', userId)
        .neq('status', 'archived')
        .order('name', { ascending: true })
        .limit(limit);

      console.log(`[twin-download] OT "${ot.name}" (${ot.id}): resolved=${objRows?.length ?? 0} err=${objErr?.message ?? 'none'}`);

      // Fallback to raw objects
      if (objErr || !objRows) {
        const fallback = await supabaseAdmin
          .from('objects')
          .select('id, name, object_type_id, primary_key, properties, property_overrides, confidence')
          .eq('object_type_id', ot.id)
          .eq('user_id', userId)
          .neq('status', 'archived')
          .order('name', { ascending: true })
          .limit(limit);
        objRows = (fallback.data || []).map(o => ({
          ...o,
          properties: { ...(o.properties || {}), ...(o.property_overrides || {}) },
        }));
      }

      const excludedCols = excludedColumnsPerOt.get(ot.id);

      for (const obj of objRows) {
        if (totalInstancesFetched >= CFG.MAX_TOTAL_INSTANCES) { truncated = true; break; }

        const flatProps: Record<string, any> = {};
        const rawProps = obj.properties || {};
        for (const [k, v] of Object.entries(rawProps)) {
          if (excludedCols?.has(k)) continue;
          if (v !== null && v !== undefined) flatProps[k] = v;
        }

        const nodeProps: Record<string, any> = {
          id: obj.id,
          objectTypeId: obj.object_type_id,
          name: obj.name,
          primaryKey: obj.primary_key,
          confidence: obj.confidence ?? 1.0,
          ...flatProps,
        };

        objectTypeMap.set(obj.id, obj.object_type_id);

        const added = addNode({
          nodeId: `obj:${obj.id}`,
          label: 'Object',
          labels: ['Object'],
          displayName: obj.name || 'Instance',
          properties: nodeProps,
        });

        if (added) {
          instanceNodeCount++;
          totalInstancesFetched++;
        }
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════
  // BUILD EDGES
  // ══════════════════════════════════════════════════════════════════

  const edges: TwinGraphEdge[] = [];
  const edgeSeen = new Set<string>();

  function addEdge(edge: TwinGraphEdge): void {
    if (!nodeIdSet.has(edge.sourceId) || !nodeIdSet.has(edge.targetId)) return;
    if (edgeSeen.has(edge.edgeId)) return;
    edgeSeen.add(edge.edgeId);
    edges.push(edge);
  }

  // ── OWNS: User → ObjectType ──
  for (const ot of objectTypes) {
    addEdge({
      edgeId: `e:${userId}:OWNS:${ot.id}`,
      sourceId: userId,
      targetId: ot.id,
      relType: 'OWNS',
      properties: {},
    });
  }

  // ── RELATES_TO: ObjectType → ObjectType (from link_types — these are EDGES, not nodes) ──
  for (const lt of filteredLinkTypes) {
    addEdge({
      edgeId: `e:${lt.source_type_id}:RELATES_TO:${lt.target_type_id}:${lt.id}`,
      sourceId: lt.source_type_id,
      targetId: lt.target_type_id,
      relType: 'RELATES_TO',
      properties: {
        id: lt.id,
        name: lt.name,
        displayName: lt.display_name,
        linkTypeName: lt.display_name || lt.name,
        cardinality: lt.cardinality,
        foreignKeyColumn: lt.foreign_key_column,
      },
    });
  }

  // ── Instance edges ──
  if (includeInstances && instanceNodeCount > 0) {
    // INSTANCE_OF: Object → ObjectType
    objectTypeMap.forEach((otId, objId) => {
      addEdge({
        edgeId: `e:obj:${objId}:INSTANCE_OF:${otId}`,
        sourceId: `obj:${objId}`,
        targetId: otId,
        relType: 'INSTANCE_OF',
        properties: {},
      });
    });

    // LINKED_TO: Object → Object
    const downloadedObjIds = Array.from(objectTypeMap.keys());

    if (downloadedObjIds.length > 0) {
      const { data: links } = await supabaseAdmin
        .from('object_links')
        .select('id, source_object_id, target_object_id, link_type_id, properties, confidence')
        .eq('user_id', userId)
        .in('source_object_id', downloadedObjIds);

      if (links) {
        for (const link of links) {
          if (!objectTypeMap.has(link.target_object_id)) continue;
          if (excludedLinkTypeIds.has(link.link_type_id)) continue;

          addEdge({
            edgeId: `e:obj:${link.source_object_id}:LINKED_TO:obj:${link.target_object_id}:${link.link_type_id}`,
            sourceId: `obj:${link.source_object_id}`,
            targetId: `obj:${link.target_object_id}`,
            relType: 'LINKED_TO',
            properties: {
              linkTypeId: link.link_type_id,
              confidence: link.confidence,
              ...(link.properties || {}),
            },
          });
        }
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════
  // SUMMARY
  // ══════════════════════════════════════════════════════════════════

  const labelCounts: Record<string, number> = {};
  for (const node of nodes) {
    labelCounts[node.label] = (labelCounts[node.label] || 0) + 1;
  }

  const relTypeCounts: Record<string, number> = {};
  for (const edge of edges) {
    relTypeCounts[edge.relType] = (relTypeCounts[edge.relType] || 0) + 1;
  }

  console.log(`[twin-download] RESULT: ${nodes.length} nodes (${instanceNodeCount} instances), ${edges.length} edges, labels=${JSON.stringify(labelCounts)}, rels=${JSON.stringify(relTypeCounts)}`);

  return {
    nodes,
    edges,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    instanceNodeCount,
    labelCounts,
    relTypeCounts,
    excludedCount: 0,
    truncated,
    downloadedAt: new Date().toISOString(),
  };
}
