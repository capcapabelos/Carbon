// components/dashboard/map/graph/EntityNodeRenderer.tsx
// Knowledge Graph Entity Node — Palantir-grade visual identity
// SVG morphology per type, glow effects, activity pulse, cluster support
// v2.0 — Step 3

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

  // v2 additions
  activity?: number;          // 0-1, recent data flow intensity
  importance?: number;        // pre-computed importance score
}

// ============================================================================
// CLUSTER NODE DATA
// ============================================================================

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
// SHAPE MORPHOLOGY
// ============================================================================

type ShapeName = 'hexagon' | 'circle' | 'diamond' | 'octagon' | 'square' | 'pentagon' | 'rounded' | 'shield' | 'default';

const TYPE_SHAPES: Record<string, ShapeName> = {
  person: 'hexagon',
  employee: 'hexagon',
  company: 'circle',
  organization: 'circle',
  product: 'rounded',
  service: 'rounded',
  transaction: 'diamond',
  payment: 'diamond',
  order: 'diamond',
  document: 'square',
  report: 'square',
  event: 'pentagon',
  meeting: 'pentagon',
  location: 'octagon',
  address: 'octagon',
  supplier: 'shield',
  vendor: 'shield',
};

function getShape(typeId: string): ShapeName {
  const lower = typeId?.toLowerCase() || '';
  return TYPE_SHAPES[lower] || 'default';
}

function getShapePath(shape: ShapeName): string {
  switch (shape) {
    case 'hexagon':
      return 'M50 2 L93 27 L93 73 L50 98 L7 73 L7 27 Z';
    case 'circle':
      return 'M50 2 A48 48 0 1 1 50 98 A48 48 0 1 1 50 2 Z';
    case 'diamond':
      return 'M50 4 L94 50 L50 96 L6 50 Z';
    case 'octagon':
      return 'M30 2 L70 2 L98 30 L98 70 L70 98 L30 98 L2 70 L2 30 Z';
    case 'square':
      return 'M10 2 L90 2 L98 10 L98 90 L90 98 L10 98 L2 90 L2 10 Z';
    case 'pentagon':
      return 'M50 2 L96 36 L78 94 L22 94 L4 36 Z';
    case 'rounded':
      return 'M22 2 L78 2 Q98 2 98 22 L98 78 Q98 98 78 98 L22 98 Q2 98 2 78 L2 22 Q2 2 22 2 Z';
    case 'shield':
      return 'M50 2 L94 17 L94 55 Q94 83 50 98 Q6 83 6 55 L6 17 Z';
    default:
      return 'M14 2 L86 2 Q98 2 98 14 L98 86 Q98 98 86 98 L14 98 Q2 98 2 86 L2 14 Q2 2 14 2 Z';
  }
}

// ============================================================================
// SIZE
// ============================================================================

function getNodeSize(connectionCount: number, sourceCount: number, importance?: number): number {
  const imp = importance ?? (connectionCount * 2 + sourceCount);
  if (imp >= 30) return 92;
  if (imp >= 20) return 84;
  if (imp >= 12) return 78;
  if (imp >= 6) return 72;
  if (imp >= 3) return 66;
  return 60;
}

// ============================================================================
// SVG NODE SHAPE
// ============================================================================

