// ============================================================================
// lib/interactions/PointerManager.ts — System 5: Unified Pointer
// ============================================================================
//
// Port of Plottable's Pointer interaction:
//   - Unifies mouse + touch into a single pointer abstraction
//   - Coordinate translation: screen → component → graph space
//   - Pointer lifecycle: enter → move → exit with debounce
//   - Tracks pointer state (position, buttons, modifiers)
//   - Emits typed events that the state machine consumes
//
// DESIGN:
//   PointerManager attaches to a DOM element (the graph container).
//   It normalizes mouse and touch events into PointerEvents, then
//   translates coordinates through the viewport transform to produce
//   graph-space positions. The InteractionStateMachine subscribes
//   to these events and decides what action to take.
//
// ============================================================================

// ============================================================================
// TYPES
// ============================================================================

export interface ViewportTransform {
  x: number;
  y: number;
  zoom: number;
}

export interface PointerState {
  /** Screen-space position (relative to container) */
  screenX: number;
  screenY: number;
  /** Graph-space position (after viewport transform) */
  graphX: number;
  graphY: number;
  /** Which mouse buttons are held (0=none, 1=left, 2=right, 4=middle) */
  buttons: number;
  /** Modifier keys */
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** Is this a touch event (vs mouse) */
  isTouch: boolean;
  /** Timestamp of the event */
  timestamp: number;
}

export type PointerEventType =
  | 'pointer-down'
  | 'pointer-move'
  | 'pointer-up'
  | 'pointer-enter'
  | 'pointer-exit'
  | 'click'
  | 'double-click'
  | 'context-menu'
  | 'wheel';

export interface GraphPointerEvent {
  type: PointerEventType;
  state: PointerState;
  /** Original DOM event (for preventDefault, stopPropagation) */
  originalEvent: MouseEvent | TouchEvent | WheelEvent;
  /** Delta for wheel events */
  deltaX?: number;
  deltaY?: number;
}

export type PointerEventCallback = (event: GraphPointerEvent) => void;

// ============================================================================
// POINTER MANAGER
// ============================================================================

export class PointerManager {

  private element: HTMLElement | null = null;
  private _transform: ViewportTransform = { x: 0, y: 0, zoom: 1 };
  private _enabled = true;
  private _listeners: Map<PointerEventType, Set<PointerEventCallback>> = new Map();

  // ── Double-click detection ──
  private _lastClickTime = 0;
  private _lastClickX = 0;
  private _lastClickY = 0;
  private static DOUBLE_CLICK_THRESHOLD = 300; // ms
  private static DOUBLE_CLICK_DISTANCE = 5;    // px

  // ── Pointer tracking ──
  private _isDown = false;
  private _downPos: { x: number; y: number } | null = null;
  private _isInside = false;
  private _lastState: PointerState | null = null;

  // ── Bound handlers (for cleanup) ──
  private _boundMouseDown: ((e: MouseEvent) => void) | null = null;
  private _boundMouseMove: ((e: MouseEvent) => void) | null = null;
  private _boundMouseUp: ((e: MouseEvent) => void) | null = null;
  private _boundMouseEnter: ((e: MouseEvent) => void) | null = null;
  private _boundMouseLeave: ((e: MouseEvent) => void) | null = null;
  private _boundContextMenu: ((e: MouseEvent) => void) | null = null;
  private _boundWheel: ((e: WheelEvent) => void) | null = null;
  private _boundTouchStart: ((e: TouchEvent) => void) | null = null;
  private _boundTouchMove: ((e: TouchEvent) => void) | null = null;
  private _boundTouchEnd: ((e: TouchEvent) => void) | null = null;

  // ══════════════════════════════════════════════════════════════════════════
  // LIFECYCLE
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Attach to a DOM element. Registers all event listeners.
   * Call detach() to clean up.
   */
  attach(element: HTMLElement): void {
    if (this.element) this.detach();
    this.element = element;

    // ── Mouse handlers ──
    this._boundMouseDown = (e) => this._handleMouseDown(e);
    this._boundMouseMove = (e) => this._handleMouseMove(e);
    this._boundMouseUp = (e) => this._handleMouseUp(e);
    this._boundMouseEnter = (e) => this._handleMouseEnter(e);
    this._boundMouseLeave = (e) => this._handleMouseLeave(e);
    this._boundContextMenu = (e) => this._handleContextMenu(e);
    this._boundWheel = (e) => this._handleWheel(e);

    element.addEventListener('mousedown', this._boundMouseDown);
    element.addEventListener('mousemove', this._boundMouseMove);
    element.addEventListener('mouseenter', this._boundMouseEnter);
    element.addEventListener('mouseleave', this._boundMouseLeave);
    element.addEventListener('contextmenu', this._boundContextMenu);
    element.addEventListener('wheel', this._boundWheel, { passive: false });

    // mouseup on window to catch releases outside element
    window.addEventListener('mouseup', this._boundMouseUp);

    // ── Touch handlers ──
    this._boundTouchStart = (e) => this._handleTouchStart(e);
    this._boundTouchMove = (e) => this._handleTouchMove(e);
    this._boundTouchEnd = (e) => this._handleTouchEnd(e);

    element.addEventListener('touchstart', this._boundTouchStart, { passive: false });
    element.addEventListener('touchmove', this._boundTouchMove, { passive: false });
    element.addEventListener('touchend', this._boundTouchEnd);
  }

