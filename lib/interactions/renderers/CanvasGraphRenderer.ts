// ============================================================================
// lib/interactions/renderers/CanvasGraphRenderer.ts — System 3: Canvas Graph Renderer
// ============================================================================
//
// Orchestrates CanvasNodeDrawer + CanvasEdgeDrawer into complete graph frames.
//
// Plottable patterns implemented:
//   1. Plot._paint → clear → edges → nodes → overlays (painter's algorithm)
//   2. Plot.setBounds → buffer canvas for flicker-free resize
//   3. XYPlot._deferredRendering → CSS transform during pan/zoom,
//      debounced full re-render after interaction stops
//
// LIFECYCLE:
//   const renderer = new CanvasGraphRenderer(canvas, config);
//   renderer.setData(nodeProjectors, edgeProjectors);
//   renderer.render();                    // full frame
//   renderer.applyTransform(tx, ty, s);   // during pan/zoom (CSS only)
//   renderer.renderDeferred();            // after pan/zoom stops (full re-render)
//   renderer.handleResize(w, h);          // buffer → resize → scale → deferred
//   renderer.destroy();                   // cleanup
//
// ============================================================================

import {
  CanvasNodeDrawer,
  type NodeProjector,
  type NodeDrawConfig,
  DEFAULT_NODE_CONFIG,
} from './CanvasNodeDrawer';

import {
  CanvasEdgeDrawer,
  type EdgeProjector,
  type EdgeDrawConfig,
  DEFAULT_EDGE_CONFIG,
} from './CanvasEdgeDrawer';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasGraphRendererConfig {
  /** Dark mode */
  darkMode: boolean;
  /** Background color (or null for transparent) */
  backgroundColor: string | null;
  /** Grid dot color */
  gridDotColor: string;
  /** Grid dot spacing */
  gridSpacing: number;
  /** Grid dot radius */
  gridDotRadius: number;
  /** Show background grid */
  showGrid: boolean;
  /** Deferred render debounce in ms */
  deferredRenderMs: number;
  /** Node drawer config overrides */
  nodeConfig: Partial<NodeDrawConfig>;
  /** Edge drawer config overrides */
  edgeConfig: Partial<EdgeDrawConfig>;
}

export const DEFAULT_RENDERER_CONFIG: CanvasGraphRendererConfig = {
  darkMode: true,
  backgroundColor: null,
  gridDotColor: 'rgba(255, 255, 255, 0.04)',
  gridSpacing: 32,
  gridDotRadius: 1,
  showGrid: true,
  deferredRenderMs: 150,
  nodeConfig: {},
  edgeConfig: {},
};

export interface ViewportTransform {
  x: number;    // pan offset X
  y: number;    // pan offset Y
  zoom: number; // scale factor
}

export interface RenderStats {
  frameTime: number;       // ms for last render
  nodeCount: number;
  edgeCount: number;
  canvasWidth: number;
  canvasHeight: number;
  isDeferred: boolean;     // currently showing deferred (CSS transform) frame
  renderCount: number;     // total full renders since creation
}

// ============================================================================
// CANVAS GRAPH RENDERER
// ============================================================================

export class CanvasGraphRenderer {

  // ── Canvas elements ──
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bufferCanvas: HTMLCanvasElement | null = null;
  private bufferCtx: CanvasRenderingContext2D | null = null;

  // ── Drawers ──
  private nodeDrawer: CanvasNodeDrawer;
  private edgeDrawer: CanvasEdgeDrawer;

  // ── Config ──
  private config: CanvasGraphRendererConfig;

  // ── Data ──
  private nodes: NodeProjector[] = [];
  private edges: EdgeProjector[] = [];

  // ── Viewport ──
  private transform: ViewportTransform = { x: 0, y: 0, zoom: 1 };

  // ── Deferred rendering state ──
  private deferredTimer: ReturnType<typeof setTimeout> | null = null;
  private isDeferred = false;
  private lastFullRenderTransform: ViewportTransform = { x: 0, y: 0, zoom: 1 };

  // ── Stats ──
  private _renderCount = 0;
  private _lastFrameTime = 0;

  // ── DPR ──
  private dpr: number;

  // ── Destroyed flag ──
  private destroyed = false;

