// lib/supabase/twin-graph-download.ts
// ═══════════════════════════════════════════════════════════════════
// Twin Graph Download — Native Supabase Engine v1.0
// ═══════════════════════════════════════════════════════════════════
//
// Drop-in replacement for lib/neo4j/twin-graph-download.ts.
// Produces the identical TwinGraphDownload structure from Supabase
// tables alone — zero Neo4j dependency.
//
// Data sources:
//   Tier 1: object_types, net (schema backbone)
//   Tier 2: object_type_properties, link_types, object_type_datasets
//           (extracted nodes: Property, LinkPattern, DataSource)
//   Tier 3: objects_resolved + object_links (instances + links)
//
// The TwinGraphDownload interface is the contract with useTwinGraph —
// the frontend sees no difference.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES — re-exported from canonical definitions (kept identical)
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
// CONFIG (mirrors Neo4j version)
// ============================================================================

const CFG = {
  MAX_INSTANCES_PER_TYPE: 50,
  MAX_TOTAL_INSTANCES: 500,
  MAX_DOWNLOAD_NODES: 2_000,
};

// ============================================================================
// CAMO COLOR RESOLUTION (identical to Neo4j version)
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
// TWIN SYNC CONFIG — parse exclusions from object_types.twin_sync_config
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

  // ── Parse options (backward compatible with string[] signature) ──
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
  // PARALLEL FETCH — all tiers at once
  // ══════════════════════════════════════════════════════════════════

  // Tier 1: ObjectTypes
  let otQuery = supabaseAdmin
    .from('object_types')
    .select('id, name, plural_name, description, icon, color, status, primary_key_column, title_column, object_count, dataset_id, dataset_name, source_service, twin_sync_config, created_at, updated_at')
    .eq('user_id', userId)
    .neq('status', 'archived');
  if (isScoped) otQuery = otQuery.in('id', typeIds!);

  // Tier 2a: Properties (for Property extracted nodes)
  let propsQuery = supabaseAdmin
    .from('object_type_properties')
    .select('id, object_type_id, column_name, display_name, data_type, raw_type, role, enabled, sort_order');
  // We'll filter by objectTypeId after we have the OT list

  // Tier 2b: LinkTypes (for RELATES_TO edges + LinkPattern nodes)
  let ltQuery = supabaseAdmin
    .from('link_types')
    .select('id, name, display_name, description, source_type_id, target_type_id, cardinality, foreign_key_column, status, created_at')
    .eq('user_id', userId)
    .eq('status', 'active');

  // Tier 2c: DataSources (object_type_datasets)
  let dsQuery = supabaseAdmin
    .from('object_type_datasets')
    .select('id, object_type_id, dataset_id, dataset_name, source_service, role, key_column');
  // We'll filter by objectTypeId after we have the OT list

  // Fire all non-instance queries in parallel
  const [otResult, propsResult, ltResult, dsResult] = await Promise.all([
    otQuery,
    propsQuery,
    ltQuery,
    dsQuery,
  ]);

  const objectTypes = otResult.data || [];
  const allProperties = propsResult.data || [];
  const linkTypes = ltResult.data || [];
  const allDataSources = dsResult.data || [];

  // Build OT ID set for scoping
  const otIds = new Set(objectTypes.map(ot => ot.id));

  // Build per-OT sync config map (for filtering properties/links)
  const syncConfigMap = new Map<string, TwinSyncConfig>();
  for (const ot of objectTypes) {
    const cfg = parseTwinSyncConfig(ot.twin_sync_config);
    if (cfg) syncConfigMap.set(ot.id, cfg);
  }

  // Build excluded property IDs set (global across all OTs)
  const excludedPropIds = new Set<string>();
  syncConfigMap.forEach(cfg => {
    for (const id of cfg.excludedPropertyIds) excludedPropIds.add(id);
  });

  // Build excluded link type IDs set
  const excludedLinkTypeIds = new Set<string>();
  syncConfigMap.forEach(cfg => {
    for (const id of cfg.excludedLinkTypeIds) excludedLinkTypeIds.add(id);
  });

  // Filter properties/datasources to relevant OTs
  const properties = allProperties.filter(p => otIds.has(p.object_type_id) && !excludedPropIds.has(p.id));
  const dataSources = allDataSources.filter(ds => otIds.has(ds.object_type_id));

  // Filter link types: both ends must be in scope (if scoped) + not excluded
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
    if (nodes.length >= CFG.MAX_DOWNLOAD_NODES) {
      const isBackbone = ['User', 'ObjectType'].includes(node.label);
      if (!isBackbone) { truncated = true; return false; }
    }
    nodeIdSet.add(node.nodeId);
    nodes.push(node);
    return true;
  }

  // ── Tier 1: User node (synthetic) ──
  addNode({
    nodeId: userId,
    label: 'User',
    labels: ['User'],
    displayName: 'User',
    properties: { id: userId },
  });

  // ── Tier 1: ObjectType nodes ──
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

    // Add dynamic prop_* fields (property schema metadata)
    const otProps = properties.filter(p => p.object_type_id === ot.id && p.enabled);
    props.propertyCount = otProps.length;
    for (const p of otProps) {
      props[`prop_${p.column_name}`] = `${p.display_name} (${p.data_type})${p.role ? ` [${p.role}]` : ''}`;
    }

    // Add dynamic link_* fields (link type metadata)
    const otLinks = filteredLinkTypes.filter(lt => lt.source_type_id === ot.id || lt.target_type_id === ot.id);
    props.linkCount = otLinks.length;
    for (const lt of otLinks) {
      const dir = lt.source_type_id === ot.id ? 'out' : 'in';
      props[`link_${lt.name}`] = `${lt.display_name} (${lt.cardinality}) [${dir}]`;
    }

    resolveCamoColor(props);

    addNode({
      nodeId: ot.id,
      label: 'ObjectType',
      labels: ['ObjectType'],
      displayName: ot.name || 'ObjectType',
      properties: props,
    });
  }

  // ── Tier 2a: Property nodes (extracted) ──
  for (const p of properties) {
    if (!p.enabled) continue;
    addNode({
      nodeId: `prop:${p.object_type_id}:${p.column_name}`,
      label: 'Property',
      labels: ['Property'],
      displayName: p.display_name || p.column_name,
      properties: {
        parentTypeId: p.object_type_id,
        name: p.column_name,
        displayName: p.display_name,
        dataType: p.data_type,
        rawType: p.raw_type,
        role: p.role,
        sortOrder: p.sort_order,
        userId,
      },
    });
  }

  // ── Tier 2b: LinkPattern nodes (extracted from link_types) ──
  for (const lt of filteredLinkTypes) {
    addNode({
      nodeId: `lp:${lt.source_type_id}:${lt.name}`,
      label: 'LinkPattern',
      labels: ['LinkPattern'],
      displayName: lt.display_name || lt.name || 'Link',
      properties: {
        sourceTypeId: lt.source_type_id,
        targetTypeId: lt.target_type_id,
        linkName: lt.name,
        displayName: lt.display_name,
        cardinality: lt.cardinality,
        foreignKeyColumn: lt.foreign_key_column,
        userId,
      },
    });
  }

  // ── Tier 2c: DataSource nodes (extracted from object_type_datasets) ──
  for (const ds of dataSources) {
    addNode({
      nodeId: `ds:${ds.object_type_id}:${ds.dataset_name || ds.dataset_id}`,
      label: 'DataSource',
      labels: ['DataSource'],
      displayName: ds.dataset_name || 'DataSource',
      properties: {
        parentTypeId: ds.object_type_id,
        sourceName: ds.dataset_name,
        sourceService: ds.source_service,
        datasetId: ds.dataset_id,
        role: ds.role,
        keyColumn: ds.key_column,
        userId,
      },
    });
  }

  // ══════════════════════════════════════════════════════════════════
  // TIER 3: Object instances (optional)
  // ══════════════════════════════════════════════════════════════════

  // Map objectId → objectTypeId for building INSTANCE_OF edges later
  const objectTypeMap = new Map<string, string>();

  if (includeInstances && objectTypes.length > 0) {
    // Build excluded column names per OT (from twin_sync_config.excludedPropertyIds)
    const excludedColumnsPerOt = new Map<string, Set<string>>();
    for (const ot of objectTypes) {
      const cfg = syncConfigMap.get(ot.id);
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

    // Fetch instances per ObjectType (top N by name, limited globally)
    let totalInstancesFetched = 0;

    for (const ot of objectTypes) {
      if (totalInstancesFetched >= CFG.MAX_TOTAL_INSTANCES) { truncated = true; break; }

      const remaining = CFG.MAX_TOTAL_INSTANCES - totalInstancesFetched;
      const limit = Math.min(CFG.MAX_INSTANCES_PER_TYPE, remaining);

      // Try objects_resolved first (merged dataset_rows.data + property_overrides)
      let objQuery = supabaseAdmin
        .from('objects_resolved')
        .select('id, name, object_type_id, primary_key, properties, source_refs, confidence')
        .eq('object_type_id', ot.id)
        .eq('user_id', userId)
        .eq('status', 'active')
        .order('name', { ascending: true })
        .limit(limit);

      let { data: objRows, error: objErr } = await objQuery;

      // Fallback to raw objects table if view fails
      if (objErr || !objRows) {
        const fallback = await supabaseAdmin
          .from('objects')
          .select('id, name, object_type_id, primary_key, properties, property_overrides, source_refs, confidence')
          .eq('object_type_id', ot.id)
          .eq('user_id', userId)
          .eq('status', 'active')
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

        // Flatten properties for NVL display (same as Neo4j sync)
        const flatProps: Record<string, any> = {};
        const rawProps = obj.properties || {};
        for (const [k, v] of Object.entries(rawProps)) {
          if (excludedCols?.has(k)) continue;
          if (v !== null && v !== undefined) flatProps[k] = v;
        }

        // Extract geo if present
        const sourceRefs = obj.source_refs;
        if (sourceRefs && typeof sourceRefs === 'object') {
          if (sourceRefs.lat != null) flatProps.lat = sourceRefs.lat;
          if (sourceRefs.lng != null) flatProps.lng = sourceRefs.lng;
          if (sourceRefs.longitude != null) flatProps.lng = sourceRefs.longitude;
          if (sourceRefs.latitude != null) flatProps.lat = sourceRefs.latitude;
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
    // Both endpoints must exist in our node set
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

  // ── RELATES_TO: ObjectType → ObjectType (from link_types) ──
  for (const lt of filteredLinkTypes) {
    // Count actual object_links for this link type
    const linkCountEstimate = 0; // will be enriched later if needed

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
        linkCount: linkCountEstimate,
      },
    });
  }

  // ── PROPERTY_OF: Property → ObjectType ──
  for (const p of properties) {
    if (!p.enabled) continue;
    addEdge({
      edgeId: `e:prop:${p.object_type_id}:${p.column_name}:PROPERTY_OF:${p.object_type_id}`,
      sourceId: `prop:${p.object_type_id}:${p.column_name}`,
      targetId: p.object_type_id,
      relType: 'PROPERTY_OF',
      properties: {},
    });
  }

  // ── LINKS: LinkPattern → ObjectType (source + target) ──
  for (const lt of filteredLinkTypes) {
    const lpId = `lp:${lt.source_type_id}:${lt.name}`;
    addEdge({
      edgeId: `e:${lpId}:LINKS:${lt.source_type_id}`,
      sourceId: lpId,
      targetId: lt.source_type_id,
      relType: 'LINKS',
      properties: { direction: 'source' },
    });
    addEdge({
      edgeId: `e:${lpId}:LINKS:${lt.target_type_id}`,
      sourceId: lpId,
      targetId: lt.target_type_id,
      relType: 'LINKS',
      properties: { direction: 'target' },
    });
  }

  // ── FEEDS: DataSource → ObjectType ──
  for (const ds of dataSources) {
    const dsId = `ds:${ds.object_type_id}:${ds.dataset_name || ds.dataset_id}`;
    addEdge({
      edgeId: `e:${dsId}:FEEDS:${ds.object_type_id}`,
      sourceId: dsId,
      targetId: ds.object_type_id,
      relType: 'FEEDS',
      properties: { role: ds.role, keyColumn: ds.key_column },
    });
  }

  // ── Instance edges (only if instances were fetched) ──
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

    // LINKED_TO: Object → Object (from object_links)
    // Only fetch links where both endpoints are in our downloaded set
    const downloadedObjIds = Array.from(objectTypeMap.keys());

    if (downloadedObjIds.length > 0) {
      // Batch fetch: object_links where source is in our set
      const { data: links } = await supabaseAdmin
        .from('object_links')
        .select('id, source_object_id, target_object_id, link_type_id, properties, confidence')
        .eq('user_id', userId)
        .in('source_object_id', downloadedObjIds);

      if (links) {
        for (const link of links) {
          // Only include if target is also in our downloaded set
          if (!objectTypeMap.has(link.target_object_id)) continue;
          // Respect link type exclusions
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
  // SUMMARY STATS
  // ══════════════════════════════════════════════════════════════════

  const labelCounts: Record<string, number> = {};
  for (const node of nodes) {
    labelCounts[node.label] = (labelCounts[node.label] || 0) + 1;
  }

  const relTypeCounts: Record<string, number> = {};
  for (const edge of edges) {
    relTypeCounts[edge.relType] = (relTypeCounts[edge.relType] || 0) + 1;
  }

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
