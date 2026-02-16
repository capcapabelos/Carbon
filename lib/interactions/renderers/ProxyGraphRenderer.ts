// ============================================================================
// lib/interactions/renderers/ProxyGraphRenderer.ts — System 3: Proxy Renderer
// ============================================================================
//
// Direct port of Plottable's ProxyDrawer pattern:
//   - Holds both SVG (ReactFlow) and Canvas renderer references
//   - Switches between them with useSVG() / useCanvas()
//   - Unified API regardless of active mode
//   - Auto-switch based on node count threshold
//
// IMPORTANT ARCHITECTURAL NOTE:
//   Unlike Plottable where ProxyDrawer literally swaps SVGDrawer/CanvasDrawer
//   instances, here SVG mode means "ReactFlow manages the DOM" and Canvas mode
//   means "CanvasGraphRenderer paints to a <canvas>". They're fundamentally
//   different — ReactFlow uses React reconciliation, Canvas uses imperative
//   draw calls. The proxy doesn't own the ReactFlow instance; it provides
//   the decision logic and the canvas renderer.
//
// ============================================================================

import {
  CanvasGraphRenderer,
  type CanvasGraphRendererConfig,
  type ViewportTransform,
  type RenderStats,
} from './CanvasGraphRenderer';

import type { NodeProjector } from './CanvasNodeDrawer';
import type { EdgeProjector } from './CanvasEdgeDrawer';

// ============================================================================
// TYPES
// ============================================================================

export type RendererMode = 'svg' | 'canvas' | 'auto';
export type ResolvedMode = 'svg' | 'canvas';

export interface ProxyRendererConfig {
  /** When to auto-switch to canvas mode (node count) */
  canvasThreshold: number;
  /** When to auto-switch back to SVG (hysteresis: lower than threshold) */
  svgThreshold: number;
  /** User-forced mode (overrides auto) */
  forcedMode: RendererMode;
  /** Canvas renderer config */
  canvasConfig: Partial<CanvasGraphRendererConfig>;
  /** Callback when mode changes */
  onModeChange?: (mode: ResolvedMode, reason: string) => void;
}

export const DEFAULT_PROXY_CONFIG: ProxyRendererConfig = {
  canvasThreshold: 500,
  svgThreshold: 400,   // hysteresis: 100 node buffer to prevent flapping
  forcedMode: 'auto',
  canvasConfig: {},
  onModeChange: undefined,
};

export interface ProxyRendererState {
  mode: ResolvedMode;
  nodeCount: number;
  isTransitioning: boolean;
  canvasRenderer: CanvasGraphRenderer | null;
  stats: RenderStats | null;
}

// ============================================================================
// PROXY GRAPH RENDERER
// ============================================================================

export class ProxyGraphRenderer {

  private config: ProxyRendererConfig;
  private _resolvedMode: ResolvedMode = 'svg';
  private _previousMode: ResolvedMode = 'svg';
  private _canvasRenderer: CanvasGraphRenderer | null = null;
  private _canvasElement: HTMLCanvasElement | null = null;
  private _isTransitioning = false;
  private _nodeCount = 0;

  // ── Data cache (for mode switch without data loss) ──
  private _nodes: NodeProjector[] = [];
  private _edges: EdgeProjector[] = [];
  private _transform: ViewportTransform = { x: 0, y: 0, zoom: 1 };

