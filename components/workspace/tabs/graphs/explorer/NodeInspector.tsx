// components/workspace/tabs/graphs/explorer/NodeInspector.tsx
// ═══════════════════════════════════════════════════════════════════
// Inspect panel for a selected node on the Graph Explorer canvas.
// Floats below the search input (top-left of canvasWrap).
// Shows properties (values), schema definition (types, constraints,
// indexes) and node metadata in a tabbed layout.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useMemo, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import m from './nodeInspector.module.css';

// ── Types ───────────────────────────────────────────────────────

export interface SchemaProperty {
  name: string;
  column: string;
  dataType: string;
  isId?: boolean;
  isNullable?: boolean;
  isIndexed?: boolean;
}

export interface InspectedNode {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
  display: string;
  _lineage?: Record<string, unknown>;
}

interface Props {
  node: InspectedNode;
  /** Schema properties for this node's label (from graph_explorer) */
  schemaProperties: SchemaProperty[];
  /** Label colour for the dot */
  color: string;
  /** Number of edges connected to this node on the canvas */
  edgeCount: number;
  /**
   * Pixel distance from the top of canvasWrap to the bottom of the
   * search input bar. The panel will float starting at this offset.
   * Defaults to 52px if not provided.
   */
  topOffset?: number;
  onClose: () => void;
}

type Tab = 'properties' | 'schema' | 'meta';

// ── Component ───────────────────────────────────────────────────

export default function NodeInspector({
  node,
  schemaProperties,
  color,
  edgeCount,
  topOffset = 52,
  onClose,
}: Props) {
  const [tab, setTab] = useState<Tab>('properties');

  const pkColumns = useMemo(
    () => schemaProperties.filter((p) => p.isId),
    [schemaProperties],
  );
  const indexedColumns = useMemo(
    () => schemaProperties.filter((p) => p.isIndexed && !p.isId),
    [schemaProperties],
  );
  const notNullColumns = useMemo(
    () => schemaProperties.filter((p) => p.isNullable === false && !p.isId),
    [schemaProperties],
  );

  return (
    <div
      className={m.panel}
      style={{ '--inspector-top': `${topOffset}px` } as React.CSSProperties}
    >
      {/* ── Header ── */}
      <div className={m.header}>
        <span className={m.labelDot} style={{ backgroundColor: color }} />
        <span className={m.headerTitle}>{node.display}</span>
        <span className={m.headerLabel}>{node.label}</span>
        <button type="button" className={m.closeBtn} onClick={onClose} title="Close">
          <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M2 2l10 10M12 2L2 12" />
          </svg>
        </button>
      </div>

      {/* ── Tabs ── */}
      <div className={m.tabs}>
        {(['properties', 'schema', 'meta'] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            className={`${m.tab} ${tab === t ? m.tabActive : ''}`}
            onClick={() => setTab(t)}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {/* ── Body ── */}
      <div className={m.body}>

        {/* ── Properties tab ── */}
        {tab === 'properties' && (
          <div className={m.section}>
            {Object.keys(node.properties).length === 0 ? (
              <div className={m.empty}>No properties</div>
            ) : (
              Object.entries(node.properties).map(([key, val]) => {
                const schema = schemaProperties.find((p) => p.name === key);
                return (
                  <div key={key} className={m.propRow}>
                    <span
                      className={m.propKey}
                      title={schema ? `${schema.column} (${schema.dataType})` : key}
                    >
                      {key}
                    </span>
                    {val == null ? (
                      <span className={`${m.propValue} ${m.propNull}`}>null</span>
                    ) : (
                      <span className={m.propValue}>{String(val)}</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* ── Schema tab ── */}
        {tab === 'schema' && (
          <>
            {(pkColumns.length > 0 || notNullColumns.length > 0) && (
              <div className={m.section}>
                <div className={m.sectionTitle}>Constraints</div>
                <div className={m.badges}>
                  {pkColumns.map((p) => (
                    <span key={p.name} className={`${m.badge} ${m.badgePk}`}>
                      {renderIconByName('lock', 10, 'currentColor')} PK: {p.name}
                    </span>
                  ))}
                  {notNullColumns.map((p) => (
                    <span key={p.name} className={`${m.badge} ${m.badgeNotNull}`}>
                      NOT NULL: {p.name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {indexedColumns.length > 0 && (
              <div className={m.section}>
                <div className={m.sectionTitle}>Indexes</div>
                <div className={m.badges}>
                  {indexedColumns.map((p) => (
                    <span key={p.name} className={`${m.badge} ${m.badgeIndexed}`}>
                      {renderIconByName('sort', 10, 'currentColor')} IDX: {p.name}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className={m.section}>
              <div className={m.sectionTitle}>
                Properties · {schemaProperties.length}
              </div>
              {schemaProperties.length === 0 ? (
                <div className={m.empty}>No schema available</div>
              ) : (
                schemaProperties.map((p) => (
                  <div key={p.name} className={m.propRow}>
                    <span className={m.propKey}>{p.name}</span>
                    <span className={m.propValue}>
                      {p.dataType}
                      {p.isId && (
                        <span className={`${m.badge} ${m.badgePk}`} style={{ marginLeft: 6 }}>PK</span>
                      )}
                      {p.isIndexed && !p.isId && (
                        <span className={`${m.badge} ${m.badgeIndexed}`} style={{ marginLeft: 6 }}>IDX</span>
                      )}
                      {p.isNullable === false && !p.isId && (
                        <span className={`${m.badge} ${m.badgeNotNull}`} style={{ marginLeft: 6 }}>NN</span>
                      )}
                      {p.isNullable === true && (
                        <span className={`${m.badge} ${m.badgeNullable}`} style={{ marginLeft: 6 }}>NULL</span>
                      )}
                    </span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {/* ── Meta tab ── */}
        {tab === 'meta' && (
          <div className={m.section}>
            {[
              ['Node ID',  node.id],
              ['Label',    node.label],
              ['Dataset',  node.datasetId],
              ['Edges',    String(edgeCount)],
              ['Props',    String(Object.keys(node.properties).length)],
            ].map(([label, value]) => (
              <div key={label} className={m.metaRow}>
                <span className={m.metaLabel}>{label}</span>
                <span className={m.metaValue}>{value}</span>
              </div>
            ))}
            
            {node._lineage && Object.keys(node._lineage).length > 0 && (
              <>
                <div className={m.sectionTitle} style={{ marginTop: 16 }}>Lineage</div>
                {Object.entries(node._lineage).map(([key, val]) => (
                  <div key={key} className={m.metaRow}>
                    <span className={m.metaLabel}>{key}</span>
                    <span className={m.metaValue}>{String(val)}</span>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

      </div>
    </div>
  );
}
