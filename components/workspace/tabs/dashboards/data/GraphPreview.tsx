// components/workspace/tabs/dashboards/data/GraphPreview.tsx — v3.0
/**
 * Graph Preview — Embeds the real Twin NVL renderer for dashboard Data tab.
 *
 * v3.0: Fixes
 *   - Node/edge counts read from useTwinGraph meta (not previewSource.meta)
 *   - Dark/light mode responsive (no hardcoded bg)
 *   - Node click → properties panel (same format as Twin: properties + relationships)
 *   - Proper NVL mouse callbacks for node selection
 *
 * Reuses the actual Twin stack:
 *   - InteractiveNvlWrapper from @neo4j-nvl/react
 *   - useTwinGraph hook → POST /api/model/twin { action: 'twin-graph' }
 *     Auth is handled by Clerk on the server — userId comes from the token.
 *   - Same PASTEL colors, same force-directed layout
 */

'use client';

import React, { useRef, useMemo, useState, useCallback, useEffect } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useTwinGraph, getDefaultLabelColor } from '../../twin/hooks/useTwinGraph';
import { useTwinViewConfig } from '../../twin/hooks/useTwinViewConfig';
import TwinNodeMenu from '../../twin/TwinNodeMenu';
import type { TwinGraphNode, TwinGraphEdge } from '../../twin/hooks/useTwinGraph';
import type { AttachedSource } from './DataSourcePanel';

// ============================================================================
// DISMISS WARNING KEY
// ============================================================================
const DISMISS_WARN_KEY = 'dashboard_dismiss_warn_hidden';

// ============================================================================
// COMPONENT
// ============================================================================

interface Props {
  activeSources: AttachedSource[];
  userId: string;
  dismissedNodeIds?: string[];
  onDismissNode?: (nodeId: string) => void;
  onUntoggleSource?: (sourceId: string) => void;  // called when dismissing a checkbox-source node
}

