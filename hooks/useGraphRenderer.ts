// ============================================================================
// hooks/useGraphRenderer.ts — v2.0 System 4: Scale-Driven Projectors
// ============================================================================
//
// v2.0 changes:
//   ✅ UseGraphRendererOptions gains `scales` parameter
//   ✅ buildNodeProjectors computes scaledRadius, scaledOpacity, heatColor
//   ✅ buildEdgeProjectors computes scaledWidth, scaledOpacity
//   ✅ Scales are optional — graceful fallback to v1 behavior when absent
//   ✅ Re-exports GraphScaleFunctions for consumer convenience
//
// ============================================================================

import {
  useRef,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';

import {
  ProxyGraphRenderer,
  type RendererMode,
  type ResolvedMode,
} from '@/lib/interactions/renderers/ProxyGraphRenderer';

import {
  type ViewportTransform,
  type RenderStats,
} from '@/lib/interactions/renderers/CanvasGraphRenderer';

import type { NodeProjector } from '@/lib/interactions/renderers/CanvasNodeDrawer';
import type { EdgeProjector } from '@/lib/interactions/renderers/CanvasEdgeDrawer';
import { EntityStore } from '@/lib/operations/EntityStore';
import type { GraphScaleFunctions } from '@/hooks/useGraphScales';

// Re-exports
export type { RendererMode, ResolvedMode, ViewportTransform, RenderStats };
export type { NodeProjector, EdgeProjector };
export type { GraphScaleFunctions };

// ============================================================================
// TYPES
// ============================================================================

interface GraphObject {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  confidence: number;
  source_count: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}

interface GraphLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
}

export interface UseGraphRendererOptions {
  store: EntityStore;
  objects: GraphObject[];
  links: GraphLink[];
  darkMode: boolean;
  selectedObjectId: string | null;
  searchQuery: string;
  typeFilter: string | null;
  highlightObjectIds: string[];
  pathNodeIds: Set<string> | null;
  pathEdgeIds: Set<string> | null;
  neighborhoodSet: Set<string> | null;
  positions: Map<string, { x: number; y: number }>;
  forcedMode?: RendererMode;
  canvasThreshold?: number;
  // ── v2.0: Scale functions ──
  scales?: GraphScaleFunctions | null;
  // ── Callbacks ──
  onSelectObject?: (id: string) => void;
  onDeselectObject?: () => void;
  onHoverNode?: (id: string | null) => void;
  onNodeContextMenu?: (e: MouseEvent, id: string, name: string) => void;
  onEdgeContextMenu?: (e: MouseEvent, linkId: string, sourceId: string, targetId: string, label?: string) => void;
  onModeChange?: (mode: ResolvedMode, reason: string) => void;
}

export interface UseGraphRendererResult {
  mode: ResolvedMode;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  proxy: ProxyGraphRenderer;
  render: () => void;
  applyTransform: (transform: ViewportTransform) => void;
  stats: RenderStats | null;
  isCanvasMode: boolean;
  isTransitioning: boolean;
  setMode: (mode: RendererMode) => void;
  fitView: (padding?: number) => void;
  centerOn: (graphX: number, graphY: number, zoom?: number) => void;
  nodeProjectors: NodeProjector[];
  edgeProjectors: EdgeProjector[];
}

// ============================================================================
// PROJECTOR BUILDERS — v2.0: Scale-driven
// ============================================================================