  /** Detach from the DOM element. Removes all listeners. */
  detach(): void {
    if (!this.element) return;

    if (this._boundMouseDown) this.element.removeEventListener('mousedown', this._boundMouseDown);
    if (this._boundMouseMove) this.element.removeEventListener('mousemove', this._boundMouseMove);
    if (this._boundMouseUp) window.removeEventListener('mouseup', this._boundMouseUp);
    if (this._boundMouseEnter) this.element.removeEventListener('mouseenter', this._boundMouseEnter);
    if (this._boundMouseLeave) this.element.removeEventListener('mouseleave', this._boundMouseLeave);
    if (this._boundContextMenu) this.element.removeEventListener('contextmenu', this._boundContextMenu);
    if (this._boundWheel) this.element.removeEventListener('wheel', this._boundWheel);
    if (this._boundTouchStart) this.element.removeEventListener('touchstart', this._boundTouchStart);
    if (this._boundTouchMove) this.element.removeEventListener('touchmove', this._boundTouchMove);
    if (this._boundTouchEnd) this.element.removeEventListener('touchend', this._boundTouchEnd);

    this.element = null;
    this._isDown = false;
    this._isInside = false;
    this._downPos = null;
    this._lastState = null;
  }

  /** Destroy: detach + clear all listeners */
  destroy(): void {
    this.detach();
    this._listeners.clear();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CONFIG
  // ══════════════════════════════════════════════════════════════════════════

  /** Enable/disable pointer processing */
  set enabled(v: boolean) { this._enabled = v; }
  get enabled(): boolean { return this._enabled; }

  /** Update viewport transform (used for screen→graph coordinate translation) */
  setTransform(transform: ViewportTransform): void {
    this._transform = { ...transform };
  }

  /** Get current pointer state (null if pointer hasn't entered yet) */
  get lastState(): PointerState | null {
    return this._lastState;
  }

  /** Whether the pointer is currently pressed */
  get isDown(): boolean { return this._isDown; }

  /** Whether the pointer is inside the element */
  get isInside(): boolean { return this._isInside; }

  /** The position where the pointer went down (null if not down) */
  get downPosition(): { x: number; y: number } | null { return this._downPos; }

  /**
   * Distance the pointer has moved since mousedown.
   * Useful for distinguishing click from drag.
   */
  dragDistance(): number {
    if (!this._downPos || !this._lastState) return 0;
    const dx = this._lastState.screenX - this._downPos.x;
    const dy = this._lastState.screenY - this._downPos.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // EVENT SUBSCRIPTION
  // ══════════════════════════════════════════════════════════════════════════

  on(type: PointerEventType, callback: PointerEventCallback): this {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type)!.add(callback);
    return this;
  }

  off(type: PointerEventType, callback: PointerEventCallback): this {
    this._listeners.get(type)?.delete(callback);
    return this;
  }

  private _emit(event: GraphPointerEvent): void {
    if (!this._enabled) return;
    const set = this._listeners.get(event.type);
    if (set) {
      for (const cb of set) cb(event);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // COORDINATE TRANSLATION
  // ══════════════════════════════════════════════════════════════════════════

  /** Screen-space (relative to element) → graph-space */
  screenToGraph(screenX: number, screenY: number): { x: number; y: number } {
    return {
      x: (screenX - this._transform.x) / this._transform.zoom,
      y: (screenY - this._transform.y) / this._transform.zoom,
    };
  }

  /** Graph-space → screen-space (relative to element) */
  graphToScreen(graphX: number, graphY: number): { x: number; y: number } {
    return {
      x: graphX * this._transform.zoom + this._transform.x,
      y: graphY * this._transform.zoom + this._transform.y,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // INTERNAL: Build PointerState from DOM events
  // ══════════════════════════════════════════════════════════════════════════

  private _buildState(e: MouseEvent | Touch, isTouch: boolean, origEvent: MouseEvent | TouchEvent): PointerState {
    const rect = this.element!.getBoundingClientRect();
    const screenX = ('clientX' in e ? e.clientX : 0) - rect.left;
    const screenY = ('clientY' in e ? e.clientY : 0) - rect.top;
    const graph = this.screenToGraph(screenX, screenY);

    const modifiers = origEvent instanceof MouseEvent ? origEvent : (origEvent as TouchEvent);

    return {
      screenX,
      screenY,
      graphX: graph.x,
      graphY: graph.y,
      buttons: 'buttons' in e ? e.buttons : 0,
      shiftKey: 'shiftKey' in modifiers ? modifiers.shiftKey : false,
      ctrlKey: 'ctrlKey' in modifiers ? modifiers.ctrlKey : false,
      metaKey: 'metaKey' in modifiers ? modifiers.metaKey : false,
      altKey: 'altKey' in modifiers ? modifiers.altKey : false,
      isTouch,
      timestamp: Date.now(),
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // MOUSE HANDLERS
  // ══════════════════════════════════════════════════════════════════════════

  private _handleMouseDown(e: MouseEvent): void {
    const state = this._buildState(e, false, e);
    this._lastState = state;
    this._isDown = true;
    this._downPos = { x: state.screenX, y: state.screenY };

    this._emit({ type: 'pointer-down', state, originalEvent: e });
  }

  private _handleMouseMove(e: MouseEvent): void {
    const state = this._buildState(e, false, e);
    this._lastState = state;

    this._emit({ type: 'pointer-move', state, originalEvent: e });
  }

  private _handleMouseUp(e: MouseEvent): void {
    if (!this._isDown) return;
    const state = this._buildState(e, false, e);
    this._lastState = state;

    this._emit({ type: 'pointer-up', state, originalEvent: e });

    // ── Click detection (only if minimal drag) ──
    if (this._downPos && this.dragDistance() < 5) {
      // Double-click detection
      const now = Date.now();
      const dx = state.screenX - this._lastClickX;
      const dy = state.screenY - this._lastClickY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (
        now - this._lastClickTime < PointerManager.DOUBLE_CLICK_THRESHOLD &&
        dist < PointerManager.DOUBLE_CLICK_DISTANCE
      ) {
        this._emit({ type: 'double-click', state, originalEvent: e });
        this._lastClickTime = 0; // reset to avoid triple-click → double
      } else {
        this._emit({ type: 'click', state, originalEvent: e });
        this._lastClickTime = now;
        this._lastClickX = state.screenX;
        this._lastClickY = state.screenY;
      }
    }

    this._isDown = false;
    this._downPos = null;
  }

  private _handleMouseEnter(e: MouseEvent): void {
    this._isInside = true;
    const state = this._buildState(e, false, e);
    this._lastState = state;
    this._emit({ type: 'pointer-enter', state, originalEvent: e });
  }

  private _handleMouseLeave(e: MouseEvent): void {
    this._isInside = false;
    const state = this._buildState(e, false, e);
    this._lastState = state;
    this._emit({ type: 'pointer-exit', state, originalEvent: e });
  }

  private _handleContextMenu(e: MouseEvent): void {
    const state = this._buildState(e, false, e);
    this._lastState = state;
    this._emit({ type: 'context-menu', state, originalEvent: e });
  }

  private _handleWheel(e: WheelEvent): void {
    const state = this._buildState(e, false, e);
    this._lastState = state;
    this._emit({
      type: 'wheel',
      state,
      originalEvent: e,
      deltaX: e.deltaX,
      deltaY: e.deltaY,
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // TOUCH HANDLERS
  // ══════════════════════════════════════════════════════════════════════════

  private _handleTouchStart(e: TouchEvent): void {
    if (e.touches.length !== 1) return; // only handle single touch
    const touch = e.touches[0];
    const state = this._buildState(touch, true, e);
    this._lastState = state;
    this._isDown = true;
    this._downPos = { x: state.screenX, y: state.screenY };

    this._emit({ type: 'pointer-down', state, originalEvent: e });
  }

  private _handleTouchMove(e: TouchEvent): void {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const state = this._buildState(touch, true, e);
    this._lastState = state;

    this._emit({ type: 'pointer-move', state, originalEvent: e });
  }

  private _handleTouchEnd(e: TouchEvent): void {
    if (!this._isDown) return;

    // Use changedTouches for the position of the released finger
    const touch = e.changedTouches[0];
    if (!touch) return;

    const state = this._buildState(touch, true, e);
    this._lastState = state;

    this._emit({ type: 'pointer-up', state, originalEvent: e });

    // Touch click detection
    if (this._downPos && this.dragDistance() < 10) {
      this._emit({ type: 'click', state, originalEvent: e });
    }

    this._isDown = false;
    this._downPos = null;
  }
}