function NodeShape({
  size, shape, color, confidence, isSelected, isHovered, activity, isNew, nodeId,
}: {
  size: number;
  shape: ShapeName;
  color: string;
  confidence: number;
  isSelected: boolean;
  isHovered: boolean;
  activity: number;
  isNew: boolean;
  nodeId: string;
}) {
  const path = getShapePath(shape);
  const glowIntensity = isSelected ? 0.45 : isHovered ? 0.25 : activity * 0.2;
  const glowStd = isSelected ? 10 : isHovered ? 7 : Math.max(2, activity * 5);

  // Unique IDs per node to avoid SVG filter/gradient collisions
  const uid = nodeId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);

  return (
    <svg
      className={styles.nodeShape}
      width={size}
      height={size}
      viewBox="0 0 100 100"
    >
      <defs>
        <filter id={`gl_${uid}`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation={glowStd} result="b" />
          <feComposite in="SourceGraphic" in2="b" operator="over" />
        </filter>
        <linearGradient id={`gf_${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={color} stopOpacity={0.18} />
          <stop offset="100%" stopColor={color} stopOpacity={0.04} />
        </linearGradient>
        <linearGradient id={`cf_${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={color} stopOpacity={0.9} />
          <stop offset="100%" stopColor={color} stopOpacity={0.25} />
        </linearGradient>
        <clipPath id={`cp_${uid}`}>
          <path d={path} />
        </clipPath>
      </defs>

      {/* Glow */}
      {glowIntensity > 0 && (
        <path
          d={path}
          fill={color}
          opacity={glowIntensity}
          filter={`url(#gl_${uid})`}
          className={isNew ? styles.pulseGlow : undefined}
        />
      )}

      {/* Fill */}
      <path d={path} fill="var(--bg-panel-solid, #12141c)" />
      <path d={path} fill={`url(#gf_${uid})`} />

      {/* Border */}
      <path
        d={path}
        fill="none"
        stroke={isSelected || isHovered ? color : 'var(--border, rgba(255,255,255,0.08))'}
        strokeWidth={isSelected ? 2.5 : 1.5}
        className={styles.nodeBorder}
      />

      {/* Confidence arc */}
      {confidence < 0.99 && (
        <path
          d={path}
          fill="none"
          stroke={`url(#cf_${uid})`}
          strokeWidth={2}
          strokeDasharray={`${confidence * 340} ${(1 - confidence) * 340}`}
          strokeLinecap="round"
          opacity={0.75}
        />
      )}

      {/* Rim light */}
      <path
        d={path}
        fill="none"
        stroke="rgba(255,255,255,0.05)"
        strokeWidth={0.5}
        clipPath={`url(#cp_${uid})`}
        transform="translate(0, -0.5)"
      />
    </svg>
  );
}

// ============================================================================
// INTERFACE PINS
// ============================================================================

const INTERFACE_VISUAL: Record<string, { color: string; glyph: string }> = {
  locatable: { color: '#26A69A', glyph: '◎' },
  temporal: { color: '#EC407A', glyph: '◷' },
  priceable: { color: '#FFA726', glyph: '◈' },
  contactable: { color: '#5C6BC0', glyph: '✦' },
};

function InterfacePins({ interfaces, size }: { interfaces: string[]; size: number }) {
  const relevant = interfaces.filter(i => INTERFACE_VISUAL[i]);
  if (relevant.length === 0) return null;

  const radius = size / 2 + 12;
  const startAngle = -90 - (relevant.length - 1) * 20;

  return (
    <>
      {relevant.slice(0, 4).map((iface, idx) => {
        const angle = (startAngle + idx * 40) * (Math.PI / 180);
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        const v = INTERFACE_VISUAL[iface];

        return (
          <div
            key={iface}
            className={styles.interfacePin}
            style={{
              transform: `translate(${x - 8}px, ${y - 8}px)`,
              '--pin-color': v.color,
            } as React.CSSProperties}
            title={iface}
          >
            <span className={styles.interfacePinGlyph}>{v.glyph}</span>
          </div>
        );
      })}
    </>
  );
}

// ============================================================================
// MAIN ENTITY NODE
// ============================================================================

function EntityNodeRenderer({ data, selected, id }: NodeProps<EntityNodeData>) {
  const [isHovered, setIsHovered] = useState(false);

  const edgeCount = useStore(
    useCallback((state) => {
      let count = 0;
      for (const edge of state.edges) {
        if (edge.source === id || edge.target === id) count++;
      }
      return count;
    }, [id])
  );

  const connCount = data.connectionCount || edgeCount;
  const nodeSize = useMemo(
    () => getNodeSize(connCount, data.sourceCount, data.importance),
    [connCount, data.sourceCount, data.importance]
  );
  const shape = useMemo(() => getShape(data.typeId), [data.typeId]);
  const activity = data.activity ?? 0;

  const handleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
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

  const nodeClasses = useMemo(() => [
    styles.entity,
    selected ? styles.selected : '',
    isHovered ? styles.hovered : '',
    data.isHighlighted ? styles.highlighted : '',
    data.isDimmed ? styles.dimmed : '',
    data.isUntyped ? styles.untyped : '',
    data.isNew ? styles.isNew : '',
    activity > 0.5 ? styles.active : '',
  ].filter(Boolean).join(' '), [selected, isHovered, data.isHighlighted, data.isDimmed, data.isUntyped, data.isNew, activity]);

  const sizeStyle = useMemo(() => ({
    '--entity-size': `${nodeSize}px`,
    '--entity-color': data.typeColor,
  } as React.CSSProperties), [nodeSize, data.typeColor]);

  return (
    <div
      className={nodeClasses}
      style={sizeStyle}
      data-entity-id={data.entityId}
      data-shape={shape}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <Handle id="left" type="target" position={Position.Left} className={styles.handle} isConnectable={false} />
      <Handle id="right" type="source" position={Position.Right} className={styles.handle} isConnectable={false} />
      <Handle id="top" type="target" position={Position.Top} className={styles.handle} isConnectable={false} />
      <Handle id="bottom" type="source" position={Position.Bottom} className={styles.handle} isConnectable={false} />

      <NodeShape
        size={nodeSize}
        shape={shape}
        color={data.typeColor}
        confidence={data.confidence}
        isSelected={!!selected}
        isHovered={isHovered}
        activity={activity}
        isNew={!!data.isNew}
        nodeId={id}
      />

      <div className={styles.iconOverlay}>
        <span className={styles.iconGlyph}>{data.typeIcon}</span>
      </div>

      {connCount > 0 && <div className={styles.connBadge}>{connCount}</div>}
      {data.isUntyped && <div className={styles.untypedBadge} title="Untyped entity">?</div>}

      <InterfacePins interfaces={data.interfaces || []} size={nodeSize} />

      <div className={styles.labelWrap}>
        <div className={styles.label}>{data.label}</div>
        <div className={styles.typeName}>{data.typeName}</div>
      </div>

      {isHovered && (
        <div className={styles.tooltip}>
          <div className={styles.tooltipHeader}>
            <span className={styles.tooltipIcon} style={{ background: data.typeColor }}>{data.typeIcon}</span>
            <div>
              <div className={styles.tooltipName}>{data.label}</div>
              <div className={styles.tooltipType}>{data.typeName}</div>
            </div>
          </div>
          {data.description && <p className={styles.tooltipDesc}>{data.description}</p>}
          {data.propertiesPreview && data.propertiesPreview.length > 0 && (
            <div className={styles.tooltipProps}>
              {data.propertiesPreview.map(p => (
                <div key={p.key} className={styles.tooltipProp}>
                  <span className={styles.tooltipPropKey}>{p.key}</span>
                  <span className={styles.tooltipPropVal}>{p.value}</span>
                </div>
              ))}
            </div>
          )}
          <div className={styles.tooltipMeta}>
            <span>{Math.round(data.confidence * 100)}%</span>
            <span>·</span>
            <span>{data.sourceCount} src</span>
            <span>·</span>
            <span>{connCount} links</span>
            {activity > 0 && (<><span>·</span><span className={styles.tooltipActivity}>⚡{Math.round(activity * 100)}%</span></>)}
          </div>
          {data.tags && data.tags.length > 0 && (
            <div className={styles.tooltipTags}>
              {data.tags.slice(0, 5).map((t, i) => <span key={i} className={styles.tooltipTag}>{t.tag}</span>)}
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

  const handleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    data.onToggle?.(data.clusterId);
  }, [data]);

  const size = Math.min(120, 60 + data.entityCount * 3);

  return (
    <div
      className={`${styles.cluster} ${data.isExpanded ? styles.clusterExpanded : ''} ${data.isDimmed ? styles.dimmed : ''}`}
      style={{ '--entity-size': `${size}px`, '--entity-color': data.typeColor } as React.CSSProperties}
      onClick={handleClick}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <Handle id="left" type="target" position={Position.Left} className={styles.handle} isConnectable={false} />
      <Handle id="right" type="source" position={Position.Right} className={styles.handle} isConnectable={false} />
      <Handle id="top" type="target" position={Position.Top} className={styles.handle} isConnectable={false} />
      <Handle id="bottom" type="source" position={Position.Bottom} className={styles.handle} isConnectable={false} />

      <div className={styles.clusterRings}>
        {[0.15, 0.35, 0.6].map((op, i) => (
          <div key={i} className={styles.clusterRing} style={{ borderColor: data.typeColor, opacity: op, transform: `scale(${1 + i * 0.12})` }} />
        ))}
      </div>

      <div className={styles.clusterCenter}>
        <span className={styles.clusterIcon}>{data.typeIcon}</span>
        <span className={styles.clusterCount}>{data.entityCount}</span>
      </div>

      <div className={styles.labelWrap}>
        <div className={styles.label}>{data.typeName}</div>
        <div className={styles.typeName}>{data.entityCount} entities</div>
      </div>

      {isHovered && (
        <div className={styles.tooltip}>
          <div className={styles.tooltipHeader}>
            <span className={styles.tooltipIcon} style={{ background: data.typeColor }}>{data.typeIcon}</span>
            <div>
              <div className={styles.tooltipName}>{data.typeName} Cluster</div>
              <div className={styles.tooltipType}>{data.entityCount} entities · {data.totalConnections} links</div>
            </div>
          </div>
          <div className={styles.tooltipMeta}>
            <span>Click to {data.isExpanded ? 'collapse' : 'expand'}</span>
          </div>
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