export default function GraphPreview({ activeSources, userId, dismissedNodeIds = [], onDismissNode, onUntoggleSource }: Props) {
  const { darkMode } = useDarkMode();
  const nvlRef = useRef<NVLClass>(null);
  const { config, loaded } = useTwinViewConfig(userId);

  // Gate: don't init useTwinGraph until config is loaded (same as TwinTab)
  if (!loaded) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--ws-text-tertiary)', fontSize: 13, background: darkMode ? '#1a1a1e' : '#f8f9fa' }}>
        <svg width="18" height="18" viewBox="0 0 18 18" style={{ animation: 'gpSpin 0.7s linear infinite' }}>
          <circle cx="9" cy="9" r="7" fill="none" stroke={darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)'} strokeWidth="2" />
          <circle cx="9" cy="9" r="7" fill="none" stroke="#c82d2d" strokeWidth="2" strokeDasharray="11 33" strokeLinecap="round" />
        </svg>
        Loading config…
        <style>{`@keyframes gpSpin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return <GraphPreviewInner activeSources={activeSources} userId={userId} config={config} darkMode={darkMode} dismissedNodeIds={dismissedNodeIds} onDismissNode={onDismissNode} onUntoggleSource={onUntoggleSource} />;
}

/** Inner component — only mounts after config is loaded, safe to call useTwinGraph */
function GraphPreviewInner({ activeSources, userId, config, darkMode, dismissedNodeIds = [], onDismissNode, onUntoggleSource }: Props & { config: any; darkMode: boolean }) {
  const nvlRef = useRef<NVLClass>(null);

  // Real twin graph data — safe to call, config is guaranteed loaded
  const graph = useTwinGraph({
    userId,
    isDark: darkMode,
    initialConfig: config,
  });

  const {
    visibleNodes: allVisibleNodes, visibleRels, rawEdges, dataMap, edgeDataMap, meta,
    isLoading, error, setShowCaptions,
  } = graph;

  // ── Collapsed nodes — default is expanded, collapse hides neighbors ──
  const [collapsedNodes, setCollapsedNodes] = useState<Set<string>>(new Set());

  // ── Scoped filtering: map active sources to twin nodes + edges ──
  // Strategy per type:
  //   object_type  → ObjectType node + its Object instances
  //   objects      → specific Object node + 1-hop neighbors
  //   link_type    → find EDGES by linkTypeName, collect both endpoints
  //   twin_graph   → everything
  // Multiple selections accumulate. Edges shown between any pair of visible nodes.

  const { scopedNodes, scopedEdges } = useMemo(() => {
    const nodeIds = new Set<string>();
    const edgeIds = new Set<string>();

    if (activeSources.length === 0 || dataMap.size === 0) {
      return { scopedNodes: [], scopedEdges: [] };
    }

    // Twin graph → show everything
    if (activeSources.some(s => s.type === 'twin_graph')) {
      return {
        scopedNodes: allVisibleNodes,
        scopedEdges: visibleRels,
      };
    }

    // Helper: find a twin nodeId by matching various fields
    const findNodeId = (label: string, id?: string, name?: string): string | null => {
      if (id && dataMap.has(id)) { const n = dataMap.get(id)!; if (n.label === label) return id; }
      for (const [nid, node] of dataMap) {
        if (node.label !== label) continue;
        if (id && (node.properties?.id === id || node.nodeId === id)) return nid;
        if (name && (node.properties?.name === name || node.displayName === name)) return nid;
      }
      return null;
    };

    // Helper: find all Object instances of a given objectTypeId
    const findInstances = (typeId: string): string[] => {
      const ids: string[] = [];
      for (const [nid, node] of dataMap) {
        if (node.label === 'Object' && node.properties?.objectTypeId === typeId) ids.push(nid);
      }
      return ids;
    };

    // Process each active source
    for (const src of activeSources) {

      // ── OBJECT TYPE: show type node + its instances ──
      if (src.type === 'object_type') {
        const typeNodeId = findNodeId('ObjectType', src.id, src.name);
        if (typeNodeId) {
          nodeIds.add(typeNodeId);
          const typeRealId = dataMap.get(typeNodeId)?.properties?.id || src.id;
          for (const instId of findInstances(typeRealId)) nodeIds.add(instId);
        }
      }

      // ── OBJECT: show the object + its 1-hop neighbors ──
      else if (src.type === 'objects') {
        // Try obj:UUID format first, then direct
        const candidates = [`obj:${src.id}`, src.id];
        let found = false;
        for (const cid of candidates) {
          if (dataMap.has(cid)) { nodeIds.add(cid); found = true; break; }
        }
        if (!found) {
          // Search by name
          for (const [nid, node] of dataMap) {
            if (node.label === 'Object' && (node.properties?.id === src.id || node.displayName === src.name)) {
              nodeIds.add(nid); found = true; break;
            }
          }
        }
        // Add 1-hop neighbors
        if (found) {
          const objId = candidates.find(c => nodeIds.has(c)) || [...nodeIds].pop()!;
          for (const edge of rawEdges) {
            if (edge.sourceId === objId) nodeIds.add(edge.targetId);
            if (edge.targetId === objId) nodeIds.add(edge.sourceId);
          }
        }
      }

      // ── LINK TYPE: find edges by linkTypeName, collect endpoints ──
      else if (src.type === 'link_type') {
        const linkName = src.name || src.displayName;
        for (const edge of rawEdges) {
          // Match by real link name (LINKED_TO edges carry linkTypeName)
          const edgeLinkName = edge.properties?.linkTypeName;
          const isMatch = (edge.relType === 'LINKED_TO' && edgeLinkName === linkName) ||
                          (edge.relType === linkName) ||
                          (edgeLinkName && edgeLinkName.toLowerCase() === linkName?.toLowerCase());

          // Also match LinkPattern edges (LINKS relType with matching name)
          const isLinkPattern = edge.relType === 'LINKS' && (
            dataMap.get(edge.sourceId)?.label === 'LinkPattern' || dataMap.get(edge.targetId)?.label === 'LinkPattern'
          );

          if (isMatch) {
            nodeIds.add(edge.sourceId);
            nodeIds.add(edge.targetId);
            edgeIds.add(edge.edgeId);
          }
          if (isLinkPattern) {
            const lpNode = dataMap.get(edge.sourceId)?.label === 'LinkPattern' ? dataMap.get(edge.sourceId) : dataMap.get(edge.targetId);
            if (lpNode && (lpNode.properties?.linkName === linkName || lpNode.displayName === linkName)) {
              nodeIds.add(edge.sourceId);
              nodeIds.add(edge.targetId);
            }
          }
        }
      }
    }

    // Remove neighbors of collapsed nodes
    // A collapsed ObjectType hides its Object instances
    // A collapsed Object hides its 1-hop neighbors (except other scoped sources)
    if (collapsedNodes.size > 0) {
      const sourceRootIds = new Set<string>(); // IDs directly from activeSources (never hide these)
      for (const src of activeSources) {
        if (dataMap.has(src.id)) sourceRootIds.add(src.id);
        const objId = `obj:${src.id}`;
        if (dataMap.has(objId)) sourceRootIds.add(objId);
        // Also find by name
        for (const [nid, node] of dataMap) {
          if ((node.properties?.id === src.id || node.displayName === src.name) &&
              (node.label === 'ObjectType' || node.label === 'Object')) {
            sourceRootIds.add(nid);
          }
        }
      }

      for (const collapsedId of collapsedNodes) {
        if (!nodeIds.has(collapsedId)) continue;
        // Find neighbors to hide
        for (const edge of rawEdges) {
          let neighborId: string | null = null;
          if (edge.sourceId === collapsedId) neighborId = edge.targetId;
          else if (edge.targetId === collapsedId) neighborId = edge.sourceId;
          if (neighborId && nodeIds.has(neighborId) && !sourceRootIds.has(neighborId)) {
            nodeIds.delete(neighborId);
          }
        }
      }
    }

    // Build filtered node + edge arrays — excluding dismissed nodes
    const dismissedSet = new Set(dismissedNodeIds);
    const filteredNodes = nodeIds.size > 0
      ? allVisibleNodes.filter(n => nodeIds.has(n.id) && !dismissedSet.has(n.id))
      : [];

    const activeNodeIds = new Set(filteredNodes.map(n => n.id));
    const filteredEdges = visibleRels.filter(r =>
      activeNodeIds.has(r.from) && activeNodeIds.has(r.to)
    );

    return { scopedNodes: filteredNodes, scopedEdges: filteredEdges };
  }, [activeSources, dataMap, allVisibleNodes, visibleRels, rawEdges, dismissedNodeIds, collapsedNodes]);

  // scopedNodes and scopedEdges come from the main useMemo above

  // ── Node selection → properties panel ──
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedNodeData = selectedNodeId ? dataMap.get(selectedNodeId) : null;

  // ── Context menu (right-click) ──
  const [ctxMenu, setCtxMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);

  // ── Dismiss warning modal ──
  const [dismissWarning, setDismissWarning] = useState<{ nodeId: string; nodeName: string; isTwinNode: boolean } | null>(null);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  // Determine if a node came from a checkbox-source or from the twin
  const getNodeSourceId = useCallback((nodeId: string): string | null => {
    const node = dataMap.get(nodeId);
    if (!node) return null;
    for (const src of activeSources) {
      if (src.type === 'twin_graph') return null; // twin nodes don't have a source to untoggle
      if (src.type === 'object_type' && (src.id === nodeId || node.properties?.id === src.id || node.displayName === src.name)) return src.id;
      if (src.type === 'objects' && (src.id === nodeId || `obj:${src.id}` === nodeId || node.properties?.id === src.id)) return src.id;
    }
    return null;
  }, [dataMap, activeSources]);

  const handleDismissNode = useCallback((nodeId: string) => {
    const node = dataMap.get(nodeId);
    const nodeName = node?.displayName || nodeId;
    const sourceId = getNodeSourceId(nodeId);

    if (sourceId && onUntoggleSource) {
      // Checkbox-source node → untoggle the source + remove from canvas instantly
      nvlRef.current?.removeNodesWithIds([nodeId]);
      onUntoggleSource(sourceId);
      return;
    }

    // Twin node → show warning (or skip if opted out)
    try {
      if (localStorage.getItem(DISMISS_WARN_KEY) === 'true') {
        nvlRef.current?.removeNodesWithIds([nodeId]);
        onDismissNode?.(nodeId);
        return;
      }
    } catch {}
    setDismissWarning({ nodeId, nodeName, isTwinNode: true });
  }, [dataMap, getNodeSourceId, onUntoggleSource, onDismissNode]);

  const confirmDismiss = useCallback(() => {
    if (!dismissWarning) return;
    if (dontShowAgain) {
      try { localStorage.setItem(DISMISS_WARN_KEY, 'true'); } catch {}
    }
    // Instant removal from canvas
    nvlRef.current?.removeNodesWithIds([dismissWarning.nodeId]);
    // Persist to dashboard state
    onDismissNode?.(dismissWarning.nodeId);
    setDismissWarning(null);
    setDontShowAgain(false);
  }, [dismissWarning, dontShowAgain, onDismissNode]);

  // Expand = remove from collapsed set (show neighbors again)
  const handleExpand = useCallback((nodeId: string) => {
    setCollapsedNodes(prev => { const n = new Set(prev); n.delete(nodeId); return n; });
  }, []);
  // Collapse = add to collapsed set (hide neighbors)
  const handleCollapse = useCallback((nodeId: string) => {
    setCollapsedNodes(prev => new Set(prev).add(nodeId));
  }, []);

  // Find relationships for selected node
  const selectedNodeRels = useMemo(() => {
    if (!selectedNodeId) return [];
    const rels: { relType: string; targetName: string; direction: 'out' | 'in' }[] = [];
    edgeDataMap.forEach(edge => {
      // Use real link name for LINKED_TO edges
      const displayType = (edge.relType === 'LINKED_TO' && edge.properties?.linkTypeName)
        ? edge.properties.linkTypeName
        : edge.relType;
      if (edge.sourceId === selectedNodeId) {
        const target = dataMap.get(edge.targetId);
        rels.push({ relType: displayType, targetName: target?.displayName || edge.targetId.slice(0, 12), direction: 'out' });
      } else if (edge.targetId === selectedNodeId) {
        const source = dataMap.get(edge.sourceId);
        rels.push({ relType: displayType, targetName: source?.displayName || edge.sourceId.slice(0, 12), direction: 'in' });
      }
    });
    return rels;
  }, [selectedNodeId, edgeDataMap, dataMap]);

  // NVL options — match TwinTab for smooth force-directed animations
  const renderer = scopedNodes.length > 300 ? 'webgl' : 'canvas';
  const nvlOptions = useMemo(() => ({
    layout: 'forceDirected' as const,
    relationshipThreshold: 0.55,
    useWebGL: renderer === 'webgl',
    renderer: renderer as 'canvas' | 'webgl',
    initialZoom: 0.85,
    minZoom: 0.05,
    maxZoom: 4,
    allowDynamicMinZoom: true,
    panOnDrag: true,
    scrollToZoom: true,
    disableTelemetry: true,
  }), [renderer]);

  const nvlCallbacks = useMemo(() => ({
    onLayoutDone: () => {},
    onError: (e: any) => console.error('[GraphPreview NVL]', e),
  }), []);

  // Mouse callbacks — node click opens properties panel
  const mouseCallbacks = useMemo<MouseEventCallbacks>(() => ({
    onNodeClick: (node: any) => {
      const nodeId = node?.id;
      if (nodeId) {
        setSelectedNodeId(prev => prev === nodeId ? null : nodeId);
      }
    },
    onCanvasClick: () => { setSelectedNodeId(null); setCtxMenu(null); },
    onNodeDoubleClick: (node: any) => {
      if (node?.id) nvlRef.current?.fit([node.id]);
    },
    onNodeRightClick: (node: any, _: any, event: MouseEvent) => {
      event.preventDefault();
      if (node?.id) setCtxMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
    },
    onCanvasRightClick: () => setCtxMenu(null),
    onDrag: () => {},
    onPan: true,
    onZoom: (z: number) => setShowCaptions(z >= 0.9),
  }), []);

  // Property separation — must be before early returns (Rules of Hooks)
  const HIDDEN_PROPS_SET = useMemo(() => new Set(['syncGen', 'objectTypeId', 'userId', '_neoId', 'propertiesJson', 'sourceDatasetIds', 'sourceRefs']), []);
  const DATA_FIELDS_SET = useMemo(() => new Set(['schemaAnalysis', 'dataFingerprint', 'populationAnalysis', 'crossTypeContext', 'dataLineage', 'synthesis', 'relationshipTopology']), []);

  const { simpleProps, dataProps } = useMemo(() => {
    if (!selectedNodeData) return { simpleProps: [] as [string, any][], dataProps: [] as [string, any][] };
    const simple: [string, any][] = [];
    const data: [string, any][] = [];
    for (const [k, v] of Object.entries(selectedNodeData.properties)) {
      if (HIDDEN_PROPS_SET.has(k)) continue;
      if (DATA_FIELDS_SET.has(k) || (typeof v === 'object' && v !== null) || (typeof v === 'string' && v.length > 200)) {
        data.push([k, v]);
      } else {
        simple.push([k, v]);
      }
    }
    return { simpleProps: simple, dataProps: data };
  }, [selectedNodeData, HIDDEN_PROPS_SET, DATA_FIELDS_SET]);

  // ── Loading ──
  if (isLoading) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--ws-text-tertiary)', fontSize: 13, background: darkMode ? '#1a1a1e' : '#f8f9fa' }}>
        <svg width="18" height="18" viewBox="0 0 18 18" style={{ animation: 'gpSpin 0.7s linear infinite' }}>
          <circle cx="9" cy="9" r="7" fill="none" stroke={darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)'} strokeWidth="2" />
          <circle cx="9" cy="9" r="7" fill="none" stroke="#c82d2d" strokeWidth="2" strokeDasharray="11 33" strokeLinecap="round" />
        </svg>
        Loading twin graph…
        <style>{`@keyframes gpSpin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // ── Error ──
  if (error) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ws-text-tertiary)', fontSize: 13, background: darkMode ? '#1a1a1e' : '#f8f9fa' }}>
        Graph error: {error}
      </div>
    );
  }

  // ── Empty ──
  if (scopedNodes.length === 0) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--ws-text-quaternary)', fontSize: 13, background: darkMode ? '#1a1a1e' : '#f8f9fa' }}>
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="16" cy="16" r="12" /><circle cx="16" cy="16" r="4" opacity=".3" /></svg>
        No graph data. Run a weave to populate.
      </div>
    );
  }

  // ── Render ──
  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      {/* NVL Canvas — full size */}
      <div style={{ width: '100%', height: '100%', background: darkMode ? '#1a1a1e' : '#f8f9fa' }}>
        <InteractiveNvlWrapper
          ref={nvlRef}
          nodes={scopedNodes}
          rels={scopedEdges}
          layout="forceDirected"
          nvlOptions={nvlOptions}
          nvlCallbacks={nvlCallbacks}
          mouseEventCallbacks={mouseCallbacks}
        />
      </div>

      {/* Stats overlay — bottom left */}
      <div style={{
        position: 'absolute', bottom: 8, left: 12,
        fontSize: 10, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)',
        display: 'flex', gap: 10, pointerEvents: 'none',
      }}>
        <span>{scopedNodes.length}/{meta.nodeCount} nodes</span>
        <span>{scopedEdges.length} rels</span>
      </div>

      {/* ── Properties panel — floating overlay top-left (like screenshot) ── */}
      {selectedNodeData && (
        <div style={{
          position: 'absolute', top: 12, left: 12,
          width: 320, maxHeight: 'calc(100% - 40px)',
          background: darkMode ? '#232326' : '#fff',
          borderRadius: 8,
          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)'}`,
          boxShadow: darkMode ? '0 8px 32px rgba(0,0,0,0.5)' : '0 8px 32px rgba(0,0,0,0.12)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          zIndex: 10,
          animation: 'gpSlideIn 0.15s ease',
        }}>
          <style>{`@keyframes gpSlideIn { from { transform: translateY(-8px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }`}</style>

          {/* Header */}
          <div style={{ padding: '12px 14px', borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'}`, display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <div style={{ width: 10, height: 10, borderRadius: '50%', background: getDefaultLabelColor(selectedNodeData.label), flexShrink: 0 }} />
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {selectedNodeData.displayName}
            </span>
            <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 3, background: `${getDefaultLabelColor(selectedNodeData.label)}25`, color: getDefaultLabelColor(selectedNodeData.label) }}>
              :{selectedNodeData.label}
            </span>
            <button onClick={() => setSelectedNodeId(null)} style={{ width: 20, height: 20, border: 'none', background: 'none', color: 'var(--ws-text-quaternary)', cursor: 'pointer', borderRadius: 3, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>
            </button>
          </div>

          {/* Properties */}
          <div style={{ flex: 1, overflow: 'auto', padding: 0 }}>
            {/* Simple Properties */}
            <div style={{ padding: '10px 14px 6px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--ws-text-tertiary)' }}>
              Properties ({simpleProps.length})
            </div>
            {simpleProps.length === 0 ? (
              <div style={{ padding: '8px 14px', fontSize: 12, color: 'var(--ws-text-quaternary)' }}>No properties</div>
            ) : (
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <tbody>
                  {simpleProps.map(([key, val]) => (
                    <tr key={key}>
                      <td style={{ padding: '5px 14px', color: 'var(--ws-text-secondary)', fontWeight: 500, verticalAlign: 'top', width: '40%', whiteSpace: 'nowrap' }}>
                        {key}
                      </td>
                      <td style={{ padding: '5px 14px', color: typeof val === 'number' ? '#2d72d2' : 'var(--ws-text)', textAlign: 'right', wordBreak: 'break-all', maxWidth: 160 }}>
                        {val === null || val === undefined ? <span style={{ color: 'var(--ws-text-quaternary)' }}>null</span>
                          : typeof val === 'boolean' ? <span style={{ color: val ? '#238551' : '#cd4246' }}>{String(val)}</span>
                          : typeof val === 'number' ? <span style={{ fontWeight: 600, fontFamily: 'SF Mono, Consolas, monospace', fontSize: 11 }}>{val.toLocaleString()}</span>
                          : String(val).length > 80 ? String(val).slice(0, 77) + '…'
                          : String(val)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* Data Fields (complex JSON) */}
            {dataProps.length > 0 && (
              <>
                <div style={{ padding: '14px 14px 6px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--ws-text-tertiary)', borderTop: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'}` }}>
                  Data ({dataProps.length})
                </div>
                {dataProps.map(([key, val]) => (
                  <DataFieldExpander key={key} fieldKey={key} value={val} darkMode={darkMode} />
                ))}
              </>
            )}

            {/* Relationships */}
            {selectedNodeRels.length > 0 && (
              <>
                <div style={{ padding: '14px 14px 6px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--ws-text-tertiary)', borderTop: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'}` }}>
                  Relationships ({selectedNodeRels.length})
                </div>
                {selectedNodeRels.slice(0, 20).map((rel, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 14px', fontSize: 11 }}>
                    <span style={{ color: 'var(--ws-text-quaternary)' }}>{rel.direction === 'out' ? '→' : '←'}</span>
                    <span style={{ padding: '1px 6px', borderRadius: 2, background: darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', fontSize: 10, fontWeight: 600, fontFamily: 'SF Mono, Consolas, monospace', color: 'var(--ws-text-secondary)' }}>
                      {rel.relType}
                    </span>
                    <span style={{ color: 'var(--ws-text)', fontSize: 11 }}>{rel.targetName}</span>
                  </div>
                ))}
                {selectedNodeRels.length > 20 && (
                  <div style={{ padding: '4px 14px', fontSize: 10, color: 'var(--ws-text-quaternary)' }}>+{selectedNodeRels.length - 20} more</div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Context menu (right-click on node) ── */}
      {ctxMenu && (() => {
        const ctxNode = dataMap.get(ctxMenu.nodeId);
        const neighbors = rawEdges.filter(e => e.sourceId === ctxMenu.nodeId || e.targetId === ctxMenu.nodeId);
        const neighborIds = new Set(neighbors.map(e => e.sourceId === ctxMenu.nodeId ? e.targetId : e.sourceId));
        const isCollapsed = collapsedNodes.has(ctxMenu.nodeId);
        // Node is "expanded" if it has neighbors and is NOT collapsed
        const hasNeighbors = neighborIds.size > 0;
        const isExp = hasNeighbors && !isCollapsed;
        // Node is "expandable" if it's collapsed and has hidden neighbors
        const isExpandable = isCollapsed && hasNeighbors;
        const sourceId = getNodeSourceId(ctxMenu.nodeId);

        return (
          <TwinNodeMenu
            nodeId={ctxMenu.nodeId}
            position={{ x: ctxMenu.x, y: ctxMenu.y }}
            dataMap={dataMap}
            allRelationships={scopedEdges}
            onClose={() => setCtxMenu(null)}
            onInspect={(id) => { setSelectedNodeId(id); setCtxMenu(null); }}
            onExpand={(id) => { handleExpand(id); setCtxMenu(null); }}
            onCollapse={(id) => { handleCollapse(id); setCtxMenu(null); }}
            onSelectRelated={(ids) => { if (ids.length > 0) nvlRef.current?.fit(ids); setCtxMenu(null); }}
            onDismissNodes={(ids) => { ids.forEach(id => handleDismissNode(id)); setCtxMenu(null); }}
            onFitToNodes={(ids) => { nvlRef.current?.fit(ids); setCtxMenu(null); }}
            onPinNode={(id) => { nvlRef.current?.pinNode(id); setCtxMenu(null); }}
            onUnpinNode={(id) => { nvlRef.current?.unPinNode([id]); setCtxMenu(null); }}
            isPinned={false}
            isExpanded={isExp}
            isExpandable={isExpandable}
            neighborCount={neighborIds.size}
          />
        );
      })()}

      {/* ── Dismiss warning modal (Windows 11 style) ── */}
      {dismissWarning && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 10000,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)',
        }} onClick={e => { if (e.target === e.currentTarget) setDismissWarning(null); }}>
          <div style={{
            width: 420, background: darkMode ? '#2a2a2e' : '#fff',
            borderRadius: 12, padding: 0, overflow: 'hidden',
            boxShadow: '0 16px 48px rgba(0,0,0,0.25)',
          }}>
            {/* Header */}
            <div style={{ padding: '20px 24px 0', display: 'flex', alignItems: 'flex-start', gap: 14 }}>
              <div style={{ width: 40, height: 40, borderRadius: 8, background: 'rgba(205,66,70,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="#cd4246" strokeWidth="1.5"><path d="M8 1l7 12H1L8 1z" /><path d="M8 6v3M8 11h.01" /></svg>
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 6 }}>
                  Remove node from this dashboard?
                </div>
                <div style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.55 }}>
                  <strong>{dismissWarning.nodeName}</strong> will be removed from this dashboard's graph view only. It will remain in your Twin and can be restored by re-adding the Twin as a data source.
                </div>
              </div>
            </div>

            {/* Don't show again checkbox */}
            <div style={{ padding: '16px 24px 0', display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
              onClick={() => setDontShowAgain(p => !p)}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                {dontShowAgain
                  ? <><rect x="1" y="1" width="14" height="14" rx="3" fill="#2d72d2" /><path d="M4.5 8l2.5 2.5L11.5 5.5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></>
                  : <rect x="1" y="1" width="14" height="14" rx="3" stroke="var(--ws-border)" strokeWidth="1.3" />}
              </svg>
              <span style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)' }}>Don't ask me again</span>
            </div>

            {/* Actions */}
            <div style={{ padding: '16px 24px 20px', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button onClick={() => { setDismissWarning(null); setDontShowAgain(false); }}
                style={{ padding: '8px 20px', borderRadius: 6, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', color: 'var(--ws-text-secondary)', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>
                Cancel
              </button>
              <button onClick={confirmDismiss}
                style={{ padding: '8px 20px', borderRadius: 6, border: '1px solid #cd4246', background: '#cd4246', color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// DATA FIELD EXPANDER — collapsible JSON/long-text viewer
// ============================================================================

function DataFieldExpander({ fieldKey, value, darkMode }: { fieldKey: string; value: any; darkMode: boolean }) {
  const [expanded, setExpanded] = useState(false);

  // Format the value
  let displayVal: string;
  let isJson = false;
  if (typeof value === 'object' && value !== null) {
    try { displayVal = JSON.stringify(value, null, 2); isJson = true; }
    catch { displayVal = String(value); }
  } else {
    displayVal = String(value);
  }

  const preview = displayVal.length > 80 ? displayVal.slice(0, 77) + '…' : displayVal;

  return (
    <div style={{ borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'}` }}>
      <div
        onClick={() => setExpanded(p => !p)}
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '7px 14px', cursor: 'pointer', fontSize: 12,
        }}
      >
        <svg width="8" height="8" viewBox="0 0 10 10" fill="var(--ws-text-quaternary)"
          style={{ flexShrink: 0, transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform .12s' }}>
          <path d="M3 1l5 4-5 4z" />
        </svg>
        <span style={{ fontWeight: 600, color: 'var(--ws-text-secondary)', minWidth: 0 }}>{fieldKey}</span>
        {!expanded && (
          <span style={{ flex: 1, color: 'var(--ws-text-quaternary)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {preview}
          </span>
        )}
      </div>
      {expanded && (
        <div style={{
          padding: '8px 10px', fontSize: 11,
          fontFamily: 'SF Mono, Consolas, monospace',
          color: 'var(--ws-text-secondary)',
          lineHeight: 1.6,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-all',
          maxHeight: 300,
          overflow: 'auto',
          background: darkMode ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)',
          borderRadius: 4,
          margin: '0 14px 8px 28px',
        }}>
          {displayVal}
        </div>
      )}
    </div>
  );
}