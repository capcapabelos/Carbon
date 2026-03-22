// components/workspace/tabs/dashboards/builder/WidgetConfigPanel.tsx
/**
 * WidgetConfigPanel — Right sidebar for configuring a selected widget
 *
 * Follows Tableau/Databricks patterns:
 *   1. Dataset picker (dropdown of all available datasets)
 *   2. Field shelves: Dimensions and Measures from the dataset's resultSchema
 *   3. Slot binding: drag fields into X, Y, Color slots
 *   4. Aggregation selector (SUM, AVG, COUNT, MIN, MAX)
 *   5. Widget-type-specific settings (title, size, KPI config, etc.)
 *
 * All changes propagate immediately via onUpdateWidget.
 * Uses the same design tokens as the rest of the builder (--ws-* vars).
 */

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import styles from '../dashboards.module.css';
import type { DashboardWidget, DashboardDataset, DatasetColumn } from './types';
import { inferRole } from './types';

// ============================================================================
// CONSTANTS
// ============================================================================

const AGGREGATIONS = [
  { value: 'SUM', label: 'Sum' },
  { value: 'AVG', label: 'Average' },
  { value: 'COUNT', label: 'Count' },
  { value: 'COUNT_DISTINCT', label: 'Count Distinct' },
  { value: 'MIN', label: 'Min' },
  { value: 'MAX', label: 'Max' },
  { value: 'NONE', label: 'None (raw)' },
];

const SIZE_OPTIONS = [
  { w: 1, h: 1, label: '1×1' },
  { w: 2, h: 1, label: '2×1' },
  { w: 1, h: 2, label: '1×2' },
  { w: 2, h: 2, label: '2×2' },
  { w: 3, h: 1, label: '3×1' },
  { w: 3, h: 2, label: '3×2' },
];

// Widget types that need X+Y fields
const CHART_TYPES = new Set(['bar', 'line', 'area', 'scatter', 'heatmap']);
// Widget types that need just one value field
const VALUE_TYPES = new Set(['kpi', 'funnel']);
// Widget types that need a category field
const PIE_TYPES = new Set(['pie', 'donut']);

// ============================================================================
// PROPS
// ============================================================================

interface Props {
  widget: DashboardWidget;
  datasets: DashboardDataset[];
  layoutCols: number;
  onUpdateWidget: (updates: Partial<DashboardWidget>) => void;
  onClose: () => void;
}

// ============================================================================
// FIELD PILL — draggable/clickable field chip
// ============================================================================

function FieldPill({
  field, role, onClick, active, small,
}: {
  field: string; role: 'dimension' | 'measure' | 'temporal';
  onClick?: () => void; active?: boolean; small?: boolean;
}) {
  const colors = {
    dimension: { bg: 'rgba(45,114,210,0.08)', border: 'rgba(45,114,210,0.2)', text: '#2d72d2' },
    measure: { bg: 'rgba(35,133,81,0.08)', border: 'rgba(35,133,81,0.2)', text: '#238551' },
    temporal: { bg: 'rgba(202,138,4,0.08)', border: 'rgba(202,138,4,0.2)', text: '#ca8a04' },
  };
  const c = colors[role];

  return (
    <button
      onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4,
        padding: small ? '2px 7px' : '3px 10px',
        border: `1px solid ${active ? c.text : c.border}`,
        borderRadius: 4,
        background: active ? c.text : c.bg,
        color: active ? '#fff' : c.text,
        fontSize: small ? 10.5 : 11.5,
        fontWeight: 600,
        cursor: 'pointer',
        fontFamily: 'inherit',
        whiteSpace: 'nowrap',
        transition: 'all .1s',
      }}
    >
      <span style={{ fontSize: small ? 8 : 9, opacity: 0.7 }}>
        {role === 'measure' ? '𝚺' : role === 'temporal' ? '◷' : '▦'}
      </span>
      {field}
    </button>
  );
}

// ============================================================================
// FIELD SLOT — drop target for a field (X axis, Y axis, Color, etc.)
// ============================================================================

