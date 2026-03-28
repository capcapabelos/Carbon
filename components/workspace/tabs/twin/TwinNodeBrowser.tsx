// components/workspace/tabs/twin/TwinNodeBrowser.tsx
// Full-screen modal — Left: ontology catalog from Neo4j, Right: NVL graph preview
'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { Node as NvlNode, Relationship as NvlRelationship, HitTargets } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { getDefaultLabelColor, getRelColor, type TwinGraphNode } from './hooks/useTwinGraph';
import TwinNodeMenu, { type TwinMenuPosition } from './TwinNodeMenu';
import styles from './twinNodeBrowser.module.css';
import twinStyles from './twin.module.css';

// ═══════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════

interface TwinObjectType {
  id: string;
  name: string;
  pluralName: string;
  icon: string;
  color: string;
  description: string;
  totalObjects: number;
  propertyCount: number;
}

interface TwinRelationship {
  id: string;
  name: string;
  displayName: string;
  sourceTypeId: string;
  targetTypeId: string;
  cardinality: string;
}

interface Props {
  userId: string;
  onClose: () => void;
}

// ═══════════════════════════════════════════════════
// NEO4J QUERY HELPER
// ═══════════════════════════════════════════════════

async function cypherQuery(query: string, params?: Record<string, any>): Promise<any[]> {
  const res = await fetch('/api/model/twin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'cypher-query', query, params }),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return data.records || data.rows || [];
}

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function TwinNodeBrowser({ userId, onClose }: Props) {
  const [objectTypes, setObjectTypes] = useState<TwinObjectType[]>([]);
  const [relationships, setRelationships] = useState<TwinRelationship[]>([]);
  const [loading, setLoading] = useState(true);

  // NVL graph data
  const [nvlNodes, setNvlNodes] = useState<NvlNode[]>([]);
  const [nvlRels, setNvlRels] = useState<NvlRelationship[]>([]);
  const [graphLoading, setGraphLoading] = useState(true);

  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(new Set());
  const [selectedRels, setSelectedRels] = useState<Set<string>>(new Set());

  // NVL interaction state
  const nvlRef = useRef<NVLClass>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [ctx, setCtx] = useState<{ nodeId: string; position: TwinMenuPosition } | null>(null);
  const [dataMap, setDataMap] = useState<Map<string, TwinGraphNode>>(new Map());
  // Mapping: ObjectType.id → NVL elementId (for left panel → canvas sync)
  const [otIdToEid, setOtIdToEid] = useState<Map<string, string>>(new Map());
  const [relIdToEid, setRelIdToEid] = useState<Map<string, string>>(new Map());

  // Load catalog from Neo4j
  useEffect(() => {
    (async () => {
      try {
        const [otRecords, relRecords] = await Promise.all([
          cypherQuery(`
            MATCH (ot:ObjectType {userId: $userId})
            RETURN ot.id AS id, ot.name AS name, ot.pluralName AS pluralName,
                   ot.icon AS icon, ot.color AS color, ot.description AS description,
                   ot.totalObjects AS totalObjects, ot.propertyCount AS propertyCount
            ORDER BY ot.name
          `, { userId }),
          cypherQuery(`
            MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
            RETURN r.id AS id, r.name AS name, r.displayName AS displayName,
                   a.id AS sourceTypeId, b.id AS targetTypeId, r.cardinality AS cardinality
            ORDER BY r.name
          `, { userId }),
        ]);

        setObjectTypes(otRecords.map((r: any) => ({
          id: r.id || '', name: r.name || 'Unknown', pluralName: r.pluralName || '',
          icon: r.icon || 'cube', color: r.color || '#2d72d2', description: r.description || '',
          totalObjects: parseInt(r.totalObjects, 10) || 0, propertyCount: parseInt(r.propertyCount, 10) || 0,
        })));

        setRelationships(relRecords.map((r: any) => ({
          id: r.id || '', name: r.name || '', displayName: r.displayName || r.name || '',
          sourceTypeId: r.sourceTypeId || '', targetTypeId: r.targetTypeId || '', cardinality: r.cardinality || '',
        })));
      } catch (err) {
        console.error('[TwinNodeBrowser] Neo4j load error:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [userId]);

  // Load full twin graph for NVL preview
  useEffect(() => {
    (async () => {
      try {
        // Schema-level only: ObjectTypes + User + OWNS + RELATES_TO
        const [nodeRecords, edgeRecords] = await Promise.all([
          cypherQuery(`
            MATCH (ot:ObjectType {userId: $userId})
            WITH collect(ot) AS types
            OPTIONAL MATCH (u:User {id: $userId})
            WITH types, collect(u) AS users
            UNWIND (types + users) AS n
            RETURN elementId(n) AS eid, n.id AS id, n.name AS name,
                   labels(n)[0] AS label, n.icon AS icon, n.color AS color,
                   n.totalObjects AS totalObjects
          `),
          cypherQuery(`
            MATCH (u:User {id: $userId})-[r:OWNS]->(ot:ObjectType {userId: $userId})
            RETURN elementId(r) AS eid, elementId(u) AS fromEid, elementId(ot) AS toEid,
                   type(r) AS relType, r.displayName AS displayName
            UNION
            MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
            RETURN elementId(r) AS eid, elementId(a) AS fromEid, elementId(b) AS toEid,
                   type(r) AS relType, r.displayName AS displayName
          `),
        ]);

        const nodes: NvlNode[] = nodeRecords.map((r: any) => ({
          id: r.eid,
          caption: r.name || r.label,
          color: r.color || getDefaultLabelColor(r.label),
          size: r.label === 'ObjectType' ? 40 : 30,
          pinned: false,
        }));

        const rels: NvlRelationship[] = edgeRecords.map((r: any) => ({
          id: r.eid,
          from: r.fromEid,
          to: r.toEid,
          caption: r.displayName || r.relType,
          color: getRelColor(r.relType),
          width: r.relType === 'RELATES_TO' ? 1.5 : 0.8,
        }));

        // Build dataMap + ID mappings
        const dm = new Map<string, TwinGraphNode>();
        const idMap = new Map<string, string>();
        for (const r of nodeRecords) {
          dm.set(r.eid, {
            nodeId: r.eid, label: r.label, labels: [r.label],
            displayName: r.name || r.label,
            properties: { id: r.id, icon: r.icon, color: r.color, totalObjects: r.totalObjects },
          });
          if (r.id) idMap.set(r.id, r.eid);
        }
        setDataMap(dm);
        setOtIdToEid(idMap);

        // Build rel ID mapping (RELATES_TO r.id → elementId)
        const rMap = new Map<string, string>();
        for (const r of edgeRecords) {
          if (r.relType === 'RELATES_TO') {
            // Match by finding the corresponding relationship from the catalog query
            // The rel catalog uses r.id property, the edge query uses elementId
            rMap.set(r.eid, r.eid); // We'll match by source+target below
          }
        }
        setRelIdToEid(rMap);

        setNvlNodes(nodes);
        setNvlRels(rels);
      } catch {
        // Non-fatal — graph preview is supplementary
      } finally {
        setGraphLoading(false);
      }
    })();
  }, []);

  const toggleType = useCallback((id: string) => {
    setSelectedTypes(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);

  const toggleRel = useCallback((id: string) => {
    setSelectedRels(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedTypes(new Set(objectTypes.map(ot => ot.id)));
    setSelectedRels(new Set(relationships.map(r => r.id)));
  }, [objectTypes, relationships]);

  const clearAll = useCallback(() => { setSelectedTypes(new Set()); setSelectedRels(new Set()); }, []);

  const totalSelected = selectedTypes.size + selectedRels.size;

  const typeMap = useMemo(() => {
    const m = new Map<string, TwinObjectType>();
    for (const ot of objectTypes) m.set(ot.id, ot);
    return m;
  }, [objectTypes]);

  const handleBackdropClick = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  }, [onClose]);

  // NVL config
  // ── Derive display nodes/rels with selection highlighting ──
  // When an ObjectType is selected, its direct neighbors (User, Objects, connected types) are also highlighted
  const { highlightedNodes, highlightedRels } = useMemo(() => {
    const hNodes = new Set<string>();
    const hRels = new Set<string>();

    // Map selected ObjectType IDs to NVL element IDs
    for (const otId of selectedTypes) {
      const eid = otIdToEid.get(otId);
      if (eid) hNodes.add(eid);
    }

    // For each selected node, also highlight all direct neighbors + connecting edges
    for (const eid of [...hNodes]) {
      for (const r of nvlRels) {
        if (r.from === eid || r.to === eid) {
          hRels.add(r.id);
          hNodes.add(r.from);
          hNodes.add(r.to);
        }
      }
    }

    // Also highlight explicitly selected relationships from the left panel
    for (const relId of selectedRels) {
      const rel = relationships.find(r => r.id === relId);
      if (!rel) continue;
      const sourceEid = otIdToEid.get(rel.sourceTypeId);
      const targetEid = otIdToEid.get(rel.targetTypeId);
      if (!sourceEid || !targetEid) continue;
      for (const e of nvlRels) {
        if (e.from === sourceEid && e.to === targetEid) {
          hRels.add(e.id);
          hNodes.add(sourceEid);
          hNodes.add(targetEid);
        }
      }
    }

    return { highlightedNodes: hNodes, highlightedRels: hRels };
  }, [selectedTypes, selectedRels, otIdToEid, nvlRels, relationships]);

  const anySelected = selectedTypes.size > 0 || selectedRels.size > 0;

  const displayNodes = useMemo(() =>
    nvlNodes.map(n => ({
      ...n,
      selected: highlightedNodes.has(n.id),
      ...(anySelected && !highlightedNodes.has(n.id) ? { color: '#3a3a42', size: (n.size || 30) * 0.7 } : {}),
    })),
  [nvlNodes, highlightedNodes, anySelected]);

  const displayRels = useMemo(() =>
    nvlRels.map(r => ({
      ...r,
      ...(anySelected && !highlightedRels.has(r.id)
        ? { color: 'rgba(60,60,70,0.3)', width: 0.3 }
        : {}),
      ...(highlightedRels.has(r.id) ? { color: '#2d72d2', width: 2 } : {}),
    })),
  [nvlRels, highlightedRels, anySelected]);

  const nvlOptions = useMemo(() => ({
    initialZoom: 0.8, minZoom: 0.05, maxZoom: 4,
    renderer: 'canvas' as const,
    allowDynamicMinZoom: true, disableTelemetry: true,
  }), []);

  const nvlCallbacks = useMemo(() => ({
    onLayoutDone: () => {},
    onError: (e: any) => console.error('[NVL Preview]', e),
  }), []);

  // Expand: load Objects for an ObjectType from Neo4j and add to canvas
  const handleExpand = useCallback(async (nodeId: string) => {
    const node = dataMap.get(nodeId);
    if (!node || node.label !== 'ObjectType') return;
    const otId = node.properties?.id;
    if (!otId) return;

    const [objRecords, linkRecords] = await Promise.all([
      cypherQuery(`
        MATCH (o:Object {objectTypeId: $otId, userId: $userId})
        RETURN elementId(o) AS eid, o.id AS id, o.name AS name
        LIMIT 100
      `, { otId }),
      cypherQuery(`
        MATCH (o:Object {objectTypeId: $otId, userId: $userId})
        MATCH (o)-[r:INSTANCE_OF]->(ot:ObjectType {id: $otId})
        RETURN elementId(r) AS eid, elementId(o) AS fromEid, elementId(ot) AS toEid
        LIMIT 100
      `, { otId }),
    ]);

    if (objRecords.length === 0) return;

    const color = node.properties?.color || getDefaultLabelColor('Object');
    const newNodes: NvlNode[] = objRecords.map((r: any) => ({
      id: r.eid, caption: r.name || r.id, color, size: 18, pinned: false,
    }));
    const newRels: NvlRelationship[] = linkRecords.map((r: any) => ({
      id: r.eid, from: r.fromEid, to: r.toEid, color: getRelColor('INSTANCE_OF'), width: 0.5,
    }));

    // Update dataMap
    setDataMap(prev => {
      const next = new Map(prev);
      for (const r of objRecords) {
        next.set(r.eid, { nodeId: r.eid, label: 'Object', labels: ['Object'], displayName: r.name || r.id, properties: { id: r.id } });
      }
      return next;
    });

    setNvlNodes(prev => [...prev, ...newNodes]);
    setNvlRels(prev => [...prev, ...newRels]);
    setExpanded(prev => new Set(prev).add(nodeId));
  }, [dataMap]);

  // Collapse: remove Objects that were added by expand
  const handleCollapse = useCallback((nodeId: string) => {
    const node = dataMap.get(nodeId);
    if (!node) return;
    const otId = node.properties?.id;

    // Remove Object nodes that belong to this type
    const toRemove = new Set<string>();
    dataMap.forEach((n, eid) => {
      if (n.label === 'Object' && n.properties?.objectTypeId === otId) toRemove.add(eid);
    });

    // Simpler: just remove all nodes added from this expand via NVL
    setNvlNodes(prev => prev.filter(n => {
      const d = dataMap.get(n.id);
      return !d || d.label !== 'Object';
    }));
    setNvlRels(prev => prev.filter(r => {
      const fromD = dataMap.get(r.from);
      const toD = dataMap.get(r.to);
      return (!fromD || fromD.label !== 'Object') && (!toD || toD.label !== 'Object');
    }));

    setExpanded(prev => { const n = new Set(prev); n.delete(nodeId); return n; });
  }, [dataMap]);

  // Neighbor count for context menu
  const neighborCount = useCallback((nodeId: string): number => {
    const node = dataMap.get(nodeId);
    if (!node || node.label !== 'ObjectType') return 0;
    return node.properties?.totalObjects || 0;
  }, [dataMap]);

  const isExpandable = useCallback((nodeId: string): boolean => {
    const node = dataMap.get(nodeId);
    return !!node && node.label === 'ObjectType' && (node.properties?.totalObjects || 0) > 0;
  }, [dataMap]);

  // Toggle select from NVL context menu → syncs with left panel
  const handleToggleSelectFromCanvas = useCallback((eid: string) => {
    const node = dataMap.get(eid);
    if (!node) return;
    const otId = node.properties?.id;
    if (!otId) return;

    if (node.label === 'ObjectType') {
      setSelectedTypes(prev => {
        const next = new Set(prev);
        if (next.has(otId)) next.delete(otId); else next.add(otId);
        return next;
      });
    }
  }, [dataMap]);

  const isNodeSelected = useCallback((eid: string): boolean => {
    const node = dataMap.get(eid);
    if (!node) return false;
    const otId = node.properties?.id;
    return !!otId && selectedTypes.has(otId);
  }, [dataMap, selectedTypes]);

  const handlePin = useCallback((id: string) => { nvlRef.current?.pinNode(id); setPinned(p => new Set(p).add(id)); }, []);
  const handleUnpin = useCallback((id: string) => { nvlRef.current?.unPinNode([id]); setPinned(p => { const n = new Set(p); n.delete(id); return n; }); }, []);
  const handleFitTo = useCallback((ids: string[]) => nvlRef.current?.fit(ids), []);
  const handleDismiss = useCallback((ids: string[]) => nvlRef.current?.removeNodesWithIds(ids), []);
  const handleSelectRelated = useCallback((ids: string[]) => nvlRef.current?.addAndUpdateElementsInGraph(ids.map(id => ({ id, selected: true })), []), []);

  const mouseCallbacks: MouseEventCallbacks = useMemo(() => ({
    onNodeClick: (n: NvlNode) => { setSelected(n.id); setCtx(null); },
    onCanvasClick: () => { setSelected(null); setCtx(null); },
    onNodeDoubleClick: (n: NvlNode) => {
      const nb = nvlRels.filter(r => r.from === n.id || r.to === n.id).map(r => r.from === n.id ? r.to : r.from);
      nvlRef.current?.fit([n.id, ...nb]);
    },
    onNodeRightClick: (n: NvlNode, _: HitTargets, e: MouseEvent) => {
      e.preventDefault();
      setCtx({ nodeId: n.id, position: { x: e.clientX, y: e.clientY } });
    },
    onCanvasRightClick: () => setCtx(null),
    onDrag: (ns: NvlNode[]) => setPinned(p => { const x = new Set(p); for (const n of ns) x.add(n.id); return x; }),
    onPan: true,
    onZoom: () => {},
    onMultiSelect: true,
  }), [nvlRels]);

  return (
    <div className={styles.backdrop} onClick={handleBackdropClick}>
      <div className={styles.modal}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            {renderIconByName('send-to-graph', 20, '#2d72d2')}
            <span className={styles.headerTitle}>Add to Workspace</span>
          </div>
          <button className={styles.closeBtn} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className={styles.body}>
          {loading ? (
            <div className={styles.loadingState}>
              <div className={styles.spinner} />
              <span>Reading twin graph...</span>
            </div>
          ) : objectTypes.length === 0 ? (
            <div className={styles.loadingState}>
              {renderIconByName('graph', 36, 'var(--ws-text-tertiary, #8b949e)')}
              <span style={{ fontSize: 14, fontWeight: 500 }}>Your twin is empty</span>
              <span>Pull object types from the Model Manager first</span>
            </div>
          ) : (
            <>
              {/* Left panel — catalog */}
              <div className={styles.leftPanel}>
                <div className={styles.panelHeader}>
                  <span className={styles.panelTitle}>Twin Graph</span>
                  <div className={styles.panelActions}>
                    <button className={styles.panelBtn} onClick={selectAll}>Select all</button>
                    {totalSelected > 0 && <button className={styles.panelBtn} onClick={clearAll}>Clear</button>}
                  </div>
                </div>

                <div className={styles.panelBody}>
                  {/* Object Types */}
                  <div className={styles.section}>
                    <div className={styles.sectionLabel}>
                      {renderIconByName('cube', 13, 'var(--ws-text-tertiary)')}
                      Object Types
                      <span className={styles.sectionCount}>{objectTypes.length}</span>
                    </div>
                    {objectTypes.map(ot => (
                      <button
                        key={ot.id}
                        className={`${styles.item} ${selectedTypes.has(ot.id) ? styles.itemSelected : ''}`}
                        onClick={() => toggleType(ot.id)}
                      >
                        <div className={styles.itemCheck}>
                          {selectedTypes.has(ot.id) && (
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="#2d72d2">
                              <path d="M13.78 4.22a.75.75 0 010 1.06l-7.25 7.25a.75.75 0 01-1.06 0L2.22 9.28a.75.75 0 011.06-1.06L6 10.94l6.72-6.72a.75.75 0 011.06 0z" />
                            </svg>
                          )}
                        </div>
                        <div className={styles.itemDot} style={{ background: ot.color }}>
                          {renderIconByName(ot.icon || 'cube', 12, '#fff')}
                        </div>
                        <div className={styles.itemInfo}>
                          <span className={styles.itemName}>{ot.name}</span>
                          <span className={styles.itemMeta}>
                            {ot.totalObjects.toLocaleString()} objects · {ot.propertyCount} props
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>

                  {/* Relationships */}
                  {relationships.length > 0 && (
                    <div className={styles.section}>
                      <div className={styles.sectionLabel}>
                        {renderIconByName('new-link', 13, 'var(--ws-text-tertiary)')}
                        Relationships
                        <span className={styles.sectionCount}>{relationships.length}</span>
                      </div>
                      {relationships.map(rel => {
                        const source = typeMap.get(rel.sourceTypeId);
                        const target = typeMap.get(rel.targetTypeId);
                        return (
                          <button
                            key={rel.id}
                            className={`${styles.item} ${selectedRels.has(rel.id) ? styles.itemSelected : ''}`}
                            onClick={() => toggleRel(rel.id)}
                          >
                            <div className={styles.itemCheck}>
                              {selectedRels.has(rel.id) && (
                                <svg width="12" height="12" viewBox="0 0 16 16" fill="#2d72d2">
                                  <path d="M13.78 4.22a.75.75 0 010 1.06l-7.25 7.25a.75.75 0 01-1.06 0L2.22 9.28a.75.75 0 011.06-1.06L6 10.94l6.72-6.72a.75.75 0 011.06 0z" />
                                </svg>
                              )}
                            </div>
                            <div className={styles.itemLinkLine}>
                              <span className={styles.itemLinkDot} style={{ background: source?.color || '#8b949e' }} />
                              <span className={styles.itemLinkEdge} />
                              <span className={styles.itemLinkDot} style={{ background: target?.color || '#8b949e' }} />
                            </div>
                            <div className={styles.itemInfo}>
                              <span className={styles.itemName}>{rel.displayName || rel.name}</span>
                              <span className={styles.itemMeta}>
                                {source?.name || '?'} → {target?.name || '?'}
                                {rel.cardinality && <span className={styles.cardinalityBadge}>{rel.cardinality}</span>}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right panel — NVL graph preview */}
              <div className={styles.rightPanel}>
                <div className={styles.panelHeader}>
                  <span className={styles.panelTitle}>Graph Preview</span>
                  <span className={styles.panelSub}>
                    {nvlNodes.length} nodes · {nvlRels.length} edges
                  </span>
                </div>
                <div className={styles.schemaCanvas}>
                  {graphLoading ? (
                    <div className={styles.graphLoading}>
                      <div className={styles.spinner} />
                      <span>Loading graph...</span>
                    </div>
                  ) : nvlNodes.length === 0 ? (
                    <div className={styles.graphLoading}>
                      {renderIconByName('graph', 32, 'var(--ws-text-tertiary)')}
                      <span>No graph data</span>
                    </div>
                  ) : (
                    <>
                      <InteractiveNvlWrapper
                        ref={nvlRef}
                        nodes={displayNodes}
                        rels={displayRels}
                        layout="forceDirected"
                        nvlOptions={nvlOptions}
                        nvlCallbacks={nvlCallbacks}
                        mouseEventCallbacks={mouseCallbacks}
                      />
                      {ctx && (
                        <TwinNodeMenu
                          nodeId={ctx.nodeId} position={ctx.position} dataMap={dataMap} allRelationships={nvlRels}
                          onClose={() => setCtx(null)} onInspect={setSelected}
                          onExpand={handleExpand} onCollapse={handleCollapse}
                          onSelectRelated={handleSelectRelated} onDismissNodes={handleDismiss}
                          onFitToNodes={handleFitTo} onPinNode={handlePin} onUnpinNode={handleUnpin}
                          isPinned={pinned.has(ctx.nodeId)} isExpanded={expanded.has(ctx.nodeId)}
                          isExpandable={isExpandable(ctx.nodeId)} neighborCount={neighborCount(ctx.nodeId)}
                          onToggleSelect={dataMap.get(ctx.nodeId)?.label === 'ObjectType' ? handleToggleSelectFromCanvas : undefined}
                          isSelected={isNodeSelected(ctx.nodeId)}
                        />
                      )}
                      {/* Inspect detail panel */}
                      <PreviewDetailPanel nodeId={selected} dataMap={dataMap} allRels={nvlRels} onClose={() => setSelected(null)} />
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className={styles.footer}>
          <span className={styles.footerHint}>
            {totalSelected > 0
              ? `${selectedTypes.size} type${selectedTypes.size !== 1 ? 's' : ''}, ${selectedRels.size} relationship${selectedRels.size !== 1 ? 's' : ''} selected`
              : 'Select items from your twin to add to the workspace'}
          </span>
          <div className={styles.footerActions}>
            <button className={styles.cancelBtn} onClick={onClose}>Cancel</button>
            <button className={styles.addBtn} disabled={totalSelected === 0}>
              Add to Workspace
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════
// DETAIL PANEL — embedded in preview canvas
// Uses twin.module.css styles (same as TwinTab's DetailPanel)
// ═══════════════════════════════════════════════════

function PreviewDetailPanel({ nodeId, dataMap, allRels, onClose }: {
  nodeId: string | null;
  dataMap: Map<string, TwinGraphNode>;
  allRels: NvlRelationship[];
  onClose: () => void;
}) {
  const [openProps, setOpenProps] = useState<Set<string>>(new Set());
  const [neoRels, setNeoRels] = useState<{ direction: string; type: string; targetName: string; color: string }[]>([]);

  // Fetch ALL relationships from Neo4j (not just visible ones)
  useEffect(() => {
    if (!nodeId) { setNeoRels([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const records = await cypherQuery(`
          MATCH (n)-[r]-(other)
          WHERE elementId(n) = $eid
          RETURN type(r) AS relType,
                 CASE WHEN startNode(r) = n THEN '→' ELSE '←' END AS direction,
                 coalesce(other.name, labels(other)[0]) AS targetName
        `, { eid: nodeId });
        if (cancelled) return;
        setNeoRels(records.map((r: any) => ({
          direction: r.direction || '→',
          type: r.relType || 'UNKNOWN',
          targetName: r.targetName || '?',
          color: getRelColor(r.relType || ''),
        })));
      } catch {
        if (!cancelled) setNeoRels([]);
      }
    })();
    return () => { cancelled = true; };
  }, [nodeId]);

  if (!nodeId) return null;
  const raw = dataMap.get(nodeId);
  if (!raw) return null;

  const { displayName, label, labels, properties } = raw;
  const color = getDefaultLabelColor(label);

  const allP = Object.entries(properties || {}).filter(
    ([k, v]) => !k.startsWith('_') && k !== 'userId' && v !== null && v !== undefined
  );
  const simple: [string, any][] = [];
  const complex: [string, any][] = [];
  for (const [k, v] of allP) {
    (typeof v === 'object' || (typeof v === 'string' && (v.length > 120 || v.startsWith('{'))) ? complex : simple).push([k, v]);
  }

  const fmt = (v: any) => {
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(4);
    if (typeof v === 'object') try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    return String(v);
  };
  const preview = (v: any) => {
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return s.length > 60 ? s.slice(0, 57) + '…' : s;
  };
  const toggle = (k: string) => setOpenProps(p => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });

  return (
    <div className={twinStyles.detailPanel}>
      <div className={twinStyles.detailHeader}>
        <div className={twinStyles.detailDot} style={{ backgroundColor: color }} />
        <div className={twinStyles.detailTitle}>{displayName}</div>
        <span className={twinStyles.detailLabel} style={{ backgroundColor: `${color}20`, color, border: `1px solid ${color}40` }}>:{label}</span>
        <button className={twinStyles.detailClose} onClick={onClose}>×</button>
      </div>
      <div className={twinStyles.detailBody}>
        {labels?.length > 1 && (
          <div className={twinStyles.detailSection}>
            <div className={twinStyles.detailSectionTitle}>Labels</div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {labels.map(l => (
                <span key={l} className={twinStyles.detailLabel} style={{ backgroundColor: `${getDefaultLabelColor(l)}18`, color: getDefaultLabelColor(l), border: `1px solid ${getDefaultLabelColor(l)}30` }}>:{l}</span>
              ))}
            </div>
          </div>
        )}
        {simple.length > 0 && (
          <div className={twinStyles.detailSection}>
            <div className={twinStyles.detailSectionTitle}>Properties ({allP.length})</div>
            {simple.map(([k, v]) => (
              <div className={twinStyles.detailPropRow} key={k}>
                <span className={twinStyles.detailPropKey}>{k}</span>
                <span className={typeof v === 'number' ? twinStyles.detailPropValueNum : twinStyles.detailPropValue}>{fmt(v)}</span>
              </div>
            ))}
          </div>
        )}
        {complex.length > 0 && (
          <div className={twinStyles.detailSection}>
            <div className={twinStyles.detailSectionTitle}>Data ({complex.length})</div>
            {complex.map(([k, v]) => {
              const isOpen = openProps.has(k);
              return (
                <div key={k} className={twinStyles.detailComplexProp}>
                  <button className={twinStyles.detailComplexHeader} onClick={() => toggle(k)}>
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s', flexShrink: 0 }}><path d="M3 1l4 4-4 4" /></svg>
                    <span className={twinStyles.detailPropKey}>{k}</span>
                    {!isOpen && <span className={twinStyles.detailComplexPreview}>{preview(v)}</span>}
                  </button>
                  {isOpen && <pre className={twinStyles.detailComplexBody}>{fmt(v)}</pre>}
                </div>
              );
            })}
          </div>
        )}
        {neoRels.length > 0 && (
          <div className={twinStyles.detailSection}>
            <div className={twinStyles.detailSectionTitle}>Relationships ({neoRels.length})</div>
            {neoRels.map((r, i) => (
              <div className={twinStyles.detailEdge} key={i}>
                <span className={twinStyles.detailEdgeDirection}>{r.direction}</span>
                <span className={twinStyles.detailEdgeType} style={{ backgroundColor: `${r.color}18`, color: r.color, border: `1px solid ${r.color}30` }}>{r.type}</span>
                <span className={twinStyles.detailEdgeTarget}>{r.targetName}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
