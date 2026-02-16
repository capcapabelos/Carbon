// ============================================================================
// lib/interactions/index.ts — System 5: Barrel + Hit Test Factory
// ============================================================================

export { PointerManager } from './PointerManager';
export type {
  ViewportTransform as PointerViewportTransform,
  PointerState,
  PointerEventType,
  GraphPointerEvent,
  PointerEventCallback,
} from './PointerManager';

export { InteractionStateMachine, NO_TARGET } from './InteractionStateMachine';
export type {
  InteractionState,
  HitTarget,
  InteractionAction,
  ActionCallback,
  HitTestFn,
  StateMachineConfig,
} from './InteractionStateMachine';

// ============================================================================
// HIT TEST FACTORY
// ============================================================================

import type { EntityStore } from '@/lib/operations/EntityStore';
import type { CanvasGraphRenderer } from '@/lib/interactions/renderers/CanvasGraphRenderer';
import type { HitTarget, HitTestFn } from './InteractionStateMachine';

/**
 * Create a hit test function for canvas mode.
 *
 * Uses CanvasGraphRenderer's nodeAtPoint/edgeAtPoint which delegates
 * to CanvasNodeDrawer/CanvasEdgeDrawer hit testing with proper
 * coordinate transformation.
 */
export function createCanvasHitTest(
  renderer: CanvasGraphRenderer,
  store: EntityStore,
): HitTestFn {
  return (graphX: number, graphY: number): HitTarget => {
    const screen = renderer.graphToScreen(graphX, graphY);

    // Test nodes first (they're on top)
    const node = renderer.nodeAtPoint(screen.x, screen.y);
    if (node) {
      const entity = store.getEntity(node.entityId);
      return {
        type: 'node',
        id: node.entityId,
        name: entity?.name,
        typeId: entity?.type_id,
      };
    }

    // Then edges
    const edge = renderer.edgeAtPoint(screen.x, screen.y);
    if (edge) {
      return {
        type: 'edge',
        id: edge.linkId,
      };
    }

    return { type: 'none', id: '' };
  };
}

/**
 * Create a hit test function for SVG mode.
 *
 * Uses EntityStore's public nearestEntity() for O(√n) lookup.
 * This is faster than ReactFlow's internal hit testing and gives
 * the state machine consistent behavior across modes.
 *
 * @param store - EntityStore with spatial grid populated
 * @param nodeRadius - Approximate node radius for hit testing
 */
export function createSvgHitTest(
  store: EntityStore,
  nodeRadius: number = 36,
): HitTestFn {
  return (graphX: number, graphY: number): HitTarget => {
    // Use public nearestEntity() instead of private spatialGrid
    const nearest = store.nearestEntity({ x: graphX, y: graphY }, nodeRadius * 1.5);
    if (!nearest) return { type: 'none', id: '' };

    const entity = store.getEntity(nearest.id);
    if (!entity) return { type: 'none', id: '' };

    // nearest.distance already calculated by nearestEntity
    if (nearest.distance <= nodeRadius) {
      return {
        type: 'node',
        id: nearest.id,
        name: entity.name,
        typeId: entity.type_id,
      };
    }

    return { type: 'none', id: '' };
  };
}