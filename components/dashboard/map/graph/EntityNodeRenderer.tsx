// components/dashboard/map/graph/EntityNodeRenderer.tsx
// Phase 4 — Rectangular nodes with SVG personality
//
// ★ FIX: Removed e.stopPropagation() from onClick handlers
//   so ReactFlow can detect node clicks and fire onNodeClick.

'use client';

import { memo, useCallback, useMemo, useState } from 'react';
import { Handle, Position, type NodeProps, useStore } from 'reactflow';
import styles from './Graph.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface EntityNodeData {
  entityId: string;
  label: string;
  typeId: string;
  typeName: string;
  description: string | null;
  confidence: number;
  sourceCount: number;
  typeColor: string;
  typeIcon: string;
  category: string | null;
  tags: Array<{ tag: string; category: string }>;
  connectionCount: number;
  isUntyped: boolean;
  propertiesPreview: Array<{ key: string; value: string }>;
  interfaces: string[];
  onSelect?: (entityId: string) => void;
  onHover?: (entityId: string | null) => void;
  isSelected?: boolean;
  isHighlighted?: boolean;
  isDimmed?: boolean;
  isNew?: boolean;
  isExternalHighlight?: boolean;
  activity?: number;
  importance?: number;
}

export interface ClusterNodeData {
  clusterId: string;
  typeId: string;
  typeName: string;
  typeColor: string;
  typeIcon: string;
  entityCount: number;
  totalConnections: number;
  isExpanded: boolean;
  entityIds: string[];
  onToggle?: (clusterId: string) => void;
  isDimmed?: boolean;
}

// ============================================================================
// SHAPE VARIANT BY TYPE
// ============================================================================

type ShapeVariant = 'pill' | 'rounded' | 'sharp' | 'chamfer';

const TYPE_SHAPES: Record<string, ShapeVariant> = {
  person: 'pill', employee: 'pill', contact: 'pill',
  company: 'chamfer', organization: 'chamfer', supplier: 'chamfer', vendor: 'chamfer',
  product: 'rounded', service: 'rounded',
  transaction: 'sharp', payment: 'sharp', order: 'sharp', invoice: 'sharp',
  document: 'sharp', report: 'sharp',
  event: 'rounded', meeting: 'rounded',
  location: 'chamfer', address: 'chamfer',
};

function getShapeVariant(typeId: string): ShapeVariant {
  return TYPE_SHAPES[typeId?.toLowerCase()] || 'rounded';
}

function getShapeRadius(variant: ShapeVariant): string {
  switch (variant) {
    case 'pill': return '16px';
    case 'rounded': return '8px';
    case 'sharp': return '3px';
    case 'chamfer': return '8px 2px';
  }
}

// ============================================================================
// CONTRAST HELPERS
// ============================================================================

