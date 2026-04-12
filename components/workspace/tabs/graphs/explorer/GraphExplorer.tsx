// components/workspace/tabs/graphs/explorer/GraphExplorer.tsx
// ═══════════════════════════════════════════════════════════════════
// Graph Explorer — search & expand pattern
//
// Canvas starts empty. User searches for nodes via the search bar,
// selects a result → node added to canvas. Double-click a node →
// expand its neighbours (load connected nodes via FK resolution).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type {
  Node as NvlNode,
  Relationship as NvlRelationship,
} from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import {
  NodeStyleEditor,
  RelStyleEditor,
} from '@/components/workspace/tabs/twin/TwinStyleEditor';
import type { NodeLabelStyle, RelTypeStyle } from '@/components/workspace/tabs/twin/hooks/useTwinGraph';
import ExplorerSidebar from './ExplorerSidebar';
import ExplorerSearch, { type SearchResult, type SchemaLabel } from './ExplorerSearch';
import styles from './graphExplorer.module.css';

// ── Constants ───────────────────────────────────────────────────
const GRAPH_ICON_COLOR = '#2d72d2';
const NODE_SIZE = 30;
const REL_COLOR = 'rgba(160, 170, 185, 0.45)';

const PASTEL_PALETTE = [
  '#8b9dc3', '#8ecda2', '#f0a888', '#c8b0f0', '#f0d080',
  '#7ecce6', '#f0a0a8', '#c4d888', '#7ec8b8', '#e8a868',
  '#f0a0d0', '#a8d0e0', '#d8c898', '#b8d8a0', '#d0b8d8',
];

// ── Types ───────────────────────────────────────────────────────

interface CanvasNode {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
  display: string;
}

interface CanvasEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

interface Props {
  userId: string;
  onBack: () => void;
}

// ── Component ───────────────────────────────────────────────────

