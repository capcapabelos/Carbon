// components/workspace/tabs/graphs/explorer/GraphExplorer.tsx
// ═══════════════════════════════════════════════════════════════════
// Graph Explorer — search & expand pattern
//
// Canvas starts empty. User searches for nodes via the search bar,
// selects a result → node added to canvas. Double-click a node →
// expand its neighbours (load connected nodes via FK resolution).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type {
  Node as NvlNode,
  Relationship as NvlRelationship,
  Layout,
} from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import * as d3 from 'd3-force';
import {
  NodeStyleEditor,
  RelStyleEditor,
} from '@/components/workspace/tabs/twin/TwinStyleEditor';
import type { NodeLabelStyle, RelTypeStyle } from '@/components/workspace/tabs/twin/hooks/useTwinGraph';
import GraphSidebar, { type ForceSettings } from '../canvas/GraphSidebar';
import ExplorerSearch, { type SearchResult, type SchemaLabel, type SchemaEdgeLabel, type PatternResult } from './ExplorerSearch';
import NodeContextMenu from './NodeContextMenu';
import NodeInspector, { type SchemaProperty } from './NodeInspector';
import EdgeContextMenu from './EdgeContextMenu';
import EdgeInspector, { type EdgeSchemaProperty } from './EdgeInspector';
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

const AUTOSAVE_DELAY = 2000;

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

interface SavedView {
  id: string;
  name: string;
  zoom: number;
  panX: number;
  panY: number;
  hiddenLabels: string[];
  collapsedLabels: string[];
  layout: string;
  createdAt: number;
}

interface Props {
  userId: string;
  onBack: () => void;
  /** File ▸ New graph — returns home and pops CreateGraphModal. */
  onNewGraph?: () => void;
}

// ── Component ───────────────────────────────────────────────────

