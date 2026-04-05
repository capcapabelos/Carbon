// components/workspace/tabs/twin/TwinNodeBrowser.tsx
// Full-screen modal — Left: ontology catalog, Right: NVL graph preview
'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { Node as NvlNode, Relationship as NvlRelationship, HitTargets } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { renderIconByName, BP, resolveColor, createCamoHtmlOverlay } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { getDefaultLabelColor, getRelColor, type TwinGraphNode } from './hooks/useTwinGraph';

/** Convert a BP icon name to an NVL-compatible SVG data URI. */
function bpIconToSvgUri(iconName: string, color = 'white'): string {
  const paths = BP[iconName];
  if (!paths || paths.length === 0) return '';
  const pathsStr = paths.map(d => `<path d="${d}" fill="${color}"/>`).join('');
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${pathsStr}</svg>`)}`;
}
import TwinNodeMenu, { type TwinMenuPosition } from './TwinNodeMenu';
import TwinDetailPanel from './TwinDetailPanel';
import styles from './twinNodeBrowser.module.css';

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

export interface WorkspaceSelection {
  typeIds: string[];       // ObjectType IDs selected
  relationshipIds: string[]; // LinkType IDs selected
}

interface Props {
  userId: string;
  onClose: () => void;
  onAdd: (selection: WorkspaceSelection) => void;
}

// ═══════════════════════════════════════════════════
// SUPABASE-NATIVE HELPERS (v12.0 — no Neo4j)
// ═══════════════════════════════════════════════════

