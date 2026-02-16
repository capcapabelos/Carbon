// ============================================================================
// lib/interactions/renderers/CanvasEdgeDrawer.ts — v2.0 System 4: Scale-Driven
// ============================================================================
//
// v2.0 changes:
//   ✅ EdgeProjector gains scaledWidth, scaledOpacity
//   ✅ drawEdgePath uses scaledWidth instead of cfg.lineWidth + strengthBonus
//   ✅ drawEdgePath uses scaledOpacity instead of hardcoded alpha
//   ✅ Fallback to config defaults when scaled values not set
//
// ============================================================================

// ============================================================================
// TYPES
// ============================================================================

export interface EdgeProjector {
  linkId: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  relationship: string;
  strength: number;
  sourceColor: string;
  targetColor: string;
  isHighlighted: boolean;
  isDimmed: boolean;
  isHovered: boolean;
  // ── v2.0: Scale-driven visual properties ──
  /** Edge width computed by StrengthScale (0 = use config default) */
  scaledWidth?: number;
  /** Edge opacity computed by StrengthScale (0 = use default logic) */
  scaledOpacity?: number;
}

export interface EdgeDrawConfig {
  lineWidth: number;
  highlightLineWidth: number;
  fontFamily: string;
  labelFontSize: number;
  darkMode: boolean;
  dpr: number;
  showArrows: boolean;
  showLabels: boolean;
  labelZoomThreshold: number;
  zoom: number;
  curveIntensity: number;
  edgeColor: string;
  edgeColorLight: string;
  arrowSize: number;
  nodeRadius: number;
}

export const DEFAULT_EDGE_CONFIG: EdgeDrawConfig = {
  lineWidth: 1,
  highlightLineWidth: 2,
  fontFamily: "'DM Sans', -apple-system, sans-serif",
  labelFontSize: 9,
  darkMode: true,
  dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
  showArrows: true,
  showLabels: true,
  labelZoomThreshold: 0.6,
  zoom: 1,
  curveIntensity: 0.2,
  edgeColor: 'rgba(255, 255, 255, 0.12)',
  edgeColorLight: 'rgba(0, 0, 0, 0.12)',
  arrowSize: 6,
  nodeRadius: 28,
};

// ============================================================================
// HELPERS
// ============================================================================

/** Get effective edge width (scale-driven or fallback) */
function effectiveWidth(edge: EdgeProjector, cfg: EdgeDrawConfig): number {
  if (edge.isHighlighted || edge.isHovered) return cfg.highlightLineWidth;
  return (edge.scaledWidth && edge.scaledWidth > 0) ? edge.scaledWidth : cfg.lineWidth;
}

/** Get effective edge alpha (scale-driven or fallback) */
function effectiveAlpha(edge: EdgeProjector): number {
  if (edge.isDimmed) return 0.06;
  if (edge.isHighlighted || edge.isHovered) return 0.7;
  return (edge.scaledOpacity && edge.scaledOpacity > 0) ? edge.scaledOpacity : 0.2;
}

interface Vec2 { x: number; y: number; }

function computeControlPoint(src: Vec2, tgt: Vec2, intensity: number): Vec2 {
  const mx = (src.x + tgt.x) / 2;
  const my = (src.y + tgt.y) / 2;
  const dx = tgt.x - src.x;
  const dy = tgt.y - src.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1) return { x: mx, y: my };
  const nx = -dy / len;
  const ny = dx / len;
  return { x: mx + nx * len * intensity, y: my + ny * len * intensity };
}

function bezierPoint(src: Vec2, ctrl: Vec2, tgt: Vec2, t: number): Vec2 {
  const u = 1 - t;
  return {
    x: u * u * src.x + 2 * u * t * ctrl.x + t * t * tgt.x,
    y: u * u * src.y + 2 * u * t * ctrl.y + t * t * tgt.y,
  };
}

function bezierTangent(src: Vec2, ctrl: Vec2, tgt: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const dx = 2 * u * (ctrl.x - src.x) + 2 * t * (tgt.x - ctrl.x);
  const dy = 2 * u * (ctrl.y - src.y) + 2 * t * (tgt.y - ctrl.y);
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 0.001) return { x: 1, y: 0 };
  return { x: dx / len, y: dy / len };
}

function edgeEndpoint(src: Vec2, tgt: Vec2, nodeRadius: number): Vec2 {
  const dx = tgt.x - src.x;
  const dy = tgt.y - src.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1) return tgt;
  return { x: tgt.x - (dx / len) * nodeRadius, y: tgt.y - (dy / len) * nodeRadius };
}

