// hooks/useGraphInteraction.ts — System 5: React Hook (FIXED)

import { useRef, useEffect, useMemo, useState, useCallback } from 'react';
import { PointerManager } from '@/lib/interactions/PointerManager';
import {
  InteractionStateMachine,
  type InteractionState,
  type InteractionAction,
  type HitTarget,
  NO_TARGET,
} from '@/lib/interactions/InteractionStateMachine';
import {
  createCanvasHitTest,
  createSvgHitTest,
} from '@/lib/interactions/index';
import type { EntityStore } from '@/lib/operations/EntityStore';
import type { CanvasGraphRenderer } from '@/lib/interactions/renderers/CanvasGraphRenderer';
import type { ProxyGraphRenderer } from '@/lib/interactions/renderers/ProxyGraphRenderer';
import type { ResolvedMode } from '@/lib/interactions/renderers/ProxyGraphRenderer';
import type { NodeMouseHandler, NodeDragHandler, EdgeMouseHandler } from 'reactflow';

export interface UseGraphInteractionOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  store: EntityStore;
  proxy: ProxyGraphRenderer;
  mode: ResolvedMode;
  viewport: { x: number; y: number; zoom: number };
  enableDrag?: boolean;
  enablePan?: boolean;
  onSelectNode?: (id: string) => void;
  onDeselectNode?: () => void;
  onDoubleClickNode?: (id: string) => void;
  onDragNodeEnd?: (id: string, graphX: number, graphY: number) => void;
  onNodeContextMenu?: (screenX: number, screenY: number, nodeId: string, nodeName: string) => void;
  onEdgeContextMenu?: (screenX: number, screenY: number, edgeId: string) => void;
  onPaneContextMenu?: (screenX: number, screenY: number) => void;
  onHoverChange?: (nodeId: string | null, edgeId: string | null) => void;
}

export interface UseGraphInteractionResult {
  state: InteractionState;
  hoveredNodeId: string | null;
  hoveredEdgeId: string | null;
  hitTarget: HitTarget;
  reactFlowHandlers: {
    onNodeClick: NodeMouseHandler;
    onNodeDoubleClick: NodeMouseHandler;
    onNodeContextMenu: NodeMouseHandler;
    onEdgeContextMenu: EdgeMouseHandler;
    onNodeDragStop: NodeDragHandler;
    onPaneClick: () => void;
  };
  reset: () => void;
}