function hexToRgb(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  return [
    parseInt(c.substring(0, 2), 16) || 0,
    parseInt(c.substring(2, 4), 16) || 0,
    parseInt(c.substring(4, 6), 16) || 0,
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastText(bg: string): string {
  return luminance(bg) > 0.35 ? '#0d0f14' : '#f0f1f4';
}

function darken(hex: string, amt: number): string {
  const [r, g, b] = hexToRgb(hex);
  const f = 1 - amt;
  return `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`;
}

// ============================================================================
// SIZE
// ============================================================================

function getNodeWidth(label: string): number {
  return Math.max(80, Math.min(200, label.length * 7.5 + 36));
}

// ============================================================================
// MAIN ENTITY NODE
// ============================================================================

function EntityNodeRenderer({ data, selected, id }: NodeProps<EntityNodeData>) {
  const [isHovered, setIsHovered] = useState(false);

  const edgeCount = useStore(
    useCallback((state) => {
      let c = 0;
      for (const e of state.edges) { if (e.source === id || e.target === id) c++; }
      return c;
    }, [id])
  );

  const connCount = data.connectionCount || edgeCount;
  const activity = data.activity ?? 0;
  const variant = useMemo(() => getShapeVariant(data.typeId), [data.typeId]);
  const borderRadius = getShapeRadius(variant);
  const nodeWidth = useMemo(() => getNodeWidth(data.label), [data.label]);
  const color = data.typeColor || '#607D8B';
  const textColor = contrastText(color);

  // ★ FIX: No stopPropagation — let ReactFlow handle click via onNodeClick
  const handleClick = useCallback(() => {
    data.onSelect?.(data.entityId);
  }, [data]);

  const handleMouseEnter = useCallback(() => {
    setIsHovered(true);
    data.onHover?.(data.entityId);
  }, [data]);

  const handleMouseLeave = useCallback(() => {
    setIsHovered(false);
    data.onHover?.(null);
  }, [data]);

  const isActive = selected || data.isSelected;
  const glowSize = isActive ? 12 : isHovered ? 6 : activity > 0.3 ? 3 : 0;

  const nodeClasses = [
    styles.rNode,
    isActive && styles.rNodeSelected,
    data.isHighlighted && styles.rNodeHighlighted,
    data.isDimmed && styles.rNodeDimmed,
    data.isNew && styles.rNodeNew,
    isHovered && styles.rNodeHovered,
    data.isUntyped && styles.rNodeUntyped,
  ].filter(Boolean).join(' ');

  return (
    <div
      className={nodeClasses}
      style={{
        '--n-color': color,
        '--n-text': textColor,
        '--n-glow': glowSize,
        '--n-radius': borderRadius,
        width: nodeWidth,
      } as React.CSSProperties}
      data-entity-id={data.entityId}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {/* Handles */}
      <Handle id="left" type="target" position={Position.Left} className={styles.rHandle} isConnectable={false} />
      <Handle id="right" type="source" position={Position.Right} className={styles.rHandle} isConnectable={false} />
      <Handle id="top" type="target" position={Position.Top} className={styles.rHandle} isConnectable={false} />
      <Handle id="bottom" type="source" position={Position.Bottom} className={styles.rHandle} isConnectable={false} />

      {/* Confidence bar (top edge) */}
      {data.confidence < 0.99 && (
        <div className={styles.rConfBar} style={{
          width: `${data.confidence * 100}%`,
          background: `linear-gradient(90deg, ${color}, transparent)`,
        }} />
      )}

      {/* Icon + Label */}
      <span className={styles.rIcon}>{data.typeIcon}</span>
      <span className={styles.rLabel}>{data.label}</span>

      {/* Connection badge */}
      {(isHovered || isActive) && connCount > 0 && (
        <span className={styles.rBadge}>{connCount}</span>
      )}

      {/* Untyped indicator */}
      {data.isUntyped && <span className={styles.rUntypedDot} title="Untyped">?</span>}

      {/* Type name below (only when hovered/selected) */}
      {(isHovered || isActive) && (
        <div className={styles.rTypePill} style={{ background: darken(color, 0.15), color: textColor }}>
          {data.typeName}
        </div>
      )}

      {/* Tooltip on hover */}
      {isHovered && !data.isDimmed && (
        <div className={styles.rTooltip}>
          <div className={styles.rTooltipHead}>
            <span className={styles.rTooltipDot} style={{ background: color }} />
            <div>
              <div className={styles.rTooltipName}>{data.label}</div>
              <div className={styles.rTooltipType}>{data.typeName} · {Math.round(data.confidence * 100)}%</div>
            </div>
          </div>
          {data.description && <p className={styles.rTooltipDesc}>{data.description}</p>}
          {data.propertiesPreview.length > 0 && (
            <div className={styles.rTooltipProps}>
              {data.propertiesPreview.map(p => (
                <div key={p.key} className={styles.rTooltipProp}>
                  <span className={styles.rTooltipK}>{p.key}</span>
                  <span className={styles.rTooltipV}>{p.value}</span>
                </div>
              ))}
            </div>
          )}
          <div className={styles.rTooltipMeta}>
            <span>{connCount} links</span>
            <span>·</span>
            <span>{data.sourceCount} sources</span>
            {activity > 0 && <><span>·</span><span style={{ color: '#4FC3F7' }}>⚡{Math.round(activity * 100)}%</span></>}
          </div>
          {data.tags.length > 0 && (
            <div className={styles.rTooltipTags}>
              {data.tags.slice(0, 4).map((t, i) => <span key={i} className={styles.rTooltipTag}>{t.tag}</span>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// CLUSTER NODE
// ============================================================================

function ClusterNodeRenderer({ data, id }: NodeProps<ClusterNodeData>) {
  const [isHovered, setIsHovered] = useState(false);
  const color = data.typeColor || '#607D8B';
  const textColor = contrastText(color);

  return (
    <div
      className={`${styles.rCluster} ${data.isDimmed ? styles.rNodeDimmed : ''}`}
      style={{ '--n-color': color, '--n-text': textColor } as React.CSSProperties}
      onClick={() => data.onToggle?.(data.clusterId)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <Handle id="left" type="target" position={Position.Left} className={styles.rHandle} isConnectable={false} />
      <Handle id="right" type="source" position={Position.Right} className={styles.rHandle} isConnectable={false} />

      <span className={styles.rIcon}>{data.typeIcon}</span>
      <span className={styles.rLabel}>{data.typeName}</span>
      <span className={styles.rClusterCount}>({data.entityCount})</span>

      {isHovered && (
        <div className={styles.rTooltip}>
          <div className={styles.rTooltipHead}>
            <span className={styles.rTooltipDot} style={{ background: color }} />
            <div>
              <div className={styles.rTooltipName}>{data.typeName} Cluster</div>
              <div className={styles.rTooltipType}>{data.entityCount} entities · {data.totalConnections} external links</div>
            </div>
          </div>
          <div className={styles.rTooltipMeta}><span>Click to expand</span></div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// EXPORTS
// ============================================================================

export default memo(EntityNodeRenderer);
export const ClusterNode = memo(ClusterNodeRenderer);