function buildNodeProjectors(
  objects: GraphObject[],
  store: EntityStore,
  positions: Map<string, { x: number; y: number }>,
  selectedId: string | null,
  search: string,
  typeFilter: string | null,
  highlightIds: Set<string>,
  pathNodeIds: Set<string> | null,
  neighborhoodSet: Set<string> | null,
  hoveredId: string | null,
  scales: GraphScaleFunctions | null | undefined,
): NodeProjector[] {
  const q = search.toLowerCase();
  const hasQ = q.length > 0;

  return objects.map(o => {
    const pos = positions.get(o.id) || { x: 0, y: 0 };
    const matchQ = !hasQ || o.name.toLowerCase().includes(q) || o.type_id?.toLowerCase().includes(q);
    const matchF = !typeFilter || o.type_id === typeFilter;
    const onPath = pathNodeIds?.has(o.id) ?? false;
    const inN = neighborhoodSet ? neighborhoodSet.has(o.id) : true;
    const isHighlighted = highlightIds.has(o.id);
    const dim = (hasQ && !matchQ) || (!!typeFilter && !matchF) || (neighborhoodSet !== null && !inN) || (pathNodeIds && pathNodeIds.size > 0 && !onPath);

    const connCount = store.getConnectionCount(o.id);

    return {
      entityId: o.id,
      x: pos.x,
      y: pos.y,
      label: o.name,
      typeId: o.type_id || '',
      // v2.0: Use scale-driven typeColor when available, fallback to store
      typeColor: scales ? scales.typeColor(o.type_id) : store.typeColor(o.type_id),
      typeIcon: store.typeIcon(o.type_id),
      typeName: store.typeName(o.type_id),
      confidence: o.confidence,
      connectionCount: connCount,
      isSelected: o.id === selectedId,
      isHighlighted: (hasQ && matchQ) || onPath || isHighlighted,
      isDimmed: !!dim,
      isNew: (Date.now() - new Date(o.created_at).getTime()) < 3600_000,
      isHovered: o.id === hoveredId,
      description: o.description,
      // ── v2.0: Scale-driven visual properties ──
      scaledRadius: scales ? scales.nodeRadius(connCount) : undefined,
      scaledOpacity: scales ? scales.nodeOpacity(o.confidence) : undefined,
      heatColor: scales ? scales.heatColor(o.updated_at) : undefined,
    };
  });
}

function buildEdgeProjectors(
  links: GraphLink[],
  visibleIds: Set<string>,
  store: EntityStore,
  positions: Map<string, { x: number; y: number }>,
  selectedId: string | null,
  typeFilter: string | null,
  pathEdgeIds: Set<string> | null,
  highlightIds: Set<string>,
  hoveredEdgeId: string | null,
  scales: GraphScaleFunctions | null | undefined,
): EdgeProjector[] {
  const results: EdgeProjector[] = [];

  for (const l of links) {
    if (!visibleIds.has(l.source_object_id) || !visibleIds.has(l.target_object_id)) continue;

    const srcPos = positions.get(l.source_object_id);
    const tgtPos = positions.get(l.target_object_id);
    if (!srcPos || !tgtPos) continue;

    const so = store.getEntity(l.source_object_id);
    const to = store.getEntity(l.target_object_id);

    const hi = l.source_object_id === selectedId || l.target_object_id === selectedId || (pathEdgeIds?.has(l.id) ?? false);
    const bothHighlighted = highlightIds.size > 0
      ? (highlightIds.has(l.source_object_id) && highlightIds.has(l.target_object_id))
      : false;

    results.push({
      linkId: l.id,
      sourceX: srcPos.x,
      sourceY: srcPos.y,
      targetX: tgtPos.x,
      targetY: tgtPos.y,
      relationship: l.relationship,
      strength: l.strength,
      // v2.0: Use scale-driven colors when available
      sourceColor: scales && so ? scales.typeColor(so.type_id) : (so ? store.typeColor(so.type_id) : '#607D8B'),
      targetColor: scales && to ? scales.typeColor(to.type_id) : (to ? store.typeColor(to.type_id) : '#607D8B'),
      isHighlighted: hi || bothHighlighted,
      isDimmed: !!typeFilter && so?.type_id !== typeFilter && to?.type_id !== typeFilter,
      isHovered: l.id === hoveredEdgeId,
      // ── v2.0: Scale-driven visual properties ──
      scaledWidth: scales ? scales.edgeWidth(l.strength) : undefined,
      scaledOpacity: scales ? scales.edgeOpacity(l.strength) : undefined,
    });
  }

  return results;
}

// ============================================================================
// HOOK
// ============================================================================

