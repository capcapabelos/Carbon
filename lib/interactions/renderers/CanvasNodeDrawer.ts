// ============================================================================
// lib/interactions/renderers/CanvasNodeDrawer.ts — v2.0 System 4: Scale-Driven
// ============================================================================
//
// v2.0 changes:
//   ✅ NodeProjector gains scaledRadius, scaledOpacity, heatColor
//   ✅ drawNodeBody uses scaledRadius instead of cfg.nodeRadius
//   ✅ drawNodeBody uses scaledOpacity for non-dimmed alpha
//   ✅ heatColor applied as subtle inner glow when present
//   ✅ drawConfidenceArc, drawLabel, drawConnectionBadge, drawNewIndicator
//      all use scaledRadius for positioning
//   ✅ hitTest uses scaledRadius
//   ✅ cfg.nodeRadius remains as FALLBACK when scaledRadius is 0/undefined
//
// ============================================================================

// ============================================================================
// TYPES
// ============================================================================

export interface NodeProjector {
  entityId: string;
  x: number;
  y: number;
  label: string;
  typeId: string;
  typeColor: string;
  typeIcon: string;
  typeName: string;
  confidence: number;
  connectionCount: number;
  isSelected: boolean;
  isHighlighted: boolean;
  isDimmed: boolean;
  isNew: boolean;
  isHovered: boolean;
  description?: string | null;
  // ── v2.0: Scale-driven visual properties ──
  /** Node radius computed by ConnectionScale (0 = use config default) */
  scaledRadius?: number;
  /** Opacity computed by ConfidenceScale (0 = use default logic) */
  scaledOpacity?: number;
  /** Heat color from ActivityHeatScale (null = no heat overlay) */
  heatColor?: string | null;
}

export interface NodeDrawConfig {
  /** Base node radius in px (fallback when scaledRadius not set) */
  nodeRadius: number;
  fontFamily: string;
  labelFontSize: number;
  badgeFontSize: number;
  darkMode: boolean;
  dpr: number;
  selectionColor: string;
  selectionGlowRadius: number;
  showConfidence: boolean;
  showConnectionBadge: boolean;
  /** Show activity heat glow */
  showHeatGlow: boolean;
  minLabelWidth: number;
  maxLabelWidth: number;
}

export const DEFAULT_NODE_CONFIG: NodeDrawConfig = {
  nodeRadius: 28,
  fontFamily: "'DM Sans', -apple-system, sans-serif",
  labelFontSize: 11,
  badgeFontSize: 9,
  darkMode: true,
  dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
  selectionColor: '#4FC3F7',
  selectionGlowRadius: 12,
  showConfidence: true,
  showConnectionBadge: true,
  showHeatGlow: false,
  minLabelWidth: 60,
  maxLabelWidth: 120,
};

// ============================================================================
// HELPERS
// ============================================================================

/** Get the effective radius for a node (scale-driven or fallback) */
function effectiveRadius(node: NodeProjector, fallback: number): number {
  return (node.scaledRadius && node.scaledRadius > 0) ? node.scaledRadius : fallback;
}

/** Get the effective opacity for a node */
function effectiveOpacity(node: NodeProjector): number {
  if (node.isDimmed) return 0.25;
  return (node.scaledOpacity && node.scaledOpacity > 0) ? node.scaledOpacity : 1;
}

function hexagonPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 6;
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function roundedHexagonPath(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, r: number, cornerRadius: number,
): void {
  const vertices: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 6;
    vertices.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const [x0, y0] = vertices[i];
    const [x1, y1] = vertices[(i + 1) % 6];
    const [x2, y2] = vertices[(i + 2) % 6];
    if (i === 0) ctx.moveTo((x0 + x1) / 2, (y0 + y1) / 2);
    ctx.arcTo(x1, y1, x2, y2, cornerRadius);
  }
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 1 && ctx.measureText(truncated + '…').width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return truncated + '…';
}