  constructor(
    canvas: HTMLCanvasElement,
    config: Partial<CanvasGraphRendererConfig> = {},
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('CanvasGraphRenderer: failed to get 2d context');
    this.ctx = ctx;

    this.config = { ...DEFAULT_RENDERER_CONFIG, ...config };
    this.dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    // Initialize drawers
    this.nodeDrawer = new CanvasNodeDrawer(this.ctx, {
      ...this.config.nodeConfig,
      darkMode: this.config.darkMode,
      dpr: this.dpr,
    });

    this.edgeDrawer = new CanvasEdgeDrawer(this.ctx, {
      ...this.config.edgeConfig,
      darkMode: this.config.darkMode,
      dpr: this.dpr,
    });

    // Initialize buffer canvas for resize strategy
    this.initBufferCanvas();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PUBLIC API
  // ══════════════════════════════════════════════════════════════════════════

  /** Set graph data. Does NOT trigger render — call render() after. */
  setData(nodes: NodeProjector[], edges: EdgeProjector[]): void {
    this.nodes = nodes;
    this.edges = edges;
  }

  /** Update a single node's projector (for hover/selection changes) */
  updateNode(id: string, updates: Partial<NodeProjector>): void {
    const idx = this.nodes.findIndex(n => n.entityId === id);
    if (idx >= 0) {
      this.nodes[idx] = { ...this.nodes[idx], ...updates };
    }
  }

  /** Update config (e.g. dark mode change) */
  setConfig(updates: Partial<CanvasGraphRendererConfig>): void {
    this.config = { ...this.config, ...updates };

    this.nodeDrawer.setConfig({
      ...this.config.nodeConfig,
      darkMode: this.config.darkMode,
      dpr: this.dpr,
    });

    this.edgeDrawer.setConfig({
      ...this.config.edgeConfig,
      darkMode: this.config.darkMode,
      dpr: this.dpr,
      zoom: this.transform.zoom,
    });
  }

  /** Set viewport transform. Call render() or applyTransform() after. */
  setTransform(transform: ViewportTransform): void {
    this.transform = { ...transform };
  }

  /** Get current viewport transform */
  getTransform(): ViewportTransform {
    return { ...this.transform };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // RENDERING
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Full render — Plottable's Plot._paint pattern.
   *
   * Order (painter's algorithm):
   *   1. Clear canvas
   *   2. Draw background grid
   *   3. Apply viewport transform
   *   4. Draw edges (back layer)
   *   5. Draw nodes (front layer)
   *   6. Reset transform
   *
   * This is the "expensive" operation. During pan/zoom, use
   * applyTransform() instead for instant visual feedback.
   */
  render(): void {
    if (this.destroyed) return;

    const t0 = performance.now();
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    // ── 1. Clear ──
    ctx.clearRect(0, 0, w, h);

    // ── 2. Background ──
    if (this.config.backgroundColor) {
      ctx.fillStyle = this.config.backgroundColor;
      ctx.fillRect(0, 0, w, h);
    }

    // ── 3. Grid (drawn in screen space, before transform) ──
    if (this.config.showGrid) {
      this.drawGrid();
    }

    // ── 4. Apply viewport transform ──
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.translate(this.transform.x, this.transform.y);
    ctx.scale(this.transform.zoom, this.transform.zoom);

    // Update edge drawer zoom for label visibility
    this.edgeDrawer.setConfig({ zoom: this.transform.zoom });

    // ── 5. Draw edges (back layer) ──
    this.edgeDrawer.drawAll(this.edges);

    // ── 6. Draw nodes (front layer) ──
    this.nodeDrawer.drawAll(this.nodes);

    // ── 7. Reset transform ──
    ctx.restore();

    // ── Stats ──
    this._lastFrameTime = performance.now() - t0;
    this._renderCount++;
    this.isDeferred = false;
    this.lastFullRenderTransform = { ...this.transform };

    // Reset CSS transform (in case we were in deferred mode)
    this.canvas.style.transform = '';
    this.canvas.style.transformOrigin = '';
  }

  /**
   * Deferred rendering — Plottable's XYPlot pattern.
   *
   * During pan/zoom interaction:
   *   1. Apply CSS transform on the canvas element (instant, no re-render)
   *   2. Debounce: after interaction stops, do full render at new resolution
   *
   * This gives the user instant visual feedback (slightly blurry during
   * interaction) followed by a crisp re-render once they stop.
   */
  applyTransform(newTransform: ViewportTransform): void {
    if (this.destroyed) return;

    // Compute delta from last full render
    const last = this.lastFullRenderTransform;
    const dx = (newTransform.x - last.x) * this.dpr;
    const dy = (newTransform.y - last.y) * this.dpr;
    const scale = newTransform.zoom / last.zoom;

    // Apply CSS transform for instant feedback
    this.canvas.style.transformOrigin = '0 0';
    this.canvas.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;

    // Update stored transform
    this.transform = { ...newTransform };
    this.isDeferred = true;

    // Debounce full render
    if (this.deferredTimer) clearTimeout(this.deferredTimer);
    this.deferredTimer = setTimeout(() => {
      this.renderDeferred();
    }, this.config.deferredRenderMs);
  }

  /**
   * Execute the deferred full render.
   * Called automatically after pan/zoom debounce, or manually.
   */
  renderDeferred(): void {
    if (this.destroyed) return;
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer);
      this.deferredTimer = null;
    }
    this.render();
  }

  // ══════════════════════════════════════════════════════════════════════════
  // RESIZE — Plottable's Plot.setBounds buffer canvas strategy
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Handle canvas resize with buffer strategy.
   *
   * Plottable's approach (Plot.setBounds):
   *   1. Copy current canvas → buffer canvas (1:1)
   *   2. Resize main canvas (clears it)
   *   3. Draw buffer onto main canvas scaled to new size
   *   4. Schedule full re-render (deferred)
   *
   * User sees: scaled version of old content immediately,
   * then crisp new content after deferred render completes.
   * No white/black flash during drag-resize.
   */
  handleResize(width: number, height: number): void {
    if (this.destroyed) return;

    const dprW = Math.round(width * this.dpr);
    const dprH = Math.round(height * this.dpr);

    // Skip if size unchanged
    if (this.canvas.width === dprW && this.canvas.height === dprH) return;

    // ── Step 1: Copy current canvas to buffer ──
    this.copyToBuffer();

    // ── Step 2: Resize main canvas (this clears it) ──
    this.canvas.width = dprW;
    this.canvas.height = dprH;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;

    // ── Step 3: Draw buffer scaled to new size ──
    this.drawBufferScaled();

    // ── Step 4: Schedule full re-render ──
    if (this.deferredTimer) clearTimeout(this.deferredTimer);
    this.deferredTimer = setTimeout(() => {
      this.render();
    }, this.config.deferredRenderMs);
  }

  /**
   * Set canvas size without buffer strategy (initial setup).
   */
  setSize(width: number, height: number): void {
    const dprW = Math.round(width * this.dpr);
    const dprH = Math.round(height * this.dpr);
    this.canvas.width = dprW;
    this.canvas.height = dprH;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // HIT TESTING — delegates to drawers
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Find the node at a screen-space point.
   * Transforms screen coords to graph space, then tests nodes.
   */
  nodeAtPoint(screenX: number, screenY: number): NodeProjector | null {
    const graphPoint = this.screenToGraph(screenX, screenY);

    // Test in reverse order (topmost first = selected/highlighted nodes)
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const node = this.nodes[i];
      if (this.nodeDrawer.hitTest(graphPoint, node)) {
        return node;
      }
    }
    return null;
  }

  /**
   * Find the edge nearest to a screen-space point.
   */
  edgeAtPoint(screenX: number, screenY: number): EdgeProjector | null {
    const graphPoint = this.screenToGraph(screenX, screenY);
    const result = this.edgeDrawer.findNearest(graphPoint, this.edges);
    return result?.edge ?? null;
  }

  /**
   * Convert screen coordinates to graph space.
   */
  screenToGraph(screenX: number, screenY: number): { x: number; y: number } {
    return {
      x: (screenX - this.transform.x) / this.transform.zoom,
      y: (screenY - this.transform.y) / this.transform.zoom,
    };
  }

  /**
   * Convert graph coordinates to screen space.
   */
  graphToScreen(graphX: number, graphY: number): { x: number; y: number } {
    return {
      x: graphX * this.transform.zoom + this.transform.x,
      y: graphY * this.transform.zoom + this.transform.y,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // VIEWPORT OPERATIONS
  // ══════════════════════════════════════════════════════════════════════════

  /** Zoom to fit all nodes with padding */
  fitView(padding: number = 0.15): ViewportTransform | null {
    if (this.nodes.length === 0) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of this.nodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x > maxX) maxX = n.x;
      if (n.y > maxY) maxY = n.y;
    }

    const graphW = maxX - minX || 1;
    const graphH = maxY - minY || 1;
    const canvasW = this.canvas.width / this.dpr;
    const canvasH = this.canvas.height / this.dpr;

    const scaleX = canvasW / (graphW * (1 + padding * 2));
    const scaleY = canvasH / (graphH * (1 + padding * 2));
    const zoom = Math.min(scaleX, scaleY, 4);

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const transform: ViewportTransform = {
      x: canvasW / 2 - cx * zoom,
      y: canvasH / 2 - cy * zoom,
      zoom,
    };

    this.setTransform(transform);
    return transform;
  }

  /** Center on a specific graph-space point */
  centerOn(graphX: number, graphY: number, zoom?: number): void {
    const canvasW = this.canvas.width / this.dpr;
    const canvasH = this.canvas.height / this.dpr;
    const z = zoom ?? this.transform.zoom;

    this.setTransform({
      x: canvasW / 2 - graphX * z,
      y: canvasH / 2 - graphY * z,
      zoom: z,
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // STATS
  // ══════════════════════════════════════════════════════════════════════════

  getStats(): RenderStats {
    return {
      frameTime: this._lastFrameTime,
      nodeCount: this.nodes.length,
      edgeCount: this.edges.length,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      isDeferred: this.isDeferred,
      renderCount: this._renderCount,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CLEANUP
  // ══════════════════════════════════════════════════════════════════════════

  destroy(): void {
    this.destroyed = true;
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer);
      this.deferredTimer = null;
    }
    this.nodes = [];
    this.edges = [];
    this.bufferCanvas = null;
    this.bufferCtx = null;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PRIVATE
  // ══════════════════════════════════════════════════════════════════════════

  private initBufferCanvas(): void {
    if (typeof document === 'undefined') return;
    this.bufferCanvas = document.createElement('canvas');
    this.bufferCtx = this.bufferCanvas.getContext('2d');
  }

  /**
   * Copy main canvas → buffer canvas (Plottable's Plot.setBounds step 1)
   */
  private copyToBuffer(): void {
    if (!this.bufferCanvas || !this.bufferCtx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (w === 0 || h === 0) return;

    this.bufferCanvas.width = w;
    this.bufferCanvas.height = h;
    this.bufferCtx.clearRect(0, 0, w, h);
    this.bufferCtx.drawImage(this.canvas, 0, 0);
  }

  /**
   * Draw buffer canvas scaled to current main canvas size
   * (Plottable's Plot.setBounds step 3)
   */
  private drawBufferScaled(): void {
    if (!this.bufferCanvas || !this.bufferCtx) return;
    const bw = this.bufferCanvas.width;
    const bh = this.bufferCanvas.height;
    if (bw === 0 || bh === 0) return;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // Draw buffer scaled to fill new canvas size
    ctx.drawImage(
      this.bufferCanvas,
      0, 0, bw, bh,
      0, 0, this.canvas.width, this.canvas.height,
    );
  }

  /**
   * Draw background grid dots (in screen space)
   */
  private drawGrid(): void {
    const ctx = this.ctx;
    const cfg = this.config;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const spacing = cfg.gridSpacing * this.dpr;
    const radius = cfg.gridDotRadius * this.dpr;

    // Offset grid by viewport pan for parallax effect
    const offsetX = (this.transform.x * this.dpr) % spacing;
    const offsetY = (this.transform.y * this.dpr) % spacing;

    ctx.fillStyle = cfg.gridDotColor;

    for (let x = offsetX; x < w; x += spacing) {
      for (let y = offsetY; y < h; y += spacing) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}