export function useGraphRenderer(options: UseGraphRendererOptions): UseGraphRendererResult {

  const {
    store, objects, links, darkMode, selectedObjectId, searchQuery,
    typeFilter, highlightObjectIds, pathNodeIds, pathEdgeIds,
    neighborhoodSet, positions, forcedMode = 'auto',
    canvasThreshold = 500,
    scales = null,
    onSelectObject, onDeselectObject, onHoverNode,
    onNodeContextMenu, onEdgeContextMenu, onModeChange,
  } = options;

  // ── Refs ──
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);

  // ── Hover state ──
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  // ── Mode ──
  const [mode, setModeState] = useState<ResolvedMode>('svg');

  // ── Stable refs ──
  const onSelectRef = useRef(onSelectObject);
  onSelectRef.current = onSelectObject;
  const onDeselectRef = useRef(onDeselectObject);
  onDeselectRef.current = onDeselectObject;
  const onHoverRef = useRef(onHoverNode);
  onHoverRef.current = onHoverNode;
  const onNodeCtxRef = useRef(onNodeContextMenu);
  onNodeCtxRef.current = onNodeContextMenu;
  const onEdgeCtxRef = useRef(onEdgeContextMenu);
  onEdgeCtxRef.current = onEdgeContextMenu;

  // ── Sets ──
  const highlightSet = useMemo(() => new Set(highlightObjectIds), [highlightObjectIds]);
  const visibleIdSet = useMemo(() => new Set(objects.map(o => o.id)), [objects]);

  // ══════════════════════════════════════════════════════════════════════════
  // PROXY RENDERER
  // ══════════════════════════════════════════════════════════════════════════

  const proxy = useMemo(() => {
    return new ProxyGraphRenderer({
      forcedMode,
      canvasThreshold,
      svgThreshold: Math.max(canvasThreshold - 100, 50),
      canvasConfig: { darkMode },
      onModeChange: (newMode, reason) => {
        setModeState(newMode);
        onModeChange?.(newMode, reason);
      },
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { proxy.setMode(forcedMode); }, [proxy, forcedMode]);
  useEffect(() => { proxy.evaluateMode(objects.length); }, [proxy, objects.length]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) proxy.attachCanvas(canvas);
    return () => { proxy.detachCanvas(); };
  }, [proxy, mode]);

  // ══════════════════════════════════════════════════════════════════════════
  // PROJECTORS — v2.0: Scale-driven
  // ══════════════════════════════════════════════════════════════════════════

  const scalesUpdateId = scales?.updateId ?? 0;

  const nodeProjectors = useMemo(() => {
    if (positions.size === 0 && objects.length > 0) return [];
    return buildNodeProjectors(
      objects, store, positions, selectedObjectId, searchQuery,
      typeFilter, highlightSet, pathNodeIds, neighborhoodSet, hoveredNodeId,
      scales,
    );
  }, [
    objects, store, positions, selectedObjectId, searchQuery,
    typeFilter, highlightSet, pathNodeIds, neighborhoodSet, hoveredNodeId,
    scales, scalesUpdateId,
  ]);

  const edgeProjectors = useMemo(() => {
    if (positions.size === 0) return [];
    return buildEdgeProjectors(
      links, visibleIdSet, store, positions, selectedObjectId,
      typeFilter, pathEdgeIds, highlightSet, hoveredEdgeId,
      scales,
    );
  }, [
    links, visibleIdSet, store, positions, selectedObjectId,
    typeFilter, pathEdgeIds, highlightSet, hoveredEdgeId,
    scales, scalesUpdateId,
  ]);

  // ── Push to proxy ──
  useEffect(() => {
    proxy.setData(nodeProjectors, edgeProjectors);
  }, [proxy, nodeProjectors, edgeProjectors]);

  // ── Dark mode ──
  useEffect(() => {
    if (proxy.canvasRenderer) {
      proxy.canvasRenderer.setConfig({ darkMode });
    }
  }, [proxy, darkMode]);

  // ══════════════════════════════════════════════════════════════════════════
  // CANVAS MODE: MOUSE EVENTS
  // ══════════════════════════════════════════════════════════════════════════

  useEffect(() => {
    if (mode !== 'canvas') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const getCanvasPoint = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const handleMouseMove = (e: MouseEvent) => {
      const renderer = proxy.canvasRenderer;
      if (!renderer) return;
      const point = getCanvasPoint(e);
      const node = renderer.nodeAtPoint(point.x, point.y);

      if (node) {
        if (hoveredNodeId !== node.entityId) {
          setHoveredNodeId(node.entityId);
          setHoveredEdgeId(null);
          onHoverRef.current?.(node.entityId);
          canvas.style.cursor = 'pointer';
        }
      } else {
        const edge = renderer.edgeAtPoint(point.x, point.y);
        if (edge) {
          setHoveredEdgeId(edge.linkId);
          setHoveredNodeId(null);
          onHoverRef.current?.(null);
          canvas.style.cursor = 'pointer';
        } else {
          if (hoveredNodeId || hoveredEdgeId) {
            setHoveredNodeId(null);
            setHoveredEdgeId(null);
            onHoverRef.current?.(null);
          }
          canvas.style.cursor = 'default';
        }
      }
    };

    const handleClick = (e: MouseEvent) => {
      const renderer = proxy.canvasRenderer;
      if (!renderer) return;
      const point = getCanvasPoint(e);
      const node = renderer.nodeAtPoint(point.x, point.y);
      if (node) onSelectRef.current?.(node.entityId);
      else onDeselectRef.current?.();
    };

    const handleContextMenu = (e: MouseEvent) => {
      const renderer = proxy.canvasRenderer;
      if (!renderer) return;
      const point = getCanvasPoint(e);
      const node = renderer.nodeAtPoint(point.x, point.y);

      if (node) {
        e.preventDefault();
        const entity = store.getEntity(node.entityId);
        if (entity) onNodeCtxRef.current?.(e, entity.id, entity.name);
      } else {
        const edge = renderer.edgeAtPoint(point.x, point.y);
        if (edge) {
          e.preventDefault();
          onEdgeCtxRef.current?.(e, edge.linkId, '', '', edge.relationship);
        }
      }
    };

    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('click', handleClick);
    canvas.addEventListener('contextmenu', handleContextMenu);

    return () => {
      canvas.removeEventListener('mousemove', handleMouseMove);
      canvas.removeEventListener('click', handleClick);
      canvas.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [mode, proxy, store, hoveredNodeId, hoveredEdgeId]);

  // ══════════════════════════════════════════════════════════════════════════
  // CANVAS MODE: AUTO RENDER
  // ══════════════════════════════════════════════════════════════════════════

  useEffect(() => {
    if (mode !== 'canvas') return;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => { proxy.render(); });
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [mode, proxy, nodeProjectors, edgeProjectors]);

  // ══════════════════════════════════════════════════════════════════════════
  // CANVAS MODE: RESIZE
  // ══════════════════════════════════════════════════════════════════════════

  useEffect(() => {
    if (mode !== 'canvas') return;
    const canvas = canvasRef.current;
    if (!canvas || !canvas.parentElement) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) proxy.handleResize(width, height);
      }
    });

    observer.observe(canvas.parentElement);
    return () => observer.disconnect();
  }, [mode, proxy]);

  // ══════════════════════════════════════════════════════════════════════════
  // CLEANUP
  // ══════════════════════════════════════════════════════════════════════════

  useEffect(() => {
    return () => {
      proxy.destroy();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [proxy]);

  // ══════════════════════════════════════════════════════════════════════════
  // API
  // ══════════════════════════════════════════════════════════════════════════

  const render = useCallback(() => { proxy.render(); }, [proxy]);
  const applyTransform = useCallback((t: ViewportTransform) => { proxy.applyTransform(t); }, [proxy]);
  const setMode = useCallback((m: RendererMode) => { proxy.setMode(m); }, [proxy]);
  const fitView = useCallback((padding?: number) => { const t = proxy.fitView(padding); if (t) proxy.render(); }, [proxy]);
  const centerOn = useCallback((gx: number, gy: number, zoom?: number) => { proxy.centerOn(gx, gy, zoom); proxy.render(); }, [proxy]);
  const stats = useMemo(() => proxy.canvasRenderer?.getStats() ?? null, [proxy, nodeProjectors]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    mode,
    canvasRef,
    proxy,
    render,
    applyTransform,
    stats,
    isCanvasMode: mode === 'canvas',
    isTransitioning: proxy.isTransitioning,
    setMode,
    fitView,
    centerOn,
    nodeProjectors,
    edgeProjectors,
  };
}