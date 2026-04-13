// components/workspace/tabs/graphs/explorer/EdgeInspector.tsx
// ═══════════════════════════════════════════════════════════════════
// Rich visual edge inspector — shows source/target node cards
// connected by an arrow with the relationship label + cardinality.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import m from './nodeInspector.module.css';
import e from './edgeInspector.module.css';

// ── Types ───────────────────────────────────────────────────────

export interface InspectedEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

export interface EdgeSchemaProperty {
  name: string;
  column: string;
  dataType: string;
  isId?: boolean;
  isNullable?: boolean;
  isIndexed?: boolean;
}

interface EndpointNode {
  label: string;
  display: string;
  color: string;
  properties: Record<string, unknown>;
}

interface Props {
  edge: InspectedEdge;
  source: EndpointNode;
  target: EndpointNode;
  cardinality: string;
  schemaProperties: EdgeSchemaProperty[];
  topOffset?: number;
  onClose: () => void;
}

// ── Component ───────────────────────────────────────────────────

export default function EdgeInspector({
  edge, source, target,
  cardinality, schemaProperties,
  topOffset = 52, onClose,
}: Props) {
  const sourceProps = Object.entries(source.properties);
  const targetProps = Object.entries(target.properties);

  return (
    <div
      className={m.panel}
      style={{ '--inspector-top': `${topOffset}px` } as React.CSSProperties}
    >
      {/* ── Header ── */}
      <div className={m.header}>
        <span className={e.edgeDash}>—</span>
        <span className={m.headerTitle}>{edge.label}</span>
        <span className={m.headerLabel}>{cardinality}</span>
        <button type="button" className={m.closeBtn} onClick={onClose} title="Close">
          <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M2 2l10 10M12 2L2 12" />
          </svg>
        </button>
      </div>

      {/* ── Body — visual flow ── */}
      <div className={m.body}>

        {/* Edge properties (if any) */}
        {schemaProperties.length > 0 && (
          <div className={e.edgePropsSection}>
            {schemaProperties.map((p) => (
              <div key={p.name} className={m.propRow}>
                <span className={m.propKey}>{p.name}</span>
                <span className={m.propValue}>
                  {p.dataType}
                  {p.isIndexed && <span className={`${m.badge} ${m.badgeIndexed}`} style={{ marginLeft: 6 }}>IDX</span>}
                </span>
              </div>
            ))}
          </div>
        )}

        {schemaProperties.length === 0 && (
          <div className={e.noEdgeProps}>This relationship has no properties.</div>
        )}

        {/* ── Source node card ── */}
        <div className={e.nodeCard}>
          <div className={e.nodeCardHeader}>
            <span className={e.nodeCardDot} style={{ backgroundColor: source.color }} />
            <span className={e.nodeCardLabel}>{source.label}</span>
            <span className={e.nodeCardDisplay}>{source.display}</span>
          </div>
          {sourceProps.length > 0 && (
            <div className={e.nodeCardBody}>
              {sourceProps.map(([key, val]) => (
                <div key={key} className={e.nodeCardRow}>
                  <span className={e.nodeCardKey}>{key}</span>
                  <span className={e.nodeCardVal}>{val == null ? 'null' : String(val)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── Arrow ── */}
        <div className={e.arrowWrap}>
          <div className={e.arrowLine} />
          <span className={e.arrowLabel}>{edge.label}</span>
          <svg className={e.arrowHead} width="10" height="10" viewBox="0 0 10 10" fill="var(--ws-text-tertiary, #8a8a92)">
            <path d="M0 0L10 5L0 10z" />
          </svg>
        </div>

        {/* ── Target node card ── */}
        <div className={e.nodeCard}>
          <div className={e.nodeCardHeader}>
            <span className={e.nodeCardDot} style={{ backgroundColor: target.color }} />
            <span className={e.nodeCardLabel}>{target.label}</span>
            <span className={e.nodeCardDisplay}>{target.display}</span>
          </div>
          {targetProps.length > 0 && (
            <div className={e.nodeCardBody}>
              {targetProps.map(([key, val]) => (
                <div key={key} className={e.nodeCardRow}>
                  <span className={e.nodeCardKey}>{key}</span>
                  <span className={e.nodeCardVal}>{val == null ? 'null' : String(val)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── Meta ── */}
        <div className={e.metaSection}>
          <div className={e.metaItem}>
            <span className={e.metaKey}>Edge ID</span>
            <span className={e.metaVal}>{edge.id}</span>
          </div>
          <div className={e.metaItem}>
            <span className={e.metaKey}>Cardinality</span>
            <span className={e.metaVal}>{cardinality}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