export function useGraphInteraction(
  options: UseGraphInteractionOptions,
): UseGraphInteractionResult {

  const {
    containerRef, store, proxy, mode, viewport,
    enableDrag = true, enablePan = true,
    onSelectNode, onDeselectNode, onDoubleClickNode,
    onDragNodeEnd, onNodeContextMenu, onEdgeContextMenu,
    onPaneContextMenu, onHoverChange,
  } = options;

  const [fsmState, setFsmState] = useState<InteractionState>('idle');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [hitTarget, setHitTarget] = useState<HitTarget>(NO_TARGET);

  // ── Stable callback refs ──
  const onSelectRef = useRef(onSelectNode);
  onSelectRef.current = onSelectNode;
  const onDeselectRef = useRef(onDeselectNode);
  onDeselectRef.current = onDeselectNode;
  const onDblClickRef = useRef(onDoubleClickNode);
  onDblClickRef.current = onDoubleClickNode;
  const onDragEndRef = useRef(onDragNodeEnd);
  onDragEndRef.current = onDragNodeEnd;
  const onNodeCtxRef = useRef(onNodeContextMenu);
  onNodeCtxRef.current = onNodeContextMenu;
  const onEdgeCtxRef = useRef(onEdgeContextMenu);
  onEdgeCtxRef.current = onEdgeContextMenu;
  const onPaneCtxRef = useRef(onPaneContextMenu);
  onPaneCtxRef.current = onPaneContextMenu;
  const onHoverRef = useRef(onHoverChange);
  onHoverRef.current = onHoverChange;

  // ══════════════════════════════════════════════════════════════════════════
  // POINTER MANAGER + STATE MACHINE
  // ══════════════════════════════════════════════════════════════════════════

  const pointer = useMemo(() => new PointerManager(), []);
  const storeRef = useRef(store);
  storeRef.current = store;

  const machine = useMemo(() => {
    const hitTest = createSvgHitTest(store);
    return new InteractionStateMachine(hitTest, {
      enableDrag,
      enablePan,
      enableBoxSelect: true,
      enableZoom: true,
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mode === 'canvas' && proxy.canvasRenderer) {
      machine.setHitTest(createCanvasHitTest(proxy.canvasRenderer, storeRef.current));
    } else {
      machine.setHitTest(createSvgHitTest(storeRef.current));
    }
  }, [mode, proxy, proxy.canvasRenderer, machine]);

  useEffect(() => {
    machine.setConfig({ enableDrag, enablePan });
  }, [machine, enableDrag, enablePan]);

  useEffect(() => {
    pointer.setTransform(viewport);
  }, [pointer, viewport]);

  // ══════════════════════════════════════════════════════════════════════════
  // ACTION HANDLER
  // ══════════════════════════════════════════════════════════════════════════

  useEffect(() => {
    const handleAction = (action: InteractionAction) => {
      switch (action.type) {
        case 'select-node':
          onSelectRef.current?.(action.nodeId);
          break;
        case 'deselect':
          onDeselectRef.current?.();
          break;
        case 'double-click-node':
          onDblClickRef.current?.(action.nodeId);
          break;
        case 'hover-node':
          setHoveredNodeId(action.nodeId);
          setHoveredEdgeId(null);
          onHoverRef.current?.(action.nodeId, null);
          break;
        case 'hover-edge':
          setHoveredEdgeId(action.edgeId);
          setHoveredNodeId(null);
          onHoverRef.current?.(null, action.edgeId);
          break;
        case 'unhover':
          setHoveredNodeId(null);
          setHoveredEdgeId(null);
          onHoverRef.current?.(null, null);
          break;
        case 'context-menu-node':
          onNodeCtxRef.current?.(action.screenX, action.screenY, action.nodeId, action.name);
          break;
        case 'context-menu-edge':
          onEdgeCtxRef.current?.(action.screenX, action.screenY, action.edgeId);
          break;
        case 'context-menu-pane':
          onPaneCtxRef.current?.(action.screenX, action.screenY);
          break;
        case 'drag-node-end':
          onDragEndRef.current?.(action.nodeId, action.graphX, action.graphY);
          break;
      }
      setFsmState(machine.state);
      setHitTarget(machine.hoveredTarget);
    };

    machine.onAction(handleAction);
    return () => { machine.offAction(handleAction); };
  }, [machine]);

  // ══════════════════════════════════════════════════════════════════════════
  // CANVAS MODE
  // ══════════════════════════════════════════════════════════════════════════

  useEffect(() => {
    if (mode !== 'canvas') return;

    const handlePointerEvent = (event: import('@/lib/interactions/PointerManager').GraphPointerEvent) => {
      machine.handleEvent(event);
      const container = containerRef.current;
      if (!container) return;
      switch (machine.state) {
        case 'dragging':
        case 'panning':
          container.style.cursor = 'grabbing';
          break;
        case 'hovering':
          container.style.cursor = 'pointer';
          break;
        default:
          container.style.cursor = 'default';
      }
    };

    pointer.on('pointer-down', handlePointerEvent);
    pointer.on('pointer-move', handlePointerEvent);
    pointer.on('pointer-up', handlePointerEvent);
    pointer.on('pointer-enter', handlePointerEvent);
    pointer.on('pointer-exit', handlePointerEvent);
    pointer.on('click', handlePointerEvent);
    pointer.on('double-click', handlePointerEvent);
    pointer.on('context-menu', handlePointerEvent);
    pointer.on('wheel', handlePointerEvent);

    return () => {
      pointer.off('pointer-down', handlePointerEvent);
      pointer.off('pointer-move', handlePointerEvent);
      pointer.off('pointer-up', handlePointerEvent);
      pointer.off('pointer-enter', handlePointerEvent);
      pointer.off('pointer-exit', handlePointerEvent);
      pointer.off('click', handlePointerEvent);
      pointer.off('double-click', handlePointerEvent);
      pointer.off('context-menu', handlePointerEvent);
      pointer.off('wheel', handlePointerEvent);
    };
  }, [mode, pointer, machine, containerRef]);

  useEffect(() => {
    if (mode !== 'canvas') return;
    const el = containerRef.current;
    if (!el) return;
    pointer.attach(el);
    return () => { pointer.detach(); };
  }, [mode, pointer, containerRef]);

  // ══════════════════════════════════════════════════════════════════════════
  // SVG MODE: ReactFlow handler adapters — ★ FIX: anti-bubble guard ★
  // ══════════════════════════════════════════════════════════════════════════

  const lastNodeClickTime = useRef(0);

  const rfNodeClick: NodeMouseHandler = useCallback((_, node) => {
    lastNodeClickTime.current = Date.now();
    onSelectRef.current?.(node.id);
  }, []);

  const rfNodeDoubleClick: NodeMouseHandler = useCallback((_, node) => {
    lastNodeClickTime.current = Date.now();
    onDblClickRef.current?.(node.id);
  }, []);

  const rfNodeContextMenu: NodeMouseHandler = useCallback((e, node) => {
    e.preventDefault();
    lastNodeClickTime.current = Date.now();
    const entity = storeRef.current.getEntity(node.id);
    if (entity) {
      onNodeCtxRef.current?.(e.clientX, e.clientY, entity.id, entity.name);
    }
  }, []);

  const rfEdgeContextMenu: EdgeMouseHandler = useCallback((e, edge) => {
    e.preventDefault();
    onEdgeCtxRef.current?.(e.clientX, e.clientY, edge.id);
  }, []);

  const rfDragStop: NodeDragHandler = useCallback((_, node) => {
    onDragEndRef.current?.(node.id, node.position.x, node.position.y);
  }, []);

  const rfPaneClick = useCallback(() => {
    // ★ FIX: Ignore pane clicks that fire immediately after a node click
    // ReactFlow fires onNodeClick then onPaneClick from the same DOM event
    if (Date.now() - lastNodeClickTime.current < 50) return;
    onDeselectRef.current?.();
  }, []);

  const reactFlowHandlers = useMemo(() => ({
    onNodeClick: rfNodeClick,
    onNodeDoubleClick: rfNodeDoubleClick,
    onNodeContextMenu: rfNodeContextMenu,
    onEdgeContextMenu: rfEdgeContextMenu,
    onNodeDragStop: rfDragStop,
    onPaneClick: rfPaneClick,
  }), [rfNodeClick, rfNodeDoubleClick, rfNodeContextMenu, rfEdgeContextMenu, rfDragStop, rfPaneClick]);

  // ══════════════════════════════════════════════════════════════════════════
  // RESET
  // ══════════════════════════════════════════════════════════════════════════

  const reset = useCallback(() => {
    machine.reset();
    setFsmState('idle');
    setHoveredNodeId(null);
    setHoveredEdgeId(null);
    setHitTarget(NO_TARGET);
  }, [machine]);

  useEffect(() => {
    machine.reset();
  }, [machine, store]);

  useEffect(() => {
    return () => { pointer.destroy(); };
  }, [pointer]);

  return {
    state: fsmState,
    hoveredNodeId,
    hoveredEdgeId,
    hitTarget,
    reactFlowHandlers,
    reset,
  };
}