function darkenColor(hex: string, factor: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgb(${Math.round(r * factor)}, ${Math.round(g * factor)}, ${Math.round(b * factor)})`;
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ============================================================================
// CANVAS NODE DRAWER
// ============================================================================

export class CanvasNodeDrawer {

  private ctx: CanvasRenderingContext2D;
  private config: NodeDrawConfig;

  constructor(ctx: CanvasRenderingContext2D, config: Partial<NodeDrawConfig> = {}) {
    this.ctx = ctx;
    this.config = { ...DEFAULT_NODE_CONFIG, ...config };
  }

  setConfig(updates: Partial<NodeDrawConfig>): void {
    this.config = { ...this.config, ...updates };
  }

  /**
   * Draw all nodes in a single frame.
   * Passes (painter's algorithm):
   *   1. Selection glows
   *   2-4. Node bodies (dimmed → normal → highlighted)
   *   5. Heat glows (activity visualization)
   *   6. Confidence arcs
   *   7. Labels
   *   8. Badges
   *   9. New indicator dots
   *   10. Hover tooltip
   */
  drawAll(nodes: NodeProjector[]): void {
    const ctx = this.ctx;
    const cfg = this.config;

    const sorted = [...nodes].sort((a, b) => {
      const aZ = a.isDimmed ? 0 : a.isHighlighted ? 2 : a.isSelected ? 3 : 1;
      const bZ = b.isDimmed ? 0 : b.isHighlighted ? 2 : b.isSelected ? 3 : 1;
      return aZ - bZ;
    });

    // ── Pass 1: Selection glows ──
    ctx.save();
    for (const node of sorted) {
      if (!node.isSelected) continue;
      this.drawSelectionGlow(node);
    }
    ctx.restore();

    // ── Pass 2-4: Node bodies ──
    ctx.save();
    for (const node of sorted) {
      this.drawNodeBody(node);
    }
    ctx.restore();

    // ── Pass 5: Heat glows ──
    if (cfg.showHeatGlow) {
      ctx.save();
      for (const node of sorted) {
        if (node.isDimmed || !node.heatColor) continue;
        this.drawHeatGlow(node);
      }
      ctx.restore();
    }

    // ── Pass 6: Confidence arcs ──
    if (cfg.showConfidence) {
      ctx.save();
      for (const node of sorted) {
        if (node.isDimmed) continue;
        this.drawConfidenceArc(node);
      }
      ctx.restore();
    }

    // ── Pass 7: Labels ──
    ctx.save();
    ctx.font = `500 ${cfg.labelFontSize}px ${cfg.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const node of sorted) {
      this.drawLabel(node);
    }
    ctx.restore();

    // ── Pass 8: Connection badges ──
    if (cfg.showConnectionBadge) {
      ctx.save();
      ctx.font = `600 ${cfg.badgeFontSize}px 'JetBrains Mono', monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const node of sorted) {
        if (node.isDimmed || node.connectionCount === 0) continue;
        this.drawConnectionBadge(node);
      }
      ctx.restore();
    }

    // ── Pass 9: New indicator dots ──
    ctx.save();
    for (const node of sorted) {
      if (!node.isNew || node.isDimmed) continue;
      this.drawNewIndicator(node);
    }
    ctx.restore();

    // ── Pass 10: Hover tooltip ──
    const hovered = nodes.find(n => n.isHovered);
    if (hovered) {
      ctx.save();
      this.drawHoverTooltip(hovered);
      ctx.restore();
    }
  }

  /** Draw a single node (for incremental updates) */
  drawOne(node: NodeProjector): void {
    if (node.isSelected) this.drawSelectionGlow(node);
    this.drawNodeBody(node);
    if (this.config.showHeatGlow && !node.isDimmed && node.heatColor) this.drawHeatGlow(node);
    if (this.config.showConfidence && !node.isDimmed) this.drawConfidenceArc(node);

    const ctx = this.ctx;
    const cfg = this.config;
    ctx.font = `500 ${cfg.labelFontSize}px ${cfg.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    this.drawLabel(node);

    if (cfg.showConnectionBadge && !node.isDimmed && node.connectionCount > 0) {
      ctx.font = `600 ${cfg.badgeFontSize}px 'JetBrains Mono', monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      this.drawConnectionBadge(node);
    }

    if (node.isNew && !node.isDimmed) this.drawNewIndicator(node);
    if (node.isHovered) this.drawHoverTooltip(node);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PRIVATE DRAW METHODS
  // ══════════════════════════════════════════════════════════════════════════

  private drawSelectionGlow(node: NodeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;
    const r = effectiveRadius(node, cfg.nodeRadius);

    ctx.save();
    ctx.shadowColor = hexToRgba(cfg.selectionColor, 0.5);
    ctx.shadowBlur = cfg.selectionGlowRadius;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;

    hexagonPath(ctx, node.x, node.y, r + 4);
    ctx.fillStyle = hexToRgba(cfg.selectionColor, 0.15);
    ctx.fill();

    ctx.shadowBlur = 0;
    hexagonPath(ctx, node.x, node.y, r + 2);
    ctx.strokeStyle = hexToRgba(cfg.selectionColor, 0.8);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }

  private drawNodeBody(node: NodeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;
    const r = effectiveRadius(node, cfg.nodeRadius);
    const alpha = effectiveOpacity(node);

    ctx.save();
    ctx.globalAlpha = alpha;

    // Background fill
    roundedHexagonPath(ctx, node.x, node.y, r, 4);

    if (cfg.darkMode) {
      ctx.fillStyle = node.isDimmed
        ? 'rgba(15, 17, 23, 0.8)'
        : darkenColor(node.typeColor, 0.15);
    } else {
      ctx.fillStyle = node.isDimmed
        ? 'rgba(240, 242, 245, 0.8)'
        : hexToRgba(node.typeColor, 0.08);
    }
    ctx.fill();

    // Border
    roundedHexagonPath(ctx, node.x, node.y, r, 4);
    ctx.strokeStyle = node.isHighlighted
      ? hexToRgba(node.typeColor, 0.9)
      : hexToRgba(node.typeColor, node.isDimmed ? 0.1 : 0.35);
    ctx.lineWidth = node.isHighlighted ? 2 : 1;
    ctx.stroke();

    // Type icon in center
    ctx.font = `${Math.round(r * 0.5)}px ${cfg.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = node.isDimmed
      ? (cfg.darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)')
      : hexToRgba(node.typeColor, 0.8);
    ctx.fillText(node.typeIcon, node.x, node.y - 2);

    ctx.restore();
  }

  /** v2.0: Activity heat glow — subtle radial gradient behind node */
  private drawHeatGlow(node: NodeProjector): void {
    if (!node.heatColor) return;
    const ctx = this.ctx;
    const cfg = this.config;
    const r = effectiveRadius(node, cfg.nodeRadius);

    const gradient = ctx.createRadialGradient(
      node.x, node.y, r * 0.5,
      node.x, node.y, r * 1.8,
    );
    gradient.addColorStop(0, hexToRgba(node.heatColor, 0.15));
    gradient.addColorStop(1, hexToRgba(node.heatColor, 0));

    ctx.beginPath();
    ctx.arc(node.x, node.y, r * 1.8, 0, Math.PI * 2);
    ctx.fillStyle = gradient;
    ctx.fill();
  }

  private drawConfidenceArc(node: NodeProjector): void {
    const ctx = this.ctx;
    const r = effectiveRadius(node, this.config.nodeRadius) + 3;

    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + (Math.PI * 2 * node.confidence);

    ctx.beginPath();
    ctx.arc(node.x, node.y, r, startAngle, endAngle);
    ctx.strokeStyle = hexToRgba(node.typeColor, 0.4);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(node.typeColor, 0.08);
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private drawLabel(node: NodeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;
    const r = effectiveRadius(node, cfg.nodeRadius);
    const y = node.y + r + 8;
    const alpha = effectiveOpacity(node);

    ctx.save();
    ctx.globalAlpha = alpha;

    const label = truncateText(ctx, node.label, cfg.maxLabelWidth);
    ctx.fillStyle = cfg.darkMode ? '#e4e6eb' : '#1a1d26';
    ctx.fillText(label, node.x, y);

    if (!node.isDimmed) {
      ctx.font = `400 ${cfg.badgeFontSize}px ${cfg.fontFamily}`;
      ctx.fillStyle = cfg.darkMode ? '#555968' : '#9298a8';
      ctx.fillText(node.typeName, node.x, y + cfg.labelFontSize + 2);
    }

    ctx.restore();
  }

  private drawConnectionBadge(node: NodeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;
    const r = effectiveRadius(node, cfg.nodeRadius);

    const bx = node.x + r * 0.7;
    const by = node.y - r * 0.7;
    const br = 8;

    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fillStyle = cfg.darkMode ? '#151821' : '#f8f9fb';
    ctx.fill();
    ctx.strokeStyle = hexToRgba(node.typeColor, 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = cfg.darkMode ? '#8b8fa3' : '#5f6577';
    const text = node.connectionCount > 99 ? '99+' : String(node.connectionCount);
    ctx.fillText(text, bx, by);
  }

  private drawNewIndicator(node: NodeProjector): void {
    const ctx = this.ctx;
    const r = effectiveRadius(node, this.config.nodeRadius);

    const dx = node.x - r * 0.7;
    const dy = node.y - r * 0.7;

    ctx.beginPath();
    ctx.arc(dx, dy, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#4FC3F7';
    ctx.fill();

    ctx.shadowColor = 'rgba(79, 195, 247, 0.6)';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(dx, dy, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  private drawHoverTooltip(node: NodeProjector): void {
    const ctx = this.ctx;
    const cfg = this.config;
    const r = effectiveRadius(node, cfg.nodeRadius);

    const tooltipW = 160;
    const tooltipH = node.description ? 52 : 32;
    const tx = node.x - tooltipW / 2;
    const ty = node.y - r - tooltipH - 12;
    const borderRadius = 8;

    ctx.beginPath();
    ctx.roundRect(tx, ty, tooltipW, tooltipH, borderRadius);
    ctx.fillStyle = cfg.darkMode ? 'rgba(15, 17, 23, 0.95)' : 'rgba(255, 255, 255, 0.97)';
    ctx.fill();
    ctx.strokeStyle = cfg.darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const arrowX = node.x;
    const arrowY = ty + tooltipH;
    ctx.beginPath();
    ctx.moveTo(arrowX - 6, arrowY);
    ctx.lineTo(arrowX, arrowY + 6);
    ctx.lineTo(arrowX + 6, arrowY);
    ctx.closePath();
    ctx.fillStyle = cfg.darkMode ? 'rgba(15, 17, 23, 0.95)' : 'rgba(255, 255, 255, 0.97)';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.font = `600 ${cfg.labelFontSize}px ${cfg.fontFamily}`;
    ctx.fillStyle = cfg.darkMode ? '#e4e6eb' : '#1a1d26';
    const name = truncateText(ctx, node.label, tooltipW - 16);
    ctx.fillText(name, tx + 8, ty + 8);

    ctx.font = `400 ${cfg.badgeFontSize}px 'JetBrains Mono', monospace`;
    ctx.fillStyle = cfg.darkMode ? '#555968' : '#9298a8';
    ctx.fillText(
      `${node.typeName} · ${Math.round(node.confidence * 100)}% · ${node.connectionCount} links`,
      tx + 8, ty + 8 + cfg.labelFontSize + 3,
    );

    if (node.description) {
      ctx.font = `400 ${cfg.badgeFontSize}px ${cfg.fontFamily}`;
      ctx.fillStyle = cfg.darkMode ? '#8b8fa3' : '#5f6577';
      const desc = truncateText(ctx, node.description, tooltipW - 16);
      ctx.fillText(desc, tx + 8, ty + 8 + cfg.labelFontSize + 3 + cfg.badgeFontSize + 4);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // HIT TESTING
  // ══════════════════════════════════════════════════════════════════════════

  /** Circular hit test (uses scaledRadius when available) */
  hitTest(point: { x: number; y: number }, node: NodeProjector): boolean {
    const r = effectiveRadius(node, this.config.nodeRadius);
    const dx = point.x - node.x;
    const dy = point.y - node.y;
    return (dx * dx + dy * dy) <= (r * r);
  }
}