export default function GraphExplorer({ userId, onBack }: Props) {
  const nvlRef = useRef<NVLClass | null>(null);
  const [colorSidebarOpen, setColorSidebarOpen] = useState(true);
  const [configSidebarOpen, setConfigSidebarOpen] = useState(false);

  // Schema — loaded on mount for the faceted search
  const [schemaLabels, setSchemaLabels] = useState<SchemaLabel[]>([]);

  // Canvas state — grows incrementally via search + expand
  const [canvasNodes, setCanvasNodes] = useState<Map<string, CanvasNode>>(() => new Map());
  const [canvasEdges, setCanvasEdges] = useState<Map<string, CanvasEdge>>(() => new Map());
  const [expanding, setExpanding] = useState<string | null>(null);

  // Style state
  const [labelStyles, setLabelStyles] = useState<Map<string, NodeLabelStyle>>(() => new Map());
  const [relStyles, setRelStyles] = useState<Map<string, RelTypeStyle>>(() => new Map());

  // Style editor popups
  const [nodeEditor, setNodeEditor] = useState<{ label: string; rect: DOMRect } | null>(null);
  const [relEditor, setRelEditor] = useState<{ relType: string; rect: DOMRect } | null>(null);

  // ── Load schema for search facets ───────────────────────────
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/graphs/explorer?userId=${encodeURIComponent(userId)}&view=schema`)
      .then((r) => r.json())
      .then((data: { schema?: { nodeLabels: any[] } }) => {
        if (cancelled || !data.schema) return;
        const labels: SchemaLabel[] = data.schema.nodeLabels.map(
          (nl: any, i: number) => ({
            label: nl.label,
            datasetId: nl.datasetIds?.[0] ?? '',
            idColumns: nl.idColumns ?? [],
            properties: nl.properties ?? [],
            color: PASTEL_PALETTE[i % PASTEL_PALETTE.length],
          }),
        );
        setSchemaLabels(labels);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [userId]);

  // ── Label colour assignment ─────────────────────────────────
  // Stable: uses schemaLabels order so colours don't shift when
  // nodes are added to the canvas.
  const labelColorMap = useMemo(() => {
    const m = new Map<string, string>();
    schemaLabels.forEach((sl, i) => {
      m.set(sl.label, labelStyles.get(sl.label)?.color || PASTEL_PALETTE[i % PASTEL_PALETTE.length]);
    });
    // Also cover any canvas labels not in schema (shouldn't happen but defensive)
    for (const n of canvasNodes.values()) {
      if (!m.has(n.label)) {
        m.set(n.label, labelStyles.get(n.label)?.color || PASTEL_PALETTE[m.size % PASTEL_PALETTE.length]);
      }
    }
    return m;
  }, [schemaLabels, canvasNodes, labelStyles]);

  // ── Add node from search ────────────────────────────────────
  const handleSearchSelect = useCallback((result: SearchResult) => {
    setCanvasNodes((prev) => {
      if (prev.has(result.id)) return prev;
      const next = new Map(prev);
      const display =
        String(result.properties.name ?? result.properties.nombre ??
          result.properties.title ?? Object.values(result.properties)[0] ?? result.id);
      next.set(result.id, {
        id: result.id,
        label: result.label,
        datasetId: result.datasetId,
        properties: result.properties,
        display,
      });
      return next;
    });

    // Also expand this node's neighbours immediately
    expandNode(result.id, result.label, result.datasetId, result.properties);
  }, []);

  // ── Expand neighbours ───────────────────────────────────────
  const expandNode = useCallback(
    async (nodeId: string, label: string, datasetId: string, properties: Record<string, unknown>) => {
      setExpanding(nodeId);
      try {
        const res = await fetch(
          `/api/graphs/explorer/expand?userId=${encodeURIComponent(userId)}&nodeId=${encodeURIComponent(nodeId)}&label=${encodeURIComponent(label)}&datasetId=${encodeURIComponent(datasetId)}&properties=${encodeURIComponent(JSON.stringify(properties))}`,
        );
        const data = await res.json();

        if (data.nodes) {
          setCanvasNodes((prev) => {
            const next = new Map(prev);
            for (const n of data.nodes) {
              if (!next.has(n.id)) {
                next.set(n.id, n);
              }
            }
            return next;
          });
        }

        if (data.edges) {
          setCanvasEdges((prev) => {
            const next = new Map(prev);
            for (const e of data.edges) {
              if (!next.has(e.id)) {
                next.set(e.id, e);
              }
            }
            return next;
          });
        }
      } catch {
        // Silently fail — node stays on canvas without new neighbours
      } finally {
        setExpanding(null);
      }
    },
    [userId],
  );

  // ── Build NVL nodes ─────────────────────────────────────────
  const nvlNodes: NvlNode[] = useMemo(() => {
    return [...canvasNodes.values()].map((cn) => ({
      id: cn.id,
      size: NODE_SIZE,
      color: labelColorMap.get(cn.label) ?? PASTEL_PALETTE[0],
      caption: cn.display,
    } as NvlNode));
  }, [canvasNodes, labelColorMap]);

  // ── Build NVL rels ──────────────────────────────────────────
  const nvlRels: NvlRelationship[] = useMemo(() => {
    const nodeIds = canvasNodes;
    return [...canvasEdges.values()]
      .filter((e) => nodeIds.has(e.sourceId) && nodeIds.has(e.targetId))
      .map((e) => ({
        id: e.id,
        from: e.sourceId,
        to: e.targetId,
        caption: e.label,
        color: relStyles.get(e.label)?.color ?? REL_COLOR,
        width: relStyles.get(e.label)?.width ?? 1,
      } as NvlRelationship));
  }, [canvasEdges, canvasNodes, relStyles]);

  // ── Label summaries for sidebar ─────────────────────────────
  const labelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of canvasNodes.values()) {
      counts.set(n.label, (counts.get(n.label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([label, count]) => ({
        label,
        count,
        color: labelColorMap.get(label) ?? PASTEL_PALETTE[0],
      }))
      .sort((a, b) => b.count - a.count);
  }, [canvasNodes, labelColorMap]);

  const edgeTypeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of canvasEdges.values()) {
      counts.set(e.label, (counts.get(e.label) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);
  }, [canvasEdges]);

  // ── Style callbacks ─────────────────────────────────────────
  const handleSetLabelStyle = useCallback((label: string, partial: Partial<NodeLabelStyle>) => {
    setLabelStyles((prev) => {
      const next = new Map(prev);
      next.set(label, { ...(next.get(label) ?? { color: '', size: NODE_SIZE }), ...partial });
      return next;
    });
    setNodeEditor(null);
  }, []);

  const handleSetRelStyle = useCallback((relType: string, partial: Partial<RelTypeStyle>) => {
    setRelStyles((prev) => {
      const next = new Map(prev);
      next.set(relType, { ...(next.get(relType) ?? { color: '', width: 1 }), ...partial });
      return next;
    });
    setRelEditor(null);
  }, []);

  // ── NVL interaction ─────────────────────────────────────────
  const mouseCallbacks: MouseEventCallbacks = useMemo(() => ({
    onPan: true,
    onZoom: true,
    onDrag: (nodes: NvlNode[]) => {
      for (const n of nodes) n.pinned = true;
    },
    onNodeDoubleClick: (node: NvlNode) => {
      const cn = canvasNodes.get(node.id);
      if (cn && !expanding) {
        expandNode(cn.id, cn.label, cn.datasetId, cn.properties);
      }
    },
  }), [canvasNodes, expanding, expandNode]);

  // Fit when nodes change
  const prevCount = useRef(0);
  useEffect(() => {
    if (nvlNodes.length > 0 && nvlNodes.length !== prevCount.current) {
      prevCount.current = nvlNodes.length;
      setTimeout(() => {
        try { nvlRef.current?.fit(nvlNodes.map((n) => n.id)); } catch {}
      }, 400);
    }
  }, [nvlNodes]);

  // ── Render ──────────────────────────────────────────────────
  return (
    <div className={styles.root}>
      {/* ── Top nav ── */}
      <div className={styles.topNav}>
        <span className={styles.topNavIcon}>{renderIconByName('graph', 20, GRAPH_ICON_COLOR)}</span>
        <button type="button" className={styles.backBtn} onClick={onBack}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 3.5L5 7l4 3.5" />
          </svg>
        </button>
        <span className={styles.topNavTitle}>Graph Explorer</span>
        <span className={styles.topNavStats}>
          {canvasNodes.size} nodes · {canvasEdges.size} edges
        </span>
        <button
          type="button"
          className={`${styles.buildBtn} ${configSidebarOpen ? styles.buildBtnActive : ''}`}
          onClick={() => setConfigSidebarOpen((o) => !o)}
          title="Settings"
        >
          {renderIconByName('build', 16, 'currentColor')}
        </button>
      </div>

      {/* ── Canvas ── */}
      <div className={styles.canvasWrap}>
        {/* Search — floating top-left inside canvas */}
        <ExplorerSearch
          labels={schemaLabels.map((sl) => ({
            ...sl,
            color: labelColorMap.get(sl.label) ?? sl.color,
          }))}
          onSelect={handleSearchSelect}
        />

        <div className={styles.surface}>
          {canvasNodes.size === 0 ? (
            <div className={styles.emptyCanvas}>
              {renderIconByName('graph', 48, 'rgba(255,255,255,0.08)')}
              <span className={styles.emptyCanvasText}>
                Search for a node to start exploring
              </span>
              <span className={styles.emptyCanvasHint}>
                Double-click any node to expand its neighbours
              </span>
            </div>
          ) : (
            <InteractiveNvlWrapper
              ref={nvlRef}
              nodes={nvlNodes}
              rels={nvlRels}
              layout="forceDirected"
              nvlOptions={{
                initialZoom: 0.8,
                minZoom: 0.05,
                maxZoom: 4,
                allowDynamicMinZoom: true,
                renderer: nvlNodes.length > 300 ? 'webgl' : 'canvas',
                disableTelemetry: true,
                relationshipThreshold: 0.55,
              }}
              mouseEventCallbacks={mouseCallbacks}
              nvlCallbacks={{ onLayoutDone: () => {} }}
            />
          )}
        </div>

        {/* Color sidebar toggle */}
        {!colorSidebarOpen && canvasNodes.size > 0 && (
          <button
            type="button"
            className={styles.sidebarToggle}
            onClick={() => setColorSidebarOpen(true)}
            title="Open style sidebar"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M10 3l-5 5 5 5" />
            </svg>
          </button>
        )}

        {/* Expanding indicator */}
        {expanding && (
          <div className={styles.expandingBadge}>Expanding…</div>
        )}

        {/* ── Color sidebar ── */}
        {colorSidebarOpen && canvasNodes.size > 0 && (
          <div className={styles.colorSidebar}>
            <div className={styles.colorSidebarHeader}>
              <span className={styles.colorSidebarTitle}>Styles</span>
              <button type="button" className={styles.colorSidebarClose} onClick={() => setColorSidebarOpen(false)}>
                <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M2 2l10 10M12 2L2 12" />
                </svg>
              </button>
            </div>
            <div className={styles.colorSidebarContent}>
              <div className={styles.colorSidebarSection}>
                <span className={styles.colorSidebarSectionTitle}>Node labels · {labelCounts.length}</span>
                {labelCounts.map((lc) => {
                  const dotSt = labelStyles.get(lc.label);
                  const bgStyle: React.CSSProperties =
                    dotSt?.pattern && dotSt?.icon
                      ? { backgroundImage: `url("${dotSt.icon}")`, backgroundSize: 'cover', backgroundColor: dotSt.color || lc.color }
                      : { backgroundColor: dotSt?.color || lc.color };
                  return (
                    <div key={lc.label} className={styles.colorItem}>
                      <button className={styles.colorDot} style={bgStyle}
                        onClick={(e) => setNodeEditor({ label: lc.label, rect: e.currentTarget.getBoundingClientRect() })}
                        title="Edit style" />
                      <span className={styles.colorLabel}>{lc.label}</span>
                      <span className={styles.colorMeta}>{lc.count}</span>
                    </div>
                  );
                })}
              </div>
              <div className={styles.colorSidebarSection}>
                <span className={styles.colorSidebarSectionTitle}>Relationships · {edgeTypeCounts.length}</span>
                {edgeTypeCounts.map((et) => {
                  const s = relStyles.get(et.label);
                  return (
                    <div key={et.label} className={styles.colorItem}>
                      <button className={styles.colorRelLine}
                        style={{ backgroundColor: s?.color ?? REL_COLOR, height: Math.max(s?.width ?? 1, 2) }}
                        onClick={(e) => setRelEditor({ relType: et.label, rect: e.currentTarget.getBoundingClientRect() })}
                        title="Edit style" />
                      <span className={styles.colorLabel}>{et.label}</span>
                      <span className={styles.colorMeta}>{et.count}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ── Config sidebar ── */}
        {configSidebarOpen && (
          <ExplorerSidebar onClose={() => setConfigSidebarOpen(false)} />
        )}
      </div>

      {/* ── Style editor popups ── */}
      {nodeEditor && (
        <NodeStyleEditor
          label={nodeEditor.label}
          currentStyle={labelStyles.get(nodeEditor.label) ?? { color: '', size: NODE_SIZE }}
          onApply={(partial) => handleSetLabelStyle(nodeEditor.label, partial)}
          onClose={() => setNodeEditor(null)}
          anchorRect={nodeEditor.rect}
        />
      )}
      {relEditor && (
        <RelStyleEditor
          relType={relEditor.relType}
          currentStyle={relStyles.get(relEditor.relType) ?? { color: '', width: 1 }}
          onApply={(partial) => handleSetRelStyle(relEditor.relType, partial)}
          onClose={() => setRelEditor(null)}
          anchorRect={relEditor.rect}
        />
      )}
    </div>
  );
}
