// ============================================================================
// lib/interactions/InteractionStateMachine.ts — System 5: State Machine
// ============================================================================
//
// Finite state machine for graph interaction modes.
//
// STATES:
//   idle          — Default. Pointer not over anything interactive.
//   hovering      — Pointer over a node or edge. Shows tooltip/highlight.
//   selecting     — Pointer down on a node. Waiting to determine click vs drag.
//   dragging      — Pointer down + moved past threshold. Dragging a node.
//   panning       — Pointer down on empty space. Panning the viewport.
//   box-selecting — Pointer down + shift on empty space. Drawing selection box.
//
// WHY A STATE MACHINE:
//   GraphCanvas v5 had fragmented handlers with hacks like the 200ms
//   lastNodeClickRef guard to distinguish clicks from pane interactions.
//   The state machine makes every transition explicit:
//     - pointer-down on node → state=selecting
//     - pointer-move while selecting + dist>threshold → state=dragging
//     - pointer-up while selecting + dist<threshold → emit "select", state=idle
//     - pointer-down on empty + no shift → state=panning
//     - pointer-down on empty + shift → state=box-selecting
//
// EXTENSIBILITY:
//   New modes can be registered as InteractionMode plugins via registerMode().
//   Each mode defines enter/exit/handleEvent methods. The state machine
//   delegates events to the active mode.
//
// ============================================================================

import type { GraphPointerEvent, PointerState } from './PointerManager';

// ============================================================================
// TYPES
// ============================================================================

export type InteractionState =
  | 'idle'
  | 'hovering'
  | 'selecting'
  | 'dragging'
  | 'panning'
  | 'box-selecting';

/** What entity the pointer is interacting with */
export interface HitTarget {
  type: 'node' | 'edge' | 'none';
  id: string;
  name?: string;
  typeId?: string;
}

export const NO_TARGET: HitTarget = { type: 'none', id: '' };

/** Actions emitted by the state machine to the application */
export type InteractionAction =
  | { type: 'select-node'; nodeId: string }
  | { type: 'deselect' }
  | { type: 'double-click-node'; nodeId: string }
  | { type: 'hover-node'; nodeId: string }
  | { type: 'hover-edge'; edgeId: string }
  | { type: 'unhover' }
  | { type: 'context-menu-node'; nodeId: string; name: string; screenX: number; screenY: number }
  | { type: 'context-menu-edge'; edgeId: string; screenX: number; screenY: number }
  | { type: 'context-menu-pane'; screenX: number; screenY: number }
  | { type: 'drag-node-start'; nodeId: string; graphX: number; graphY: number }
  | { type: 'drag-node-move'; nodeId: string; graphX: number; graphY: number }
  | { type: 'drag-node-end'; nodeId: string; graphX: number; graphY: number }
  | { type: 'pan-start'; screenX: number; screenY: number }
  | { type: 'pan-move'; deltaX: number; deltaY: number }
  | { type: 'pan-end' }
  | { type: 'box-select-start'; graphX: number; graphY: number }
  | { type: 'box-select-move'; graphX: number; graphY: number }
  | { type: 'box-select-end'; bounds: { x: number; y: number; width: number; height: number } }
  | { type: 'zoom'; delta: number; centerX: number; centerY: number };

export type ActionCallback = (action: InteractionAction) => void;
export type HitTestFn = (graphX: number, graphY: number) => HitTarget;

/** Configuration */
export interface StateMachineConfig {
  /** Pixels of movement before a click becomes a drag */
  dragThreshold: number;
  /** Enable node dragging */
  enableDrag: boolean;
  /** Enable panning */
  enablePan: boolean;
  /** Enable box selection */
  enableBoxSelect: boolean;
  /** Enable zoom via wheel */
  enableZoom: boolean;
}

const DEFAULT_CONFIG: StateMachineConfig = {
  dragThreshold: 4,
  enableDrag: true,
  enablePan: true,
  enableBoxSelect: true,
  enableZoom: true,
};

// ============================================================================
// STATE MACHINE
// ============================================================================

export class InteractionStateMachine {

  private _state: InteractionState = 'idle';
  private _config: StateMachineConfig;
  private _hitTest: HitTestFn;
  private _actionCallbacks: Set<ActionCallback> = new Set();

  // ── Interaction context ──
  private _currentTarget: HitTarget = NO_TARGET;
  private _hoveredTarget: HitTarget = NO_TARGET;
  private _downState: PointerState | null = null;
  private _lastPanPos: { x: number; y: number } | null = null;
  private _boxStart: { x: number; y: number } | null = null;