function hexToRgba(hex: string, alpha: number): string {
  if (hex.startsWith('rgba') || hex.startsWith('rgb')) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ============================================================================
// CANVAS EDGE DRAWER
// ============================================================================

export class CanvasEdgeDrawer {

  private ctx: CanvasRenderingContext2D;
  private config: EdgeDrawConfig;

  constructor(ctx: CanvasRenderingContext2D, config: Partial<EdgeDrawConfig> = {}) {
    this.ctx = ctx;
    this.config = { ...DEFAULT_EDGE_CONFIG, ...config };
  }

  setConfig(updates: Partial<EdgeDrawConfig>): void {
    this.config = { ...this.config, ...updates };
  }

  /**
   * Draw all edges in a single frame.
   * Pass order:
   *   1-3. Edge paths (dimmed → normal → highlighted)
   *   4. Arrows
   *   5. Labels
   */
  drawAll(edges: EdgeProjector[]): void {
    const ctx = this.ctx;
    const cfg = this.config;

    const sorted = [...edges].sort((a, b) => {
      const aZ = a.isDimmed ? 0 : a.isHighlighted ? 2 : a.isHovered ? 3 : 1;
      const bZ = b.isDimmed ? 0 : b.isHighlighted ? 2 : b.isHovered ? 3 : 1;
      return aZ - bZ;
    });

    // ── Pass 1-3: Edge paths ──
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const edge of sorted) {
      this.drawEdgePath(edge);
    }
    ctx.restore();

    // ── Pass 4: Arrows ──
    if (cfg.showArrows) {
      ctx.save();
      for (const edge of sorted) {
        if (edge.isDimmed) continue;
        this.drawArrow(edge);
      }
      ctx.restore();
    }

    // ── Pass 5: Labels ──
    const showLabels = cfg.showLabels && cfg.zoom >= cfg.labelZoomThreshold;
    if (showLabels) {
      ctx.save();
      ctx.font = `400 ${cfg.labelFontSize}px ${cfg.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const edge of sorted) {
        if (edge.isDimmed) continue;
        if (edge.isHighlighted || edge.isHovered || cfg.zoom >= 1.0) {
          this.drawLabel(edge);
        }
      }
      ctx.restore();
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PRIVATE DRAW METHODS
  // ══════════════════════════════════════════════════════════════════════════

  private drawEdgePath(edge: EdgeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;

    const src: Vec2 = { x: edge.sourceX, y: edge.sourceY };
    const tgt: Vec2 = { x: edge.targetX, y: edge.targetY };
    const tgtEdge = edgeEndpoint(src, tgt, cfg.nodeRadius);
    const srcEdge = edgeEndpoint(tgt, src, cfg.nodeRadius);
    const ctrl = computeControlPoint(srcEdge, tgtEdge, cfg.curveIntensity);

    // v2.0: Scale-driven width and alpha
    const alpha = effectiveAlpha(edge);
    const width = effectiveWidth(edge, cfg);

    if (edge.isHighlighted || edge.isHovered) {
      const gradient = ctx.createLinearGradient(srcEdge.x, srcEdge.y, tgtEdge.x, tgtEdge.y);
      gradient.addColorStop(0, hexToRgba(edge.sourceColor, alpha));
      gradient.addColorStop(1, hexToRgba(edge.targetColor, alpha));
      ctx.strokeStyle = gradient;
    } else {
      ctx.strokeStyle = cfg.darkMode
        ? `rgba(255, 255, 255, ${alpha})`
        : `rgba(0, 0, 0, ${alpha})`;
    }

    ctx.lineWidth = width;

    ctx.beginPath();
    ctx.moveTo(srcEdge.x, srcEdge.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, tgtEdge.x, tgtEdge.y);
    ctx.stroke();

    if (edge.isHighlighted || edge.isHovered) {
      ctx.save();
      ctx.shadowColor = hexToRgba(edge.targetColor, 0.3);
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.moveTo(srcEdge.x, srcEdge.y);
      ctx.quadraticCurveTo(ctrl.x, ctrl.y, tgtEdge.x, tgtEdge.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawArrow(edge: EdgeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;

    const src: Vec2 = { x: edge.sourceX, y: edge.sourceY };
    const tgt: Vec2 = { x: edge.targetX, y: edge.targetY };
    const tgtEdge = edgeEndpoint(src, tgt, cfg.nodeRadius);
    const srcEdge = edgeEndpoint(tgt, src, cfg.nodeRadius);
    const ctrl = computeControlPoint(srcEdge, tgtEdge, cfg.curveIntensity);

    const arrowT = 0.95;
    const point = bezierPoint(srcEdge, ctrl, tgtEdge, arrowT);
    const tangent = bezierTangent(srcEdge, ctrl, tgtEdge, arrowT);

    const size = cfg.arrowSize;
    const alpha = edge.isHighlighted || edge.isHovered ? 0.6 : 0.25;
    const perpX = -tangent.y;
    const perpY = tangent.x;

    ctx.beginPath();
    ctx.moveTo(point.x + tangent.x * size, point.y + tangent.y * size);
    ctx.lineTo(
      point.x - tangent.x * size * 0.3 + perpX * size * 0.5,
      point.y - tangent.y * size * 0.3 + perpY * size * 0.5,
    );
    ctx.lineTo(
      point.x - tangent.x * size * 0.3 - perpX * size * 0.5,
      point.y - tangent.y * size * 0.3 - perpY * size * 0.5,
    );
    ctx.closePath();

    ctx.fillStyle = cfg.darkMode
      ? `rgba(255, 255, 255, ${alpha})`
      : `rgba(0, 0, 0, ${alpha})`;
    ctx.fill();
  }

  private drawLabel(edge: EdgeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;

    const src: Vec2 = { x: edge.sourceX, y: edge.sourceY };
    const tgt: Vec2 = { x: edge.targetX, y: edge.targetY };
    const tgtEdge = edgeEndpoint(src, tgt, cfg.nodeRadius);
    const srcEdge = edgeEndpoint(tgt, src, cfg.nodeRadius);
    const ctrl = computeControlPoint(srcEdge, tgtEdge, cfg.curveIntensity);
    const mid = bezierPoint(srcEdge, ctrl, tgtEdge, 0.5);

    const text = edge.relationship || '';
    if (!text) return;

    const metrics = ctx.measureText(text);
    const paddingH = 6;
    const paddingV = 3;
    const pillW = metrics.width + paddingH * 2;
    const pillH = cfg.labelFontSize + paddingV * 2;
    const pillX = mid.x - pillW / 2;
    const pillY = mid.y - pillH / 2;

    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = cfg.darkMode ? 'rgba(15, 17, 23, 0.9)' : 'rgba(255, 255, 255, 0.95)';
    ctx.fill();
    ctx.strokeStyle = cfg.darkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)';
    ctx.lineWidth = 0.5;
    ctx.stroke();

    const labelAlpha = edge.isHighlighted || edge.isHovered ? 0.9 : 0.5;
    ctx.fillStyle = cfg.darkMode
      ? `rgba(139, 143, 163, ${labelAlpha})`
      : `rgba(95, 101, 119, ${labelAlpha})`;
    ctx.fillText(text, mid.x, mid.y);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // HIT TESTING
  // ══════════════════════════════════════════════════════════════════════════

  hitTest(point: Vec2, edge: EdgeProjector, threshold: number = 8): boolean {
    const cfg = this.config;
    const src: Vec2 = { x: edge.sourceX, y: edge.sourceY };
    const tgt: Vec2 = { x: edge.targetX, y: edge.targetY };
    const tgtEdge = edgeEndpoint(src, tgt, cfg.nodeRadius);
    const srcEdge = edgeEndpoint(tgt, src, cfg.nodeRadius);
    const ctrl = computeControlPoint(srcEdge, tgtEdge, cfg.curveIntensity);

    const t2 = threshold * threshold;
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = bezierPoint(srcEdge, ctrl, tgtEdge, t);
      const dx = p.x - point.x;
      const dy = p.y - point.y;
      if (dx * dx + dy * dy <= t2) return true;
    }
    return false;
  }

  findNearest(point: Vec2, edges: EdgeProjector[], maxDist: number = 15): { edge: EdgeProjector; distance: number } | null {
    let bestEdge: EdgeProjector | null = null;
    let bestDist = Infinity;

    for (const edge of edges) {
      const cfg = this.config;
      const src: Vec2 = { x: edge.sourceX, y: edge.sourceY };
      const tgt: Vec2 = { x: edge.targetX, y: edge.targetY };

      const minX = Math.min(src.x, tgt.x) - maxDist;
      const maxX = Math.max(src.x, tgt.x) + maxDist;
      const minY = Math.min(src.y, tgt.y) - maxDist;
      const maxY = Math.max(src.y, tgt.y) + maxDist;
      if (point.x < minX || point.x > maxX || point.y < minY || point.y > maxY) continue;

      const tgtEdge = edgeEndpoint(src, tgt, cfg.nodeRadius);
      const srcEdge = edgeEndpoint(tgt, src, cfg.nodeRadius);
      const ctrl = computeControlPoint(srcEdge, tgtEdge, cfg.curveIntensity);

      const steps = 16;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const p = bezierPoint(srcEdge, ctrl, tgtEdge, t);
        const dx = p.x - point.x;
        const dy = p.y - point.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < bestDist) {
          bestDist = dist;
          bestEdge = edge;
        }
      }
    }

    if (bestEdge && bestDist <= maxDist) {
      return { edge: bestEdge, distance: bestDist };
    }
    return null;
  }
}