  constructor(config: Partial<ProxyRendererConfig> = {}) {
    this.config = { ...DEFAULT_PROXY_CONFIG, ...config };
    this._resolvedMode = this.resolveMode(0);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // MODE MANAGEMENT
  // ══════════════════════════════════════════════════════════════════════════

  /** Get current active rendering mode */
  get mode(): ResolvedMode {
    return this._resolvedMode;
  }

  /** Get whether we're currently transitioning between modes */
  get isTransitioning(): boolean {
    return this._isTransitioning;
  }

  /** Force a specific mode */
  setMode(mode: RendererMode): void {
    this.config.forcedMode = mode;
    const newMode = this.resolveMode(this._nodeCount);
    if (newMode !== this._resolvedMode) {
      this.switchMode(newMode, `user forced ${mode}`);
    }
  }

  /**
   * Evaluate whether mode should change based on current node count.
   * Call this after data changes.
   *
   * Uses hysteresis to prevent flapping:
   *   - Switch TO canvas at canvasThreshold (500)
   *   - Switch BACK to svg at svgThreshold (400)
   *   - Between 400-500: stay in current mode
   */
  evaluateMode(nodeCount: number): void {
    this._nodeCount = nodeCount;
    const newMode = this.resolveMode(nodeCount);

    if (newMode !== this._resolvedMode) {
      this.switchMode(newMode,
        nodeCount >= this.config.canvasThreshold
          ? `node count ${nodeCount} >= threshold ${this.config.canvasThreshold}`
          : `node count ${nodeCount} <= threshold ${this.config.svgThreshold}`
      );
    }
  }

  private resolveMode(nodeCount: number): ResolvedMode {
    // User override
    if (this.config.forcedMode === 'svg') return 'svg';
    if (this.config.forcedMode === 'canvas') return 'canvas';

    // Auto with hysteresis
    if (this._resolvedMode === 'svg') {
      // Currently SVG → switch to canvas only if above upper threshold
      return nodeCount >= this.config.canvasThreshold ? 'canvas' : 'svg';
    } else {
      // Currently canvas → switch to SVG only if below lower threshold
      return nodeCount <= this.config.svgThreshold ? 'svg' : 'canvas';
    }
  }

  private switchMode(newMode: ResolvedMode, reason: string): void {
    this._isTransitioning = true;
    this._previousMode = this._resolvedMode;
    this._resolvedMode = newMode;

    if (newMode === 'canvas') {
      // Switching TO canvas: renderer will be created when canvas element is attached
      // Data is already cached in _nodes/_edges
    } else {
      // Switching TO svg: destroy canvas renderer
      this.destroyCanvasRenderer();
    }

    this.config.onModeChange?.(newMode, reason);
    this._isTransitioning = false;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CANVAS MANAGEMENT
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Attach a canvas element for canvas mode rendering.
   * Called by the React component when it mounts the <canvas>.
   */
  attachCanvas(canvas: HTMLCanvasElement): void {
    this._canvasElement = canvas;

    if (this._resolvedMode === 'canvas') {
      this.createCanvasRenderer();
    }
  }

  /**
   * Detach canvas element.
   * Called by the React component on unmount.
   */
  detachCanvas(): void {
    this.destroyCanvasRenderer();
    this._canvasElement = null;
  }

  /** Get the canvas renderer (null if in SVG mode or not yet attached) */
  get canvasRenderer(): CanvasGraphRenderer | null {
    return this._canvasRenderer;
  }

  private createCanvasRenderer(): void {
    if (!this._canvasElement) return;
    if (this._canvasRenderer) this._canvasRenderer.destroy();

    this._canvasRenderer = new CanvasGraphRenderer(
      this._canvasElement,
      this.config.canvasConfig,
    );

    // Restore cached data
    if (this._nodes.length > 0 || this._edges.length > 0) {
      this._canvasRenderer.setData(this._nodes, this._edges);
      this._canvasRenderer.setTransform(this._transform);
    }
  }

  private destroyCanvasRenderer(): void {
    if (this._canvasRenderer) {
      this._canvasRenderer.destroy();
      this._canvasRenderer = null;
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // DATA — unified interface for both modes
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Set graph data. In canvas mode, passes to renderer.
   * In SVG mode, just caches (ReactFlow handles its own data).
   */
  setData(nodes: NodeProjector[], edges: EdgeProjector[]): void {
    this._nodes = nodes;
    this._edges = edges;
    this._nodeCount = nodes.length;

    if (this._canvasRenderer) {
      this._canvasRenderer.setData(nodes, edges);
    }
  }

  /** Update a single node projector */
  updateNode(id: string, updates: Partial<NodeProjector>): void {
    const idx = this._nodes.findIndex(n => n.entityId === id);
    if (idx >= 0) {
      this._nodes[idx] = { ...this._nodes[idx], ...updates };
    }

    if (this._canvasRenderer) {
      this._canvasRenderer.updateNode(id, updates);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // RENDERING — delegates to canvas renderer when active
  // ══════════════════════════════════════════════════════════════════════════

  /** Full render (canvas mode only — SVG mode renders via React) */
  render(): void {
    if (this._resolvedMode !== 'canvas' || !this._canvasRenderer) return;
    this._canvasRenderer.render();
  }

  /** Deferred transform (canvas mode only) */
  applyTransform(transform: ViewportTransform): void {
    this._transform = { ...transform };

    if (this._canvasRenderer) {
      this._canvasRenderer.applyTransform(transform);
    }
  }

  /** Handle resize (canvas mode only) */
  handleResize(width: number, height: number): void {
    if (this._canvasRenderer) {
      this._canvasRenderer.handleResize(width, height);
    }
  }

  /** Set canvas size (initial setup) */
  setSize(width: number, height: number): void {
    if (this._canvasRenderer) {
      this._canvasRenderer.setSize(width, height);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // HIT TESTING — canvas mode only (SVG mode uses ReactFlow events)
  // ══════════════════════════════════════════════════════════════════════════

  nodeAtPoint(screenX: number, screenY: number): NodeProjector | null {
    if (!this._canvasRenderer) return null;
    return this._canvasRenderer.nodeAtPoint(screenX, screenY);
  }

  edgeAtPoint(screenX: number, screenY: number): EdgeProjector | null {
    if (!this._canvasRenderer) return null;
    return this._canvasRenderer.edgeAtPoint(screenX, screenY);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // VIEWPORT — delegates to canvas renderer
  // ══════════════════════════════════════════════════════════════════════════

  fitView(padding?: number): ViewportTransform | null {
    if (!this._canvasRenderer) return null;
    return this._canvasRenderer.fitView(padding);
  }

  centerOn(graphX: number, graphY: number, zoom?: number): void {
    if (this._canvasRenderer) {
      this._canvasRenderer.centerOn(graphX, graphY, zoom);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // STATE
  // ══════════════════════════════════════════════════════════════════════════

  getState(): ProxyRendererState {
    return {
      mode: this._resolvedMode,
      nodeCount: this._nodeCount,
      isTransitioning: this._isTransitioning,
      canvasRenderer: this._canvasRenderer,
      stats: this._canvasRenderer?.getStats() ?? null,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CLEANUP
  // ══════════════════════════════════════════════════════════════════════════

  destroy(): void {
    this.destroyCanvasRenderer();
    this._canvasElement = null;
    this._nodes = [];
    this._edges = [];
  }
}