export default function GraphExplorer({ userId, onBack, onNewGraph }: Props) {
  const nvlRef = useRef<NVLClass | null>(null);
  const [colorSidebarOpen, setColorSidebarOpen] = useState(true);
  const [configSidebarOpen, setConfigSidebarOpen] = useState(false);

  // GraphSidebar controls — kept as local state.
  const [clickToAdd, setClickToAdd] = useState(false);
  const [onionEnabled, setOnionEnabled] = useState(false);
  const [minLayer, setMinLayer] = useState(0);

  // Layout state — wired into NVL
  const [activeLayout, setActiveLayout] = useState<Layout>('forceDirected');
  const [frozenLayout, setFrozenLayout] = useState(false);
  const [hierarchicalDir, setHierarchicalDir] = useState<'up' | 'down' | 'left' | 'right'>('down');
  // Ref to store the layout before freezing, so we can restore it
  const preFreezeLayoutRef = useRef<Layout>('forceDirected');

  // Schema — loaded on mount for the faceted search
  const [schemaLabels, setSchemaLabels] = useState<SchemaLabel[]>([]);
  const [schemaEdgeLabels, setSchemaEdgeLabels] = useState<SchemaEdgeLabel[]>([]);

  // Canvas state — grows incrementally via search + expand
  const [canvasNodes, setCanvasNodes] = useState<Map<string, CanvasNode>>(() => new Map());
  const [canvasEdges, setCanvasEdges] = useState<Map<string, CanvasEdge>>(() => new Map());
  const [expanding, setExpanding] = useState<string | null>(null);

  // Style state
  const [labelStyles, setLabelStyles] = useState<Map<string, NodeLabelStyle>>(() => new Map());
  const [relStyles, setRelStyles] = useState<Map<string, RelTypeStyle>>(() => new Map());

  // Force simulation state
  const [forceSettings, setForceSettings] = useState<ForceSettings>({
    charge: -150,
    elasticity: 50,
    gravity: 0.05,
  });

  // Visual metrics state
  const [nodeSizeMode, setNodeSizeMode] = useState<'constant' | 'degree' | 'property'>('constant');
  const [nodeSizeRange, setNodeSizeRange] = useState<[number, number]>([20, 60]);
  const [nodeSizeProperty, setNodeSizeProperty] = useState<string>('');
  const [scaleEdgesByDegree, setScaleEdgesByDegree] = useState(true);
  type SimNode = d3.SimulationNodeDatum & { id: string };
  const simulationRef = useRef<d3.Simulation<SimNode, d3.SimulationLinkDatum<SimNode>> | null>(null);

  // Phase 4: Filters, Grouping, Bookmarks
  const [hiddenLabels, setHiddenLabels] = useState<Set<string>>(() => new Set());
  const [collapsedLabels, setCollapsedLabels] = useState<Set<string>>(() => new Set());
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);

  // Persisted positions — rehidrated from DB, updated on drag/layout
  const [positions, setPositions] = useState<Record<string, { x: number; y: number; pinned?: boolean }>>({});

  // Node context menu + inspector
  const [ctxMenu, setCtxMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);
  const [inspectedNodeId, setInspectedNodeId] = useState<string | null>(null);

  // Edge context menu + inspector
  const [edgeCtxMenu, setEdgeCtxMenu] = useState<{ edgeId: string; x: number; y: number } | null>(null);
  const [inspectedEdgeId, setInspectedEdgeId] = useState<string | null>(null);

  // Style editor popups
  const [nodeEditor, setNodeEditor] = useState<{ label: string; rect: DOMRect } | null>(null);
  const [relEditor, setRelEditor] = useState<{ relType: string; rect: DOMRect } | null>(null);

  // Guards: skip autosave while hydrating
  const hydrated = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Auto-save helper ───────────────────────────────────────
  const scheduleSave = useCallback(() => {
    if (!hydrated.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      // Read positions from NVL if available
      let pos = positions;
      try {
        const nvl = nvlRef.current;
        if (nvl) {
          const updated: Record<string, { x: number; y: number; pinned?: boolean }> = {};
          for (const id of canvasNodes.keys()) {
            const p = (nvl as any).getNodePosition?.(id);
            if (p) updated[id] = { x: p.x, y: p.y, pinned: p.pinned ?? false };
          }
          if (Object.keys(updated).length > 0) pos = updated;
        }
      } catch {}

      const nodesObj: Record<string, CanvasNode> = {};
      canvasNodes.forEach((v, k) => { nodesObj[k] = v; });
      const edgesObj: Record<string, CanvasEdge> = {};
      canvasEdges.forEach((v, k) => { edgesObj[k] = v; });
      const labelStylesObj: Record<string, NodeLabelStyle> = {};
      labelStyles.forEach((v, k) => { labelStylesObj[k] = v; });
      const relStylesObj: Record<string, RelTypeStyle> = {};
      relStyles.forEach((v, k) => { relStylesObj[k] = v; });

      fetch('/api/graphs/explorer/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          nodes: nodesObj,
          edges: edgesObj,
          positions: pos,
          labelStyles: labelStylesObj,
          relStyles: relStylesObj,
          layout: activeLayout,
          hierarchicalDir,
          nodeSizeMode,
          nodeSizeProperty,
          nodeSizeRange,
          scaleEdgesByDegree,
          hiddenLabels: Array.from(hiddenLabels),
          collapsedLabels: Array.from(collapsedLabels),
          savedViews,
        }),
      }).catch(() => {});
    }, AUTOSAVE_DELAY);
  }, [
    userId, canvasNodes, canvasEdges, positions, labelStyles, relStyles, 
    activeLayout, hierarchicalDir, nodeSizeMode, nodeSizeProperty, 
    nodeSizeRange, scaleEdgesByDegree, hiddenLabels, collapsedLabels, savedViews
  ]);

  // Trigger autosave when canvas state changes
  useEffect(() => {
    scheduleSave();
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [scheduleSave]);

  // ── Load schema + hydrate canvas on mount ──────────────────
  useEffect(() => {
    let cancelled = false;

    // Load schema
    fetch(`/api/graphs/explorer?view=schema`)
      .then((r) => r.json())
      .then((data: { schema?: { nodeLabels: any[]; edgeLabels: any[] } }) => {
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

        const edges: SchemaEdgeLabel[] = (data.schema.edgeLabels ?? []).map((el: any) => ({
          label: el.label,
          sourceLabel: el.sourceLabel,
          targetLabel: el.targetLabel,
          cardinality: el.cardinality ?? 'N:M',
          datasetId: el.datasetId ?? null,
          fromColumn: el.fromColumn ?? null,
          toColumn: el.toColumn ?? null,
        }));
        setSchemaEdgeLabels(edges);
      })
      .catch(() => {});

    // Hydrate saved canvas
    fetch(`/api/graphs/explorer/config`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const savedNodes = data.nodes ?? {};
        const savedEdges = data.edges ?? {};
        const savedPositions = data.positions ?? {};
        const savedLabelStyles = data.labelStyles ?? {};
        const savedRelStyles = data.relStyles ?? {};

        if (Object.keys(savedNodes).length > 0) {
          setCanvasNodes(new Map(Object.entries(savedNodes)));
        }
        if (Object.keys(savedEdges).length > 0) {
          setCanvasEdges(new Map(Object.entries(savedEdges)));
        }
        if (Object.keys(savedPositions).length > 0) {
          setPositions(savedPositions);
        }
        if (Object.keys(savedLabelStyles).length > 0) {
          setLabelStyles(new Map(Object.entries(savedLabelStyles)) as Map<string, NodeLabelStyle>);
        }
        if (Object.keys(savedRelStyles).length > 0) {
          setRelStyles(new Map(Object.entries(savedRelStyles)) as Map<string, RelTypeStyle>);
        }

        // Hydrate layout preference
        if (data.layout) {
          setActiveLayout(data.layout);
          preFreezeLayoutRef.current = data.layout;
        }
        if (data.hierarchicalDir) {
          setHierarchicalDir(data.hierarchicalDir);
        }
        if (data.nodeSizeMode) {
          setNodeSizeMode(data.nodeSizeMode);
        }
        if (data.nodeSizeProperty) {
          setNodeSizeProperty(data.nodeSizeProperty);
        }
        if (data.nodeSizeRange) {
          setNodeSizeRange(data.nodeSizeRange);
        }
        if (data.scaleEdgesByDegree !== undefined) {
          setScaleEdgesByDegree(data.scaleEdgesByDegree);
        }
        if (data.hiddenLabels) {
          setHiddenLabels(new Set(data.hiddenLabels));
        }
        if (data.collapsedLabels) {
          setCollapsedLabels(new Set(data.collapsedLabels));
        }
        if (data.savedViews) {
          setSavedViews(data.savedViews);
        }

        // Mark hydration complete — autosave can start
        hydrated.current = true;
      })
      .catch(() => { hydrated.current = true; });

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

  // Ref tracking IDs of nodes just added — used by the smart-fit effect
  // so the camera zooms to the *new* subgraph instead of the whole canvas.
  const pendingFitIds = useRef<string[]>([]);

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
    // Queue this ID for smart camera focus
    pendingFitIds.current = [result.id];
  }, []);

  // ── Add pattern results (nodes + edges) to canvas ──────────
  const handlePatternResult = useCallback((result: PatternResult) => {
    const newIds: string[] = [];
    if (result.nodes.length > 0) {
      setCanvasNodes((prev) => {
        const next = new Map(prev);
        for (const n of result.nodes) {
          if (!next.has(n.id)) {
            newIds.push(n.id);
            next.set(n.id, {
              id: n.id,
              label: n.label,
              datasetId: n.datasetId,
              properties: n.properties,
              display: n.display ?? String(Object.values(n.properties)[0] ?? n.id),
            });
          }
        }
        return next;
      });
    }
    if (result.edges.length > 0) {
      setCanvasEdges((prev) => {
        const next = new Map(prev);
        for (const e of result.edges) {
          if (!next.has(e.id)) next.set(e.id, e);
        }
        return next;
      });
    }
    // Queue new node IDs for smart camera focus
    if (newIds.length > 0) pendingFitIds.current = newIds;
  }, []);

  // ── Expand neighbours ───────────────────────────────────────
  const expandNode = useCallback(
    async (nodeId: string, label: string, datasetId: string, properties: Record<string, unknown>) => {
      setExpanding(nodeId);
      try {
        const res = await fetch(
          `/api/graphs/explorer/expand?nodeId=${encodeURIComponent(nodeId)}&label=${encodeURIComponent(label)}&datasetId=${encodeURIComponent(datasetId)}&properties=${encodeURIComponent(JSON.stringify(properties))}`,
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

  // ── D3 Physics Simulation ───────────────────────────────────────
  useEffect(() => {
    // Only run if activeLayout is forceDirected and not frozen
    if (activeLayout !== 'forceDirected' || frozenLayout) {
      if (simulationRef.current) {
        simulationRef.current.stop();
        simulationRef.current = null;
      }
      return;
    }

    const nodes = [...canvasNodes.values()].map(n => {
      const pos = positions[n.id];
      return { 
        id: n.id, 
        ...(pos ? { x: pos.x, y: pos.y, fx: pos.pinned ? pos.x : null, fy: pos.pinned ? pos.y : null } : {})
      } as d3.SimulationNodeDatum & { id: string };
    });

    const links = [...canvasEdges.values()]
      .filter(e => canvasNodes.has(e.sourceId) && canvasNodes.has(e.targetId))
      .map(e => ({ source: e.sourceId, target: e.targetId }) as d3.SimulationLinkDatum<d3.SimulationNodeDatum>);

    if (!simulationRef.current) {
      // Create new simulation
      simulationRef.current = d3.forceSimulation<SimNode, d3.SimulationLinkDatum<SimNode>>(nodes)
        .force('link', d3.forceLink(links).id((d: any) => d.id).distance(forceSettings.elasticity))
        .force('charge', d3.forceManyBody().strength(forceSettings.charge))
        .force('center', d3.forceCenter(0, 0).strength(forceSettings.gravity))
        .alphaDecay(0.02)
        .on('tick', () => {
          const nvl = nvlRef.current;
          if (!nvl) return;
          const simNodes = simulationRef.current?.nodes() || [];
          const posUpdates = simNodes.map(sn => ({ id: (sn as any).id, x: sn.x || 0, y: sn.y || 0 }));
          (nvl as any).setNodePositions(posUpdates);
        });
    } else {
      // Update existing simulation
      const sim = simulationRef.current;
      sim.nodes(nodes);
      (sim.force('link') as d3.ForceLink<any, any>).links(links).distance(forceSettings.elasticity);
      (sim.force('charge') as d3.ForceManyBody<any>).strength(forceSettings.charge);
      (sim.force('center') as d3.ForceCenter<any>).strength(forceSettings.gravity);
      
      // Heat up simulation slightly if parameters changed or nodes added
      sim.alpha(0.3).restart();
    }

    // Cleanup on unmount handled by stopping if deps change to inactive state
  }, [activeLayout, frozenLayout, canvasNodes, canvasEdges, positions, forceSettings]);

  // ── Visual Metrics Calculations ───────────────────────────────
  const availableProperties = useMemo(() => {
    const props = new Set<string>();
    for (const label of schemaLabels) {
      for (const p of label.properties) {
        props.add(p.name);
      }
    }
    return Array.from(props).sort();
  }, [schemaLabels]);

  const degreeMap = useMemo(() => {
    const map = new Map<string, number>();
    if (nodeSizeMode !== 'degree' && !scaleEdgesByDegree) return map;
    for (const edge of canvasEdges.values()) {
      map.set(edge.sourceId, (map.get(edge.sourceId) ?? 0) + 1);
      map.set(edge.targetId, (map.get(edge.targetId) ?? 0) + 1);
    }
    return map;
  }, [canvasEdges, nodeSizeMode, scaleEdgesByDegree]);

  const maxDegree = useMemo(() => {
    if (degreeMap.size === 0) return 1;
    return Math.max(1, ...Array.from(degreeMap.values()));
  }, [degreeMap]);

  const maxPropertyValue = useMemo(() => {
    if (nodeSizeMode !== 'property' || !nodeSizeProperty) return 1;
    let max = 0;
    for (const cn of canvasNodes.values()) {
      const val = parseFloat(cn.properties[nodeSizeProperty] as string);
      if (!isNaN(val) && val > max) max = val;
    }
    return Math.max(1, max);
  }, [canvasNodes, nodeSizeMode, nodeSizeProperty]);

  const scaleValue = useCallback((val: number, maxVal: number, range: [number, number]) => {
    if (maxVal <= 0) return range[0];
    const ratio = Math.min(1, Math.max(0, val / maxVal));
    return range[0] + ratio * (range[1] - range[0]);
  }, []);

  // ── Build NVL nodes ─────────────────────────────────────────
  const nvlNodes: NvlNode[] = useMemo(() => {
    const nodes: NvlNode[] = [];
    const groupAgg: Record<string, { count: number; x: number; y: number }> = {};

    for (const cn of canvasNodes.values()) {
      if (hiddenLabels.has(cn.label)) continue;

      if (collapsedLabels.has(cn.label)) {
        const g = groupAgg[cn.label] ||= { count: 0, x: 0, y: 0 };
        g.count++;
        const pos = positions[cn.id];
        if (pos) { g.x += pos.x; g.y += pos.y; }
      } else {
        const pos = positions[cn.id];
        let size = NODE_SIZE;
        if (nodeSizeMode === 'degree') {
          size = scaleValue(degreeMap.get(cn.id) ?? 0, maxDegree, nodeSizeRange);
        } else if (nodeSizeMode === 'property' && nodeSizeProperty) {
          const val = parseFloat(cn.properties[nodeSizeProperty] as string) || 0;
          size = scaleValue(val, maxPropertyValue, nodeSizeRange);
        }

        nodes.push({
          id: cn.id,
          size,
          color: labelColorMap.get(cn.label) ?? PASTEL_PALETTE[0],
          caption: '',
          ...(pos ? { x: pos.x, y: pos.y, pinned: pos.pinned ?? true } : {}),
        } as NvlNode);
      }
    }

    for (const [label, g] of Object.entries(groupAgg)) {
      nodes.push({
        id: `__group:${label}`,
        caption: `${label} (${g.count})`,
        color: labelColorMap.get(label) ?? PASTEL_PALETTE[0],
        size: 30 + Math.sqrt(g.count) * 6,
        pinned: false,
        x: g.count > 0 ? g.x / g.count : 0,
        y: g.count > 0 ? g.y / g.count : 0,
      } as NvlNode);
    }

    return nodes;
  }, [canvasNodes, labelColorMap, positions, nodeSizeMode, nodeSizeProperty, nodeSizeRange, degreeMap, maxDegree, maxPropertyValue, scaleValue, hiddenLabels, collapsedLabels]);

  // ── Build NVL rels ──────────────────────────────────────────
  const nvlRels: NvlRelationship[] = useMemo(() => {
    const rels: NvlRelationship[] = [];
    const seenEdges = new Set<string>();

    const remap = (id: string): string | null => {
      const n = canvasNodes.get(id);
      if (!n || hiddenLabels.has(n.label)) return null;
      if (collapsedLabels.has(n.label)) return `__group:${n.label}`;
      return id;
    };

    for (const e of canvasEdges.values()) {
      const s = remap(e.sourceId);
      const t = remap(e.targetId);
      
      if (!s || !t) continue;
      if (s === t && s.startsWith('__group:')) continue;

      if (s.startsWith('__group:') || t.startsWith('__group:')) {
        const dedupKey = `${s}::${t}`;
        if (seenEdges.has(dedupKey)) continue;
        seenEdges.add(dedupKey);
      }

      let width = relStyles.get(e.label)?.width ?? 1;
      if (scaleEdgesByDegree) {
        const sourceDeg = degreeMap.get(e.sourceId) ?? 0;
        const targetDeg = degreeMap.get(e.targetId) ?? 0;
        const avgDeg = (sourceDeg + targetDeg) / 2;
        width = scaleValue(avgDeg, maxDegree, [1, 5]);
      }

      rels.push({
        id: e.id,
        from: s,
        to: t,
        caption: e.label,
        color: relStyles.get(e.label)?.color ?? REL_COLOR,
        width,
      } as NvlRelationship);
    }

    return rels;
  }, [canvasEdges, canvasNodes, relStyles, scaleEdgesByDegree, degreeMap, maxDegree, scaleValue, hiddenLabels, collapsedLabels]);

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

  // ── Context menu actions ────────────────────────────────────
  const ctxNode = ctxMenu ? canvasNodes.get(ctxMenu.nodeId) ?? null : null;

  const handleCtxInspect = useCallback(() => {
    if (ctxMenu) setInspectedNodeId(ctxMenu.nodeId);
  }, [ctxMenu]);

  const handleCtxExpandNeighbours = useCallback(() => {
    if (!ctxNode) return;
    expandNode(ctxNode.id, ctxNode.label, ctxNode.datasetId, ctxNode.properties);
  }, [ctxNode, expandNode]);

  const handleCtxCollapseNeighbours = useCallback(() => {
    if (!ctxMenu) return;
    const nodeId = ctxMenu.nodeId;
    const neighbourIds = new Set<string>();
    for (const e of canvasEdges.values()) {
      if (e.sourceId === nodeId) neighbourIds.add(e.targetId);
      if (e.targetId === nodeId) neighbourIds.add(e.sourceId);
    }
    // Keep neighbours that have other connections
    const keep = new Set<string>();
    for (const e of canvasEdges.values()) {
      if (e.sourceId !== nodeId && e.targetId !== nodeId) {
        if (neighbourIds.has(e.sourceId)) keep.add(e.sourceId);
        if (neighbourIds.has(e.targetId)) keep.add(e.targetId);
      }
    }
    const toRemove = new Set([...neighbourIds].filter((id) => !keep.has(id)));
    setCanvasNodes((prev) => {
      const next = new Map(prev);
      for (const id of toRemove) next.delete(id);
      return next;
    });
    setCanvasEdges((prev) => {
      const next = new Map(prev);
      for (const [eid, e] of prev) {
        if (toRemove.has(e.sourceId) || toRemove.has(e.targetId)) next.delete(eid);
      }
      return next;
    });
  }, [ctxMenu, canvasEdges]);

  const handleCtxShortestPath = useCallback(() => {
    // Placeholder — requires second-node selection modal
  }, []);

  const handleCtxSelectRelated = useCallback(() => {
    if (!ctxMenu) return;
    const nodeId = ctxMenu.nodeId;
    const related = new Set<string>();
    for (const e of canvasEdges.values()) {
      if (e.sourceId === nodeId) related.add(e.targetId);
      if (e.targetId === nodeId) related.add(e.sourceId);
    }
    try { nvlRef.current?.fit([nodeId, ...related]); } catch {}
  }, [ctxMenu, canvasEdges]);

  const handleCtxSelectSameLabel = useCallback(() => {
    if (!ctxNode) return;
    const ids: string[] = [];
    for (const n of canvasNodes.values()) {
      if (n.label === ctxNode.label) ids.push(n.id);
    }
    try { nvlRef.current?.fit(ids); } catch {}
  }, [ctxNode, canvasNodes]);

  const handleCtxPin = useCallback(() => {
    if (!ctxMenu) return;
    setPositions((prev) => ({
      ...prev,
      [ctxMenu.nodeId]: { ...prev[ctxMenu.nodeId], pinned: true },
    }));
  }, [ctxMenu]);

  const handleCtxUnpin = useCallback(() => {
    if (!ctxMenu) return;
    setPositions((prev) => ({
      ...prev,
      [ctxMenu.nodeId]: { ...prev[ctxMenu.nodeId], pinned: false },
    }));
  }, [ctxMenu]);

  const handleCtxFitToNode = useCallback(() => {
    if (!ctxMenu) return;
    try { nvlRef.current?.fit([ctxMenu.nodeId]); } catch {}
  }, [ctxMenu]);

  const handleCtxCopyNodeId = useCallback(() => {
    if (!ctxMenu) return;
    navigator.clipboard.writeText(ctxMenu.nodeId).catch(() => {});
  }, [ctxMenu]);

  const handleCtxDismiss = useCallback(() => {
    if (!ctxMenu) return;
    const nodeId = ctxMenu.nodeId;
    if (inspectedNodeId === nodeId) setInspectedNodeId(null);
    setCanvasNodes((prev) => { const n = new Map(prev); n.delete(nodeId); return n; });
    setCanvasEdges((prev) => {
      const n = new Map(prev);
      for (const [eid, e] of prev) {
        if (e.sourceId === nodeId || e.targetId === nodeId) n.delete(eid);
      }
      return n;
    });
  }, [ctxMenu, inspectedNodeId]);

  const handleCtxDelete = useCallback(() => {
    handleCtxDismiss();
  }, [handleCtxDismiss]);

  // Inspector derived data
  const inspectedNode = inspectedNodeId ? canvasNodes.get(inspectedNodeId) ?? null : null;
  const inspectedSchemaProps: SchemaProperty[] = useMemo(() => {
    if (!inspectedNode) return [];
    const sl = schemaLabels.find((s) => s.label === inspectedNode.label);
    return (sl?.properties ?? []) as SchemaProperty[];
  }, [inspectedNode, schemaLabels]);
  const inspectedEdgeCount = useMemo(() => {
    if (!inspectedNodeId) return 0;
    let count = 0;
    for (const e of canvasEdges.values()) {
      if (e.sourceId === inspectedNodeId || e.targetId === inspectedNodeId) count++;
    }
    return count;
  }, [inspectedNodeId, canvasEdges]);

  // ── Edge context menu actions ──────────────────────────────
  const edgeCtxEdge = edgeCtxMenu ? canvasEdges.get(edgeCtxMenu.edgeId) ?? null : null;

  const handleEdgeCtxInspect = useCallback(() => {
    if (edgeCtxMenu) {
      setInspectedEdgeId(edgeCtxMenu.edgeId);
      setInspectedNodeId(null); // close node inspector if open
    }
  }, [edgeCtxMenu]);

  const handleEdgeCtxFit = useCallback(() => {
    if (!edgeCtxEdge) return;
    try { nvlRef.current?.fit([edgeCtxEdge.sourceId, edgeCtxEdge.targetId]); } catch {}
  }, [edgeCtxEdge]);

  const handleEdgeCtxDelete = useCallback(() => {
    if (!edgeCtxMenu) return;
    if (inspectedEdgeId === edgeCtxMenu.edgeId) setInspectedEdgeId(null);
    setCanvasEdges((prev) => { const n = new Map(prev); n.delete(edgeCtxMenu.edgeId); return n; });
  }, [edgeCtxMenu, inspectedEdgeId]);

  // Edge inspector derived data
  const inspectedEdge = inspectedEdgeId ? canvasEdges.get(inspectedEdgeId) ?? null : null;
  const inspectedEdgeSource = inspectedEdge ? canvasNodes.get(inspectedEdge.sourceId) ?? null : null;
  const inspectedEdgeTarget = inspectedEdge ? canvasNodes.get(inspectedEdge.targetId) ?? null : null;
  const inspectedEdgeSchemaProps: EdgeSchemaProperty[] = useMemo(() => {
    if (!inspectedEdge) return [];
    const el = schemaEdgeLabels.find((e) => e.label === inspectedEdge.label);
    if (!el) return [];
    // Edge properties come from the schema merge — look in raw schema data
    // For now return empty; will be populated when edge properties flow through
    return [];
  }, [inspectedEdge, schemaEdgeLabels]);
  const inspectedEdgeCardinality = useMemo(() => {
    if (!inspectedEdge) return 'N:M';
    const el = schemaEdgeLabels.find((e) => e.label === inspectedEdge.label);
    return el?.cardinality ?? 'N:M';
  }, [inspectedEdge, schemaEdgeLabels]);

  // ── Capture positions from NVL ──────────────────────────────
  const capturePositions = useCallback(() => {
    try {
      const nvl = nvlRef.current;
      if (!nvl) return;
      const updated: Record<string, { x: number; y: number; pinned?: boolean }> = {};
      for (const id of canvasNodes.keys()) {
        const p = (nvl as any).getNodePosition?.(id);
        if (p) updated[id] = { x: p.x, y: p.y, pinned: p.pinned ?? false };
      }
      if (Object.keys(updated).length > 0) setPositions(updated);
    } catch {}
  }, [canvasNodes]);

  // ── NVL interaction ─────────────────────────────────────────
  const mouseCallbacks: MouseEventCallbacks = useMemo(() => ({
    onPan: true,
    onZoom: true,
    onDrag: frozenLayout ? false : (nodes: NvlNode[]) => {
      for (const n of nodes) {
        n.pinned = true;
        // Also update simulation position so it doesn't fight the user drag immediately
        if (simulationRef.current) {
          const simNode = simulationRef.current.nodes().find((sn: any) => sn.id === n.id);
          if (simNode) {
            simNode.fx = n.x;
            simNode.fy = n.y;
          }
        }
      }
      capturePositions();
    },
    onNodeRightClick: (node: NvlNode, _hits: any, evt: any) => {
      evt.preventDefault?.();
      setEdgeCtxMenu(null);
      setCtxMenu({ nodeId: node.id, x: evt.clientX, y: evt.clientY });
    },
    onRelationshipRightClick: (rel: any, _hits: any, evt: any) => {
      evt.preventDefault?.();
      setCtxMenu(null);
      setEdgeCtxMenu({ edgeId: rel.id, x: evt.clientX, y: evt.clientY });
    },
    onNodeDoubleClick: (node: NvlNode) => {
      if (node.id.startsWith('__group:')) {
        const label = node.id.replace('__group:', '');
        setCollapsedLabels((prev) => { const n = new Set(prev); n.delete(label); return n; });
        return;
      }
      const cn = canvasNodes.get(node.id);
      if (cn && !expanding) {
        expandNode(cn.id, cn.label, cn.datasetId, cn.properties);
      }
    },
  }), [canvasNodes, expanding, expandNode, capturePositions, frozenLayout]);

  // ── Smart fit — zoom to newly added nodes, not the whole graph ──
  const prevCount = useRef(0);
  useEffect(() => {
    if (nvlNodes.length > 0 && nvlNodes.length !== prevCount.current) {
      const isFirstPaint = prevCount.current === 0;
      prevCount.current = nvlNodes.length;
      setTimeout(() => {
        try {
          if (isFirstPaint) {
            // Very first render — fit everything so the user sees the full picture
            nvlRef.current?.fit(nvlNodes.map((n) => n.id));
          } else if (pendingFitIds.current.length > 0) {
            // Subsequent additions — zoom only to the new subgraph
            nvlRef.current?.fit(pendingFitIds.current);
          }
          pendingFitIds.current = [];
        } catch {}
      }, 400);
    }
  }, [nvlNodes]);

  // ── Render ──────────────────────────────────────────────────
  return (
    <div className={styles.root}>
      {/* ── Top nav ── */}
      <AppTopBar
        icon="graph"
        iconColor={GRAPH_ICON_COLOR}
        shadedIcon
        multiRow
        content={
          <>
            <div className={styles.navRow}>
              <button type="button" className={styles.backBtn} onClick={onBack}>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 3.5L5 7l4 3.5" />
                </svg>
              </button>
              <span className={styles.topNavTitle}>Graph Explorer</span>
              <div style={{ flex: 1 }} />
              <span className={styles.topNavStats}>
                {canvasNodes.size} nodes · {canvasEdges.size} edges
              </span>
            </div>
            <div className={styles.menuRow}>
              <AppMenuBar
                resourceNoun="exploration"
                pathLabel="Graphs / Graph Explorer"
                onNew={onNewGraph ?? onBack}
                onOpen={onBack}
              />
            </div>
          </>
        }
      />

      {/* ── Canvas ── */}
      <div className={styles.canvasWrap}>
        {/* Search — floating top-left inside canvas */}
        <ExplorerSearch
          labels={schemaLabels.map((sl) => ({
            ...sl,
            color: labelColorMap.get(sl.label) ?? sl.color,
          }))}
          edgeLabels={schemaEdgeLabels}
          userId={userId}
          onSelect={handleSearchSelect}
          onPatternResult={handlePatternResult}
        />

        <div className={styles.surface} onContextMenu={(e) => e.preventDefault()}>
          {canvasNodes.size === 0 ? (
            <div className={styles.emptyCanvas}>
              {renderIconByName('graph', 48, 'rgba(255,255,255,0.08)')}
              <span className={styles.emptyCanvasText}>
                Search for a starting node, or build a pattern
              </span>
              <span className={styles.emptyCanvasHint}>
                Pick a label → add filters or chain relationships → press ▶ to execute
              </span>
              <span className={styles.emptyCanvasHint}>
                Double-click any node on the canvas to expand its neighbours
              </span>
            </div>
          ) : (
            <InteractiveNvlWrapper
              ref={nvlRef}
              nodes={nvlNodes}
              rels={nvlRels}
              layout={frozenLayout ? 'free' : activeLayout}
              layoutOptions={
                activeLayout === 'hierarchical'
                  ? { direction: hierarchicalDir }
                  : undefined
              }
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
              nvlCallbacks={{ onLayoutDone: capturePositions }}
            />
          )}
        </div>

        {/* Floating toolbar (top-right). Shifts left when either
            right-edge sidebar opens so the buttons stay visible. */}
        {(() => {
          const anySidebarOpen =
            configSidebarOpen || (colorSidebarOpen && canvasNodes.size > 0);
          const closeBoth = () => {
            setColorSidebarOpen(false);
            setConfigSidebarOpen(false);
          };
          return (
            <div
              className={`${styles.canvasTopRight} ${
                anySidebarOpen ? styles.canvasTopRightShifted : ''
              }`}
            >
              <button
                type="button"
                className={styles.sidebarToggle}
                onClick={() => {
                  try {
                    nvlRef.current?.saveToFile({ filename: 'graph-explorer', backgroundColor: '#111113' });
                  } catch {}
                }}
                title="Export Snapshot"
                aria-label="Export canvas as PNG"
              >
                {renderIconByName('download', 16, 'currentColor')}
              </button>

              <button
                type="button"
                className={`${styles.sidebarToggle} ${bookmarksOpen ? styles.configToggleActive : ''}`}
                onClick={() => setBookmarksOpen((o) => !o)}
                title="Saved Views"
                aria-label="Toggle bookmarks panel"
              >
                {renderIconByName('bookmark', 16, 'currentColor')}
              </button>

              <button
                type="button"
                className={styles.sidebarToggle}
                onClick={() => setColorSidebarOpen((o) => !o)}
                title={colorSidebarOpen ? 'Close style sidebar' : 'Open style sidebar'}
                aria-label="Toggle style sidebar"
                aria-pressed={colorSidebarOpen}
              >
                {renderIconByName('select', 16, 'currentColor')}
              </button>

              <button
                type="button"
                className={`${styles.configToggle} ${configSidebarOpen ? styles.configToggleActive : ''}`}
                onClick={() => setConfigSidebarOpen((o) => !o)}
                title="Configuration"
                aria-label="Toggle configuration panel"
              >
                {renderIconByName('build', 16, 'currentColor')}
              </button>

              <button
                type="button"
                className={styles.sidebarToggle}
                onClick={closeBoth}
                disabled={!anySidebarOpen}
                title={anySidebarOpen ? 'Close panel' : 'No panel open'}
                aria-label="Close open sidebar(s)"
              >
                {renderIconByName('double-chevron-right', 16, 'currentColor')}
              </button>
            </div>
          );
        })()}

        {/* ── Bookmarks Popover ── */}
        {bookmarksOpen && (
          <div className={styles.bookmarksPopover}>
            <div className={styles.bookmarksHeader}>
              <span className={styles.bookmarksTitle}>Saved Views</span>
              <button
                className={styles.actionBtn}
                onClick={() => {
                  const name = prompt('Name this view:');
                  if (!name) return;
                  const z = nvlRef.current?.getScale() || 1;
                  const p = nvlRef.current?.getPan() || { x: 0, y: 0 };
                  setSavedViews((prev) => [
                    ...prev,
                    {
                      id: crypto.randomUUID(),
                      name,
                      zoom: z,
                      panX: p.x,
                      panY: p.y,
                      hiddenLabels: Array.from(hiddenLabels),
                      collapsedLabels: Array.from(collapsedLabels),
                      layout: activeLayout,
                      createdAt: Date.now(),
                    },
                  ]);
                }}
              >
                Save Current View
              </button>
            </div>
            <div className={styles.bookmarksList}>
              {savedViews.length === 0 ? (
                <div className={styles.noBookmarks}>No saved views yet.</div>
              ) : (
                savedViews.map((v) => (
                  <div key={v.id} className={styles.bookmarkItem}>
                    <div className={styles.bookmarkInfo}>
                      <span className={styles.bookmarkName}>{v.name}</span>
                      <span className={styles.bookmarkDate}>
                        {new Date(v.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className={styles.bookmarkActions}>
                      <button
                        className={styles.bookmarkActionBtn}
                        title="Restore view"
                        onClick={() => {
                          nvlRef.current?.setZoomAndPan(v.zoom, v.panX, v.panY);
                          setHiddenLabels(new Set(v.hiddenLabels));
                          setCollapsedLabels(new Set(v.collapsedLabels));
                          if (v.layout) {
                            setActiveLayout(v.layout as Layout);
                            try { nvlRef.current?.setLayout(v.layout as Layout); } catch {}
                          }
                        }}
                      >
                        {renderIconByName('play', 14, 'currentColor')}
                      </button>
                      <button
                        className={styles.bookmarkActionBtn}
                        title="Delete view"
                        onClick={() => {
                          setSavedViews((prev) => prev.filter((sv) => sv.id !== v.id));
                        }}
                      >
                        {renderIconByName('trash', 14, 'currentColor')}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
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
                  const isHidden = hiddenLabels.has(lc.label);
                  const isCollapsed = collapsedLabels.has(lc.label);
                  return (
                    <div key={lc.label} className={`${styles.colorItem} ${isHidden ? styles.colorItemHidden : ''}`}>
                      <button className={styles.colorDot} style={bgStyle}
                        onClick={(e) => setNodeEditor({ label: lc.label, rect: e.currentTarget.getBoundingClientRect() })}
                        title="Edit style" />
                      <span className={styles.colorLabel}>{lc.label}</span>
                      <span className={styles.colorMeta}>{lc.count}</span>
                      <div className={styles.colorActions}>
                        <button
                          className={`${styles.colorActionBtn} ${isCollapsed ? styles.colorActionBtnActive : ''}`}
                          onClick={() => {
                            setCollapsedLabels((prev) => {
                              const n = new Set(prev);
                              if (n.has(lc.label)) n.delete(lc.label); else n.add(lc.label);
                              return n;
                            });
                          }}
                          title={isCollapsed ? 'Uncollapse group' : 'Collapse into group'}
                        >
                          {renderIconByName('layers', 14, 'currentColor')}
                        </button>
                        <button
                          className={`${styles.colorActionBtn} ${isHidden ? styles.colorActionBtnActive : ''}`}
                          onClick={() => {
                            setHiddenLabels((prev) => {
                              const n = new Set(prev);
                              if (n.has(lc.label)) n.delete(lc.label); else n.add(lc.label);
                              return n;
                            });
                          }}
                          title={isHidden ? 'Show nodes' : 'Hide nodes'}
                        >
                          {renderIconByName(isHidden ? 'eye-off' : 'eye', 14, 'currentColor')}
                        </button>
                      </div>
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

        {/* ── Node inspector panel ── */}
        {inspectedNode && (
          <NodeInspector
            node={inspectedNode}
            schemaProperties={inspectedSchemaProps}
            color={labelColorMap.get(inspectedNode.label) ?? PASTEL_PALETTE[0]}
            edgeCount={inspectedEdgeCount}
            onClose={() => setInspectedNodeId(null)}
          />
        )}

        {/* ── Edge inspector panel ── */}
        {inspectedEdge && inspectedEdgeSource && inspectedEdgeTarget && (
          <EdgeInspector
            edge={inspectedEdge}
            source={{
              label: inspectedEdgeSource.label,
              display: inspectedEdgeSource.display,
              color: labelColorMap.get(inspectedEdgeSource.label) ?? PASTEL_PALETTE[0],
              properties: inspectedEdgeSource.properties,
            }}
            target={{
              label: inspectedEdgeTarget.label,
              display: inspectedEdgeTarget.display,
              color: labelColorMap.get(inspectedEdgeTarget.label) ?? PASTEL_PALETTE[0],
              properties: inspectedEdgeTarget.properties,
            }}
            cardinality={inspectedEdgeCardinality}
            schemaProperties={inspectedEdgeSchemaProps}
            onClose={() => setInspectedEdgeId(null)}
          />
        )}

        {/* ── Config sidebar (shared with canvas) ── */}
        <GraphSidebar
          open={configSidebarOpen}
          onClose={() => setConfigSidebarOpen(false)}
          activeLayout={activeLayout}
          onLayoutChange={(layout) => {
            setActiveLayout(layout);
            preFreezeLayoutRef.current = layout;
            if (frozenLayout) setFrozenLayout(false);
            // Apply layout change to NVL immediately
            try { nvlRef.current?.setLayout(layout); } catch {}
            scheduleSave();
          }}
          frozenLayout={frozenLayout}
          onToggleFrozen={() => {
            setFrozenLayout((prev) => {
              if (!prev) {
                // Freezing: switch to free layout
                preFreezeLayoutRef.current = activeLayout;
                try { nvlRef.current?.setLayout('free'); } catch {}
              } else {
                // Unfreezing: restore previous layout
                try { nvlRef.current?.setLayout(preFreezeLayoutRef.current); } catch {}
              }
              return !prev;
            });
            scheduleSave();
          }}
          hierarchicalDir={hierarchicalDir}
          onHierarchicalDirChange={(dir) => {
            setHierarchicalDir(dir);
            if (activeLayout === 'hierarchical') {
              try {
                nvlRef.current?.setLayoutOptions({ direction: dir });
                // Force NVL to re-calculate layout with new direction
                nvlRef.current?.setLayout('hierarchical');
              } catch {}
            }
            scheduleSave();
          }}
          clickToAdd={clickToAdd}
          onToggleClickToAdd={() => setClickToAdd((v) => !v)}
          onionEnabled={onionEnabled}
          onToggleOnion={() => setOnionEnabled((v) => !v)}
          minLayer={minLayer}
          maxLayer={0}
          onMinLayerChange={setMinLayer}
          onExpandAll={() => {
            try { nvlRef.current?.fit(Array.from(canvasNodes.keys())); } catch {}
          }}
          nodeCount={canvasNodes.size}
          edgeCount={canvasEdges.size}
          forceSettings={forceSettings}
          onForceSettingsChange={setForceSettings}
          nodeSizeMode={nodeSizeMode}
          onNodeSizeModeChange={setNodeSizeMode}
          nodeSizeProperty={nodeSizeProperty}
          onNodeSizePropertyChange={setNodeSizeProperty}
          nodeSizeRange={nodeSizeRange}
          onNodeSizeRangeChange={setNodeSizeRange}
          availableProperties={availableProperties}
          scaleEdgesByDegree={scaleEdgesByDegree}
          onToggleScaleEdges={() => setScaleEdgesByDegree((v) => !v)}
        />
      </div>

      {/* ── Node context menu ── */}
      {ctxMenu && ctxNode && (
        <NodeContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          nodeLabel={ctxNode.label}
          onInspect={handleCtxInspect}
          onExpandNeighbours={handleCtxExpandNeighbours}
          onCollapseNeighbours={handleCtxCollapseNeighbours}
          onShortestPath={handleCtxShortestPath}
          onSelectRelated={handleCtxSelectRelated}
          onSelectSameLabel={handleCtxSelectSameLabel}
          onPin={handleCtxPin}
          onUnpin={handleCtxUnpin}
          onFitToNode={handleCtxFitToNode}
          onCopyNodeId={handleCtxCopyNodeId}
          onDismiss={handleCtxDismiss}
          onDelete={handleCtxDelete}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {/* ── Edge context menu ── */}
      {edgeCtxMenu && edgeCtxEdge && (
        <EdgeContextMenu
          x={edgeCtxMenu.x}
          y={edgeCtxMenu.y}
          edgeLabel={edgeCtxEdge.label}
          sourceLabel={canvasNodes.get(edgeCtxEdge.sourceId)?.label ?? ''}
          targetLabel={canvasNodes.get(edgeCtxEdge.targetId)?.label ?? ''}
          onInspect={handleEdgeCtxInspect}
          onFitToEdge={handleEdgeCtxFit}
          onDelete={handleEdgeCtxDelete}
          onClose={() => setEdgeCtxMenu(null)}
        />
      )}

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