function FieldSlot({
  label, value, fields, onSelect, onClear,
}: {
  label: string; value: string | undefined;
  fields: DatasetColumn[];
  onSelect: (field: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = fields.find(f => f.name === value);
  const role = selected?.role || 'dimension';
  const colors = {
    dimension: '#2d72d2', measure: '#238551', temporal: '#ca8a04',
  };

  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 3 }}>
        {label}
      </div>
      <div style={{ position: 'relative' }}>
        <button
          onClick={() => setOpen(p => !p)}
          style={{
            width: '100%', display: 'flex', alignItems: 'center', gap: 6,
            padding: '5px 8px', border: '1px solid var(--ws-border)',
            borderRadius: 4, background: 'var(--ws-input-bg)',
            color: value ? colors[role] : 'var(--ws-text-quaternary)',
            fontSize: 12, fontWeight: value ? 600 : 400,
            cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
          }}
        >
          {value ? (
            <>
              <span style={{ fontSize: 9, opacity: 0.7 }}>
                {role === 'measure' ? '𝚺' : role === 'temporal' ? '◷' : '▦'}
              </span>
              {selected?.displayName || value}
            </>
          ) : (
            <span>Select field…</span>
          )}
          <span style={{ marginLeft: 'auto', fontSize: 9, color: 'var(--ws-text-quaternary)' }}>▾</span>
        </button>
        {value && (
          <button onClick={(e) => { e.stopPropagation(); onClear(); }}
            style={{
              position: 'absolute', right: 24, top: '50%', transform: 'translateY(-50%)',
              border: 'none', background: 'none', color: 'var(--ws-text-quaternary)',
              cursor: 'pointer', fontSize: 13, lineHeight: 1, padding: 0,
            }}>
            ×
          </button>
        )}
        {open && (
          <div style={{
            position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 2, zIndex: 50,
            background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
            borderRadius: 4, boxShadow: '0 6px 16px rgba(0,0,0,.12)', maxHeight: 200, overflow: 'auto',
          }}>
            {fields.length === 0 ? (
              <div style={{ padding: '8px 10px', fontSize: 11, color: 'var(--ws-text-quaternary)' }}>No fields available</div>
            ) : fields.map(f => (
              <div key={f.name}
                onClick={() => { onSelect(f.name); setOpen(false); }}
                style={{
                  padding: '5px 10px', cursor: 'pointer', fontSize: 12,
                  display: 'flex', alignItems: 'center', gap: 6,
                  color: 'var(--ws-text)',
                  background: f.name === value ? 'var(--ws-bg-subtle)' : 'transparent',
                }}
                onMouseEnter={e => { if (f.name !== value) e.currentTarget.style.background = 'var(--ws-bg-subtle)'; }}
                onMouseLeave={e => { if (f.name !== value) e.currentTarget.style.background = 'transparent'; }}
              >
                <span style={{ fontSize: 9, color: colors[f.role || 'dimension'], opacity: 0.7 }}>
                  {(f.role || 'dimension') === 'measure' ? '𝚺' : (f.role || 'dimension') === 'temporal' ? '◷' : '▦'}
                </span>
                <span style={{ fontWeight: 500 }}>{f.displayName || f.name}</span>
                <span style={{ marginLeft: 'auto', fontSize: 9, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase' }}>{f.type}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function WidgetConfigPanel({ widget, datasets, layoutCols, onUpdateWidget, onClose }: Props) {
  // ── Resolve current dataset ──
  const currentDataset = useMemo(() => datasets.find(d => d.id === widget.datasetId), [datasets, widget.datasetId]);

  // ── Build fields from dataset schema ──
  const allFields = useMemo((): DatasetColumn[] => {
    if (!currentDataset?.resultSchema?.length) {
      // Fallback: try cachedPreviewRows
      if (currentDataset?.cachedPreviewRows?.length) {
        const row = currentDataset.cachedPreviewRows[0];
        return Object.keys(row).map(k => {
          const v = row[k];
          let type = 'text';
          if (typeof v === 'number') type = Number.isInteger(v) ? 'bigint' : 'numeric';
          else if (typeof v === 'boolean') type = 'boolean';
          else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) type = 'timestamp';
          return { name: k, type, displayName: k, role: inferRole(type) };
        });
      }
      return [];
    }
    return currentDataset.resultSchema;
  }, [currentDataset]);

  const dimensions = useMemo(() => allFields.filter(f => f.role === 'dimension' || f.role === 'temporal'), [allFields]);
  const measures = useMemo(() => allFields.filter(f => f.role === 'measure'), [allFields]);

  // ── Widget type ──
  const wType = widget.type;
  const needsXY = CHART_TYPES.has(wType);
  const needsValue = VALUE_TYPES.has(wType);
  const needsPie = PIE_TYPES.has(wType);
  const isTable = wType === 'table';
  const isText = wType === 'text';

  // ════════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════════

  return (
    <div className={styles.configPanel} style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

      {/* ── Header ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px',
        borderBottom: '1px solid var(--ws-border-subtle)', flexShrink: 0,
      }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ws-text)', flex: 1 }}>Configure</span>
        <button onClick={onClose}
          style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ws-text-quaternary)', padding: 2 }}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 3l8 8M11 3l-8 8" /></svg>
        </button>
      </div>

      {/* ── Scrollable body ── */}
      <div style={{ flex: 1, overflow: 'auto', padding: '12px 14px' }}>

        {/* ── Title ── */}
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 3 }}>
            Title
          </div>
          <input
            value={widget.title}
            onChange={e => onUpdateWidget({ title: e.target.value })}
            style={{
              width: '100%', padding: '5px 8px', border: '1px solid var(--ws-border)',
              borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
              fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
            }}
          />
        </div>

        {/* ── Dataset picker ── */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 3 }}>
            Dataset
          </div>
          <select
            value={widget.datasetId || ''}
            onChange={e => {
              const dsId = e.target.value || undefined;
              onUpdateWidget({ datasetId: dsId, fieldX: undefined, fieldY: undefined, fieldColor: undefined });
            }}
            style={{
              width: '100%', padding: '5px 8px', border: '1px solid var(--ws-border)',
              borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
              fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
            }}
          >
            <option value="">— Select dataset —</option>
            {datasets.filter(d => d.resultSchema?.length > 0 || d.cachedPreviewRows?.length).map(ds => (
              <option key={ds.id} value={ds.id}>
                {ds.name} ({ds.resultRowCount || ds.cachedPreviewRows?.length || 0} rows)
              </option>
            ))}
          </select>
        </div>

        {/* ── No dataset selected ── */}
        {!currentDataset && !isText && (
          <div style={{ padding: '16px 0', textAlign: 'center', color: 'var(--ws-text-quaternary)', fontSize: 12 }}>
            Select a dataset to configure fields
          </div>
        )}

        {/* ── Available fields (Dimensions & Measures) ── */}
        {currentDataset && allFields.length > 0 && !isText && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6 }}>
              Available fields
            </div>

            {/* Dimensions */}
            {dimensions.length > 0 && (
              <div style={{ marginBottom: 6 }}>
                <div style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', fontWeight: 600, marginBottom: 3 }}>DIMENSIONS</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                  {dimensions.map(f => (
                    <FieldPill
                      key={f.name}
                      field={f.displayName || f.name}
                      role={f.role || 'dimension'}
                      small
                      active={widget.fieldX === f.name || widget.fieldColor === f.name}
                      onClick={() => {
                        // Auto-assign: first click → X, second → Color
                        if (!widget.fieldX) onUpdateWidget({ fieldX: f.name });
                        else if (widget.fieldX !== f.name && !widget.fieldColor) onUpdateWidget({ fieldColor: f.name });
                      }}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Measures */}
            {measures.length > 0 && (
              <div>
                <div style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', fontWeight: 600, marginBottom: 3 }}>MEASURES</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                  {measures.map(f => (
                    <FieldPill
                      key={f.name}
                      field={f.displayName || f.name}
                      role="measure"
                      small
                      active={widget.fieldY === f.name}
                      onClick={() => onUpdateWidget({ fieldY: f.name })}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Field slots (chart types) ── */}
        {currentDataset && (needsXY || needsPie) && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6 }}>
              Field mapping
            </div>

            <FieldSlot
              label={needsPie ? 'Category' : 'X Axis'}
              value={widget.fieldX}
              fields={allFields}
              onSelect={f => onUpdateWidget({ fieldX: f })}
              onClear={() => onUpdateWidget({ fieldX: undefined })}
            />

            <FieldSlot
              label={needsPie ? 'Value' : 'Y Axis'}
              value={widget.fieldY}
              fields={allFields}
              onSelect={f => onUpdateWidget({ fieldY: f })}
              onClear={() => onUpdateWidget({ fieldY: undefined })}
            />

            {!needsPie && (
              <FieldSlot
                label="Color / Series"
                value={widget.fieldColor}
                fields={dimensions}
                onSelect={f => onUpdateWidget({ fieldColor: f })}
                onClear={() => onUpdateWidget({ fieldColor: undefined })}
              />
            )}
          </div>
        )}

        {/* ── Field slots (KPI / Funnel) ── */}
        {currentDataset && needsValue && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6 }}>
              Value field
            </div>

            <FieldSlot
              label="Value"
              value={widget.fieldY}
              fields={measures.length > 0 ? measures : allFields}
              onSelect={f => onUpdateWidget({ fieldY: f })}
              onClear={() => onUpdateWidget({ fieldY: undefined })}
            />

            {wType === 'kpi' && (
              <FieldSlot
                label="Group by (optional)"
                value={widget.fieldX}
                fields={dimensions}
                onSelect={f => onUpdateWidget({ fieldX: f })}
                onClear={() => onUpdateWidget({ fieldX: undefined })}
              />
            )}
          </div>
        )}

        {/* ── Table: column selector ── */}
        {currentDataset && isTable && allFields.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6 }}>
              Columns
            </div>
            <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginBottom: 4 }}>
              All {allFields.length} columns shown. Table displays raw data from the dataset.
            </div>
          </div>
        )}

        {/* ── Aggregation ── */}
        {currentDataset && !isTable && !isText && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 3 }}>
              Aggregation
            </div>
            <select
              value={widget.aggregation || 'SUM'}
              onChange={e => onUpdateWidget({ aggregation: e.target.value })}
              style={{
                width: '100%', padding: '5px 8px', border: '1px solid var(--ws-border)',
                borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
                fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
              }}
            >
              {AGGREGATIONS.map(a => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </div>
        )}

        {/* ── Size ── */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6 }}>
            Size
          </div>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {SIZE_OPTIONS.filter(s => s.w <= layoutCols).map(s => {
              const active = widget.w === s.w && widget.h === s.h;
              return (
                <button key={s.label}
                  onClick={() => onUpdateWidget({ w: s.w, h: s.h })}
                  style={{
                    padding: '3px 10px', border: `1px solid ${active ? '#2d72d2' : 'var(--ws-border)'}`,
                    borderRadius: 4, background: active ? 'rgba(45,114,210,0.1)' : 'transparent',
                    color: active ? '#2d72d2' : 'var(--ws-text-tertiary)',
                    fontSize: 11, fontWeight: active ? 600 : 500,
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Text widget: markdown content ── */}
        {isText && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 3 }}>
              Content
            </div>
            <textarea
              value={widget.config?.content || ''}
              onChange={e => onUpdateWidget({ config: { ...widget.config, content: e.target.value } })}
              placeholder="Markdown or plain text…"
              style={{
                width: '100%', minHeight: 120, padding: '6px 8px',
                border: '1px solid var(--ws-border)', borderRadius: 4,
                background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
                fontSize: 12, fontFamily: "'SF Mono', monospace",
                resize: 'vertical', lineHeight: 1.5,
              }}
            />
          </div>
        )}

        {/* ── Summary ── */}
        {currentDataset && widget.fieldX && (
          <div style={{
            padding: '8px 10px', borderRadius: 4,
            background: 'var(--ws-bg-subtle)', fontSize: 11, color: 'var(--ws-text-tertiary)',
            lineHeight: 1.5,
          }}>
            {wType === 'kpi' ? (
              <>Showing <strong style={{ color: 'var(--ws-text)' }}>{widget.aggregation || 'SUM'}</strong> of <strong style={{ color: '#238551' }}>{widget.fieldY || '?'}</strong> from <strong style={{ color: 'var(--ws-text)' }}>{currentDataset.name}</strong></>
            ) : needsPie ? (
              <>Showing <strong style={{ color: '#238551' }}>{widget.fieldY || '?'}</strong> by <strong style={{ color: '#2d72d2' }}>{widget.fieldX}</strong> from <strong style={{ color: 'var(--ws-text)' }}>{currentDataset.name}</strong></>
            ) : (
              <><strong style={{ color: '#2d72d2' }}>{widget.fieldX}</strong> × <strong style={{ color: '#238551' }}>{widget.fieldY || '?'}</strong>{widget.fieldColor ? <> by <strong style={{ color: 'var(--ws-text)' }}>{widget.fieldColor}</strong></> : ''} from <strong style={{ color: 'var(--ws-text)' }}>{currentDataset.name}</strong></>
            )}
          </div>
        )}
      </div>
    </div>
  );
}