async function fetchObjectTypes(userId: string): Promise<any[]> {
  const res = await fetch(`/api/model?userId=${userId}`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.objectTypes || [];
}

async function fetchLinkTypes(userId: string): Promise<any[]> {
  const res = await fetch(`/api/model?userId=${userId}&scope=all_link_types`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.linkTypes || [];
}

// ═══════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════

export default function TwinNodeBrowser({ userId, onClose, onAdd }: Props) {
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

  // Load catalog from Supabase (native — no Neo4j)
  useEffect(() => {
    (async () => {
      try {
        const [otRecords, ltRecords] = await Promise.all([
          fetchObjectTypes(userId),
          fetchLinkTypes(userId),
        ]);

        setObjectTypes(otRecords.map((r: any) => ({
          id: r.id || '', name: r.name || 'Unknown', pluralName: r.plural_name || '',
          icon: r.icon || 'cube', color: resolveColor(r.color || '#2d72d2'), description: r.description || '',
          totalObjects: r.object_count || 0, propertyCount: r.property_count || 0,
        })));

        setRelationships(ltRecords.map((r: any) => ({
          id: r.id || '', name: r.name || '', displayName: r.display_name || r.name || '',
          sourceTypeId: r.source_type_id || '', targetTypeId: r.target_type_id || '', cardinality: r.cardinality || '',
        })));
      } catch (err) {
        console.error('[TwinNodeBrowser] Load error:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [userId]);

  // Load twin graph for NVL preview (native Supabase via twin-graph)
  useEffect(() => {
    (async () => {
      try {
        // Use the native twin-graph download (schema-level only, no instances)
        const res = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'twin-graph', includeInstances: false }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();

        const nodes: NvlNode[] = (d.nodes || []).map((n: any) => {
          const camoKey = n.properties?.colorPattern;
          const camoHtml = camoKey ? createCamoHtmlOverlay(camoKey, n.displayName || n.label) : undefined;
          return {
            id: n.nodeId,
            caption: n.displayName || n.label,
            color: resolveColor(n.properties?.color) || getDefaultLabelColor(n.label),
            size: 30,
            pinned: false,
            ...(camoHtml ? { html: camoHtml } : {}),
          };
        });

        const rels: NvlRelationship[] = (d.edges || []).map((e: any) => ({
          id: e.edgeId,
          from: e.sourceId,
          to: e.targetId,
          caption: e.properties?.displayName || e.properties?.linkTypeName || e.properties?.name || e.relType,
          color: 'rgba(160, 170, 185, 0.45)',
          width: 1,
        }));

        // Build dataMap + ID mappings from downloaded graph
        const dm = new Map<string, TwinGraphNode>();
        const idMap = new Map<string, string>();
        for (const n of (d.nodes || [])) {
          dm.set(n.nodeId, n);
          if (n.properties?.id) idMap.set(n.properties.id, n.nodeId);
        }
        setDataMap(dm);
        setOtIdToEid(idMap);

        // Build rel ID mapping
        const rMap = new Map<string, string>();
        for (const e of (d.edges || [])) {
          rMap.set(e.edgeId, e.edgeId);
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
    nvlNodes.map(n => {
      const isHighlighted = highlightedNodes.has(n.id);
      if (!anySelected) return { ...n, activated: false };
      if (isHighlighted) return { ...n, activated: true };
      return { ...n, color: '#3a3a42', activated: false };
    }),
  [nvlNodes, highlightedNodes, anySelected]);

  const displayRels = useMemo(() =>
    nvlRels.map(r => {
      if (!anySelected) return r;
      if (highlightedRels.has(r.id)) return { ...r, color: '#2d72d2', width: 1.5 };
      return { ...r, color: 'rgba(60,60,70,0.25)', width: 0.5 };
    }),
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

  // Expand: load Objects for an ObjectType from Supabase
  const handleExpand = useCallback(async (nodeId: string) => {
    const node = dataMap.get(nodeId);
    if (!node || node.label !== 'ObjectType') return;
    const otId = node.properties?.id;
    if (!otId) return;

    // Fetch instances via the native instances action
    const res = await fetch('/api/model/twin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'instances', objectTypeId: otId, page: 1, pageSize: 100 }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const objRecords = data.instances || [];

    if (objRecords.length === 0) return;

    const rawColor = node.properties?.color || getDefaultLabelColor('Object');
    const color = resolveColor(rawColor);
    const camoKey = node.properties?.colorPattern;
    const newNodes: NvlNode[] = objRecords.map((r: any) => {
      const camoHtml = camoKey ? createCamoHtmlOverlay(camoKey, r.name || r.id) : undefined;
      return {
        id: `obj:${r.id}`, caption: r.name || r.id, color, size: 30, pinned: false,
        ...(camoHtml ? { html: camoHtml } : {}),
      };
    });
    const newRels: NvlRelationship[] = objRecords.map((r: any) => ({
      id: `e:obj:${r.id}:INSTANCE_OF:${otId}`, from: `obj:${r.id}`, to: otId, caption: 'instance of', color: 'rgba(160, 170, 185, 0.45)', width: 0.5,
    }));

    // Update dataMap with the same IDs used in NVL nodes
    setDataMap(prev => {
      const next = new Map(prev);
      for (const r of objRecords) {
        const nid = `obj:${r.id}`;
        next.set(nid, { nodeId: nid, label: 'Object', labels: ['Object'], displayName: r.name || r.id, properties: { id: r.id, objectTypeId: otId } });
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

    // Remove Object nodes belonging to this ObjectType
    setNvlNodes(prev => prev.filter(n => {
      const d = dataMap.get(n.id);
      return !d || d.label !== 'Object' || d.properties?.objectTypeId !== otId;
    }));
    setNvlRels(prev => prev.filter(r => {
      const fromD = dataMap.get(r.from);
      return !fromD || fromD.label !== 'Object' || fromD.properties?.objectTypeId !== otId;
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
    if (!node || node.label !== 'ObjectType') return false;
    if (expanded.has(nodeId)) return false; // already expanded
    return true; // always allow expand attempt — fetch will return empty if no instances
  }, [dataMap, expanded]);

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
                          isExpandable={isExpandable(ctx.nodeId)} isCollapsible={expanded.has(ctx.nodeId)} neighborCount={neighborCount(ctx.nodeId)}
                          onToggleSelect={dataMap.get(ctx.nodeId)?.label === 'ObjectType' ? handleToggleSelectFromCanvas : undefined}
                          isSelected={isNodeSelected(ctx.nodeId)}
                        />
                      )}
                      {/* Inspect detail panel */}
                      <TwinDetailPanel nodeId={selected} dataMap={dataMap} onClose={() => setSelected(null)} />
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
            <button
              className={styles.addBtn}
              disabled={totalSelected === 0}
              onClick={() => {
                onAdd({
                  typeIds: [...selectedTypes],
                  relationshipIds: [...selectedRels],
                });
              }}
            >
              Add to Workspace
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