  constructor(
    hitTest: HitTestFn,
    config: Partial<StateMachineConfig> = {},
  ) {
    this._hitTest = hitTest;
    this._config = { ...DEFAULT_CONFIG, ...config };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ══════════════════════════════════════════════════════════════════════════

  get state(): InteractionState { return this._state; }
  get currentTarget(): HitTarget { return this._currentTarget; }
  get hoveredTarget(): HitTarget { return this._hoveredTarget; }

  /** Update the hit test function (e.g. when switching SVG↔Canvas) */
  setHitTest(fn: HitTestFn): void { this._hitTest = fn; }

  /** Update config */
  setConfig(updates: Partial<StateMachineConfig>): void {
    this._config = { ...this._config, ...updates };
  }

  /** Register an action callback */
  onAction(cb: ActionCallback): this {
    this._actionCallbacks.add(cb);
    return this;
  }

  /** Unregister an action callback */
  offAction(cb: ActionCallback): this {
    this._actionCallbacks.delete(cb);
    return this;
  }

  /** Force reset to idle (e.g. when data changes) */
  reset(): void {
    if (this._hoveredTarget.type !== 'none') {
      this._emit({ type: 'unhover' });
    }
    this._state = 'idle';
    this._currentTarget = NO_TARGET;
    this._hoveredTarget = NO_TARGET;
    this._downState = null;
    this._lastPanPos = null;
    this._boxStart = null;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // EVENT PROCESSING — Main entry point
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Process a pointer event through the state machine.
   * This is the single entry point for all interactions.
   */
  handleEvent(event: GraphPointerEvent): void {
    switch (this._state) {
      case 'idle':       this._handleIdle(event); break;
      case 'hovering':   this._handleHovering(event); break;
      case 'selecting':  this._handleSelecting(event); break;
      case 'dragging':   this._handleDragging(event); break;
      case 'panning':    this._handlePanning(event); break;
      case 'box-selecting': this._handleBoxSelecting(event); break;
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // STATE HANDLERS
  // ══════════════════════════════════════════════════════════════════════════

  private _handleIdle(event: GraphPointerEvent): void {
    const { state } = event;

    switch (event.type) {
      case 'pointer-move': {
        const target = this._hitTest(state.graphX, state.graphY);
        this._updateHover(target);
        if (target.type !== 'none') {
          this._state = 'hovering';
          this._hoveredTarget = target;
        }
        break;
      }

      case 'pointer-down': {
        const target = this._hitTest(state.graphX, state.graphY);
        this._downState = state;

        if (target.type === 'node') {
          this._state = 'selecting';
          this._currentTarget = target;
        } else if (target.type === 'edge') {
          // Click on edge: select it immediately
          this._emit({ type: 'select-node', nodeId: target.id }); // edges use same select action
        } else {
          // Empty space
          if (state.shiftKey && this._config.enableBoxSelect) {
            this._state = 'box-selecting';
            this._boxStart = { x: state.graphX, y: state.graphY };
            this._emit({ type: 'box-select-start', graphX: state.graphX, graphY: state.graphY });
          } else if (this._config.enablePan) {
            this._state = 'panning';
            this._lastPanPos = { x: state.screenX, y: state.screenY };
            this._emit({ type: 'pan-start', screenX: state.screenX, screenY: state.screenY });
          }
        }
        break;
      }

      case 'click': {
        const target = this._hitTest(state.graphX, state.graphY);
        if (target.type === 'none') {
          this._emit({ type: 'deselect' });
        }
        break;
      }

      case 'context-menu': {
        event.originalEvent.preventDefault();
        const target = this._hitTest(state.graphX, state.graphY);
        if (target.type === 'node') {
          this._emit({
            type: 'context-menu-node',
            nodeId: target.id,
            name: target.name || '',
            screenX: state.screenX,
            screenY: state.screenY,
          });
        } else if (target.type === 'edge') {
          this._emit({
            type: 'context-menu-edge',
            edgeId: target.id,
            screenX: state.screenX,
            screenY: state.screenY,
          });
        } else {
          this._emit({
            type: 'context-menu-pane',
            screenX: state.screenX,
            screenY: state.screenY,
          });
        }
        break;
      }

      case 'wheel': {
        if (this._config.enableZoom && event.deltaY !== undefined) {
          this._emit({
            type: 'zoom',
            delta: -event.deltaY,
            centerX: state.screenX,
            centerY: state.screenY,
          });
        }
        break;
      }
    }
  }

  private _handleHovering(event: GraphPointerEvent): void {
    const { state } = event;

    switch (event.type) {
      case 'pointer-move': {
        const target = this._hitTest(state.graphX, state.graphY);
        this._updateHover(target);
        if (target.type === 'none') {
          this._state = 'idle';
          this._hoveredTarget = NO_TARGET;
        } else {
          this._hoveredTarget = target;
        }
        break;
      }

      case 'pointer-down': {
        const target = this._hitTest(state.graphX, state.graphY);
        this._downState = state;

        if (target.type === 'node') {
          this._state = 'selecting';
          this._currentTarget = target;
        } else {
          // Moved off the node between hover and down
          this._state = 'idle';
          this._handleIdle(event);
        }
        break;
      }

      case 'pointer-exit': {
        this._updateHover(NO_TARGET);
        this._state = 'idle';
        this._hoveredTarget = NO_TARGET;
        break;
      }

      case 'click': {
        const target = this._hitTest(state.graphX, state.graphY);
        if (target.type === 'node') {
          this._emit({ type: 'select-node', nodeId: target.id });
        } else if (target.type === 'none') {
          this._emit({ type: 'deselect' });
        }
        break;
      }

      case 'double-click': {
        const target = this._hitTest(state.graphX, state.graphY);
        if (target.type === 'node') {
          this._emit({ type: 'double-click-node', nodeId: target.id });
        }
        break;
      }

      case 'context-menu': {
        // Delegate to idle handler (same logic)
        this._handleIdle(event);
        break;
      }

      case 'wheel': {
        this._handleIdle(event);
        break;
      }
    }
  }

  private _handleSelecting(event: GraphPointerEvent): void {
    const { state } = event;

    switch (event.type) {
      case 'pointer-move': {
        // Check if we've moved past the drag threshold
        if (this._downState) {
          const dx = state.screenX - this._downState.screenX;
          const dy = state.screenY - this._downState.screenY;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist > this._config.dragThreshold && this._config.enableDrag) {
            this._state = 'dragging';
            this._emit({
              type: 'drag-node-start',
              nodeId: this._currentTarget.id,
              graphX: state.graphX,
              graphY: state.graphY,
            });
          }
        }
        break;
      }

      case 'pointer-up': {
        // Released before drag threshold → this is a click
        this._emit({ type: 'select-node', nodeId: this._currentTarget.id });
        this._state = 'idle';
        this._currentTarget = NO_TARGET;
        this._downState = null;
        break;
      }
    }
  }

  private _handleDragging(event: GraphPointerEvent): void {
    const { state } = event;

    switch (event.type) {
      case 'pointer-move': {
        this._emit({
          type: 'drag-node-move',
          nodeId: this._currentTarget.id,
          graphX: state.graphX,
          graphY: state.graphY,
        });
        break;
      }

      case 'pointer-up': {
        this._emit({
          type: 'drag-node-end',
          nodeId: this._currentTarget.id,
          graphX: state.graphX,
          graphY: state.graphY,
        });
        this._state = 'idle';
        this._currentTarget = NO_TARGET;
        this._downState = null;
        break;
      }
    }
  }

  private _handlePanning(event: GraphPointerEvent): void {
    const { state } = event;

    switch (event.type) {
      case 'pointer-move': {
        if (this._lastPanPos) {
          const dx = state.screenX - this._lastPanPos.x;
          const dy = state.screenY - this._lastPanPos.y;
          this._lastPanPos = { x: state.screenX, y: state.screenY };
          this._emit({ type: 'pan-move', deltaX: dx, deltaY: dy });
        }
        break;
      }

        case 'pointer-up': {
        this._emit({ type: 'pan-end' });

        // Check if we barely moved (treat as deselect click)
        if (this._downState) {
          const dx = state.screenX - this._downState.screenX;
          const dy = state.screenY - this._downState.screenY;
          if (Math.sqrt(dx * dx + dy * dy) < this._config.dragThreshold) {
            this._emit({ type: 'deselect' });
          }
        }

        this._state = 'idle';
        this._lastPanPos = null;
        this._downState = null;
        break;
      }
    }
  }

  private _handleBoxSelecting(event: GraphPointerEvent): void {
    const { state } = event;

    switch (event.type) {
      case 'pointer-move': {
        this._emit({
          type: 'box-select-move',
          graphX: state.graphX,
          graphY: state.graphY,
        });
        break;
      }

      case 'pointer-up': {
        if (this._boxStart) {
          const x = Math.min(this._boxStart.x, state.graphX);
          const y = Math.min(this._boxStart.y, state.graphY);
          const width = Math.abs(state.graphX - this._boxStart.x);
          const height = Math.abs(state.graphY - this._boxStart.y);

          this._emit({
            type: 'box-select-end',
            bounds: { x, y, width, height },
          });
        }
        this._state = 'idle';
        this._boxStart = null;
        this._downState = null;
        break;
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // HOVER TRACKING
  // ══════════════════════════════════════════════════════════════════════════

  private _updateHover(newTarget: HitTarget): void {
    const prev = this._hoveredTarget;

    // Same target → no change
    if (prev.type === newTarget.type && prev.id === newTarget.id) return;

    // Exit previous
    if (prev.type !== 'none') {
      this._emit({ type: 'unhover' });
    }

    // Enter new
    if (newTarget.type === 'node') {
      this._emit({ type: 'hover-node', nodeId: newTarget.id });
    } else if (newTarget.type === 'edge') {
      this._emit({ type: 'hover-edge', edgeId: newTarget.id });
    }

    this._hoveredTarget = newTarget;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // EMIT
  // ══════════════════════════════════════════════════════════════════════════

  private _emit(action: InteractionAction): void {
    for (const cb of this._actionCallbacks) {
      cb(action);
    }
  }
}