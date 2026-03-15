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

import React, { useRef, useMemo, useState, useCallback } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useTwinGraph, getDefaultLabelColor } from '../../twin/hooks/useTwinGraph';
import { useTwinViewConfig } from '../../twin/hooks/useTwinViewConfig';
import type { TwinGraphNode, TwinGraphEdge } from '../../twin/hooks/useTwinGraph';
import type { AttachedSource } from './DataSourcePanel';

// ============================================================================
// COMPONENT
// ============================================================================

interface Props {
  source: AttachedSource;
  userId: string;
}

export default function GraphPreview({ source, userId }: Props) {
  const { darkMode } = useDarkMode();
  const nvlRef = useRef<NVLClass>(null);
  const { config, loaded } = useTwinViewConfig(userId);

  // Real twin graph data
  const graph = useTwinGraph({
    userId,
    isDark: darkMode,
    initialConfig: config,
  });

  const {
    visibleNodes, visibleRels, dataMap, edgeDataMap, meta,
    isLoading, error,
  } = graph;

  // ── Node selection → properties panel ──
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedNodeData = selectedNodeId ? dataMap.get(selectedNodeId) : null;

  // Find relationships for selected node
  const selectedNodeRels = useMemo(() => {
    if (!selectedNodeId) return [];
    const rels: { relType: string; targetName: string; direction: 'out' | 'in' }[] = [];
    edgeDataMap.forEach(edge => {
      if (edge.sourceId === selectedNodeId) {
        const target = dataMap.get(edge.targetId);
        rels.push({ relType: edge.relType, targetName: target?.displayName || edge.targetId.slice(0, 12), direction: 'out' });
      } else if (edge.targetId === selectedNodeId) {
        const source = dataMap.get(edge.sourceId);
        rels.push({ relType: edge.relType, targetName: source?.displayName || edge.sourceId.slice(0, 12), direction: 'in' });
      }
    });
    return rels;
  }, [selectedNodeId, edgeDataMap, dataMap]);

  // NVL options
  const nvlOptions = useMemo(() => ({
    layout: 'forceDirected' as const,
    relationshipThreshold: 0.55,
    useWebGL: visibleNodes.length > 200,
    initialZoom: 0.85,
    panOnDrag: true,
    scrollToZoom: true,
  }), [visibleNodes.length]);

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
    onCanvasClick: () => setSelectedNodeId(null),
    onNodeDoubleClick: (node: any) => {
      if (node?.id) nvlRef.current?.fit([node.id]);
    },
    onNodeRightClick: () => {},
    onCanvasRightClick: () => {},
    onDrag: () => {},
    onPan: true,
    onZoom: true,
  }), []);

  // ── Loading ──
  if (!loaded || isLoading) {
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
  if (visibleNodes.length === 0) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--ws-text-quaternary)', fontSize: 13, background: darkMode ? '#1a1a1e' : '#f8f9fa' }}>
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="16" cy="16" r="12" /><circle cx="16" cy="16" r="4" opacity=".3" /></svg>
        No graph data. Run a weave to populate.
      </div>
    );
  }

  // Filter properties to exclude internal metadata
  const HIDDEN_PROPS = new Set(['syncGen', 'objectTypeId', 'userId', '_neoId', 'propertiesJson', 'sourceDatasetIds', 'sourceRefs']);

  const visibleProps = selectedNodeData
    ? Object.entries(selectedNodeData.properties).filter(([k]) => !HIDDEN_PROPS.has(k))
    : [];

  // ── Render ──
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', overflow: 'hidden' }}>
      {/* NVL Canvas */}
      <div style={{ flex: 1, position: 'relative', background: darkMode ? '#1a1a1e' : '#f8f9fa' }}>
        <InteractiveNvlWrapper
          ref={nvlRef}
          nodes={visibleNodes}
          rels={visibleRels}
          layout="forceDirected"
          nvlOptions={nvlOptions}
          nvlCallbacks={nvlCallbacks}
          mouseEventCallbacks={mouseCallbacks}
        />

        {/* Stats overlay */}
        <div style={{
          position: 'absolute', bottom: 8, left: 12,
          fontSize: 10, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)',
          display: 'flex', gap: 10, pointerEvents: 'none',
        }}>
          <span>{visibleNodes.length}/{meta.nodeCount} nodes</span>
          <span>{visibleRels.length} rels</span>
        </div>
      </div>

      {/* ── Properties panel (on node click) ── */}
      {selectedNodeData && (
        <div style={{
          width: 280, flexShrink: 0, borderLeft: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
          background: darkMode ? '#232326' : '#fff',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          animation: 'gpSlideIn 0.15s ease',
        }}>
          <style>{`@keyframes gpSlideIn { from { transform: translateX(12px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }`}</style>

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
            <div style={{ padding: '10px 14px 6px', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--ws-text-tertiary)' }}>
              Properties ({visibleProps.length})
            </div>
            {visibleProps.length === 0 ? (
              <div style={{ padding: '8px 14px', fontSize: 12, color: 'var(--ws-text-quaternary)' }}>No properties</div>
            ) : (
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <tbody>
                  {visibleProps.map(([key, val]) => (
                    <tr key={key}>
                      <td style={{ padding: '5px 14px', color: 'var(--ws-text-secondary)', fontWeight: 500, verticalAlign: 'top', width: '40%', whiteSpace: 'nowrap' }}>
                        {key}
                      </td>
                      <td style={{ padding: '5px 14px', color: typeof val === 'number' ? '#2d72d2' : 'var(--ws-text)', textAlign: 'right', wordBreak: 'break-all', maxWidth: 160 }}>
                        {val === null || val === undefined ? <span style={{ color: 'var(--ws-text-quaternary)' }}>null</span>
                          : typeof val === 'boolean' ? <span style={{ color: val ? '#238551' : '#cd4246' }}>{String(val)}</span>
                          : typeof val === 'number' ? <span style={{ fontWeight: 600, fontFamily: 'SF Mono, Consolas, monospace', fontSize: 11 }}>{val.toLocaleString()}</span>
                          : String(val).length > 60 ? String(val).slice(0, 57) + '…'
                          : String(val)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
    </div>
  );
}