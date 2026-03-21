// components/workspace/tabs/dashboards/builder/WidgetConfigPanel.tsx
/**
 * WidgetConfigPanel — Right sidebar config for a selected widget
 *
 * Databricks + Tableau hybrid approach:
 *   - Widget section: Title, Visualization type picker, Width
 *   - Dataset section: dropdown of all dashboard datasets
 *   - Fields section: Dimensions (🏷️) and Measures (📐) from the selected dataset,
 *     separated like Tableau's Data pane. User assigns fields to slots.
 *   - Slots: X axis, Y axis, Color, Aggregation — like Databricks' right panel
 *   - The chart updates in real-time as the user changes any slot
 *
 * This is a pure presentational component. All state mutations go through
 * the onUpdateWidget callback which the parent (DashboardBuilder) handles.
 */

'use client';

import React, { useMemo, useCallback } from 'react';
import styles from '../dashboards.module.css';
import type { DashboardDataset, DatasetColumn, DashboardWidget, WidgetType } from './types';
import { inferRole } from './types';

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
// CONSTANTS
// ============================================================================

const WIDGET_CATALOG: { type: WidgetType; label: string }[] = [
  { type: 'kpi',     label: 'KPI Counter' },
  { type: 'bar',     label: 'Bar Chart' },
  { type: 'line',    label: 'Line Chart' },
  { type: 'area',    label: 'Area Chart' },
  { type: 'pie',     label: 'Pie Chart' },
  { type: 'donut',   label: 'Donut Chart' },
  { type: 'scatter', label: 'Scatter Plot' },
  { type: 'table',   label: 'Data Table' },
  { type: 'heatmap', label: 'Heatmap' },
  { type: 'funnel',  label: 'Funnel' },
  { type: 'text',    label: 'Rich Text' },
];

const AGGREGATIONS = [
  { value: 'SUM',   label: 'Sum' },
  { value: 'AVG',   label: 'Avg' },
  { value: 'COUNT', label: 'Count' },
  { value: 'MIN',   label: 'Min' },
  { value: 'MAX',   label: 'Max' },
  { value: 'COUNT_DISTINCT', label: 'Distinct' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function WidgetConfigPanel({ widget, datasets, layoutCols, onUpdateWidget, onClose }: Props) {

  // ── Resolve the dataset bound to this widget ──
  const boundDataset = useMemo(() => {
    if (!widget.datasetId) return null;
    return datasets.find(d => d.id === widget.datasetId) || null;
  }, [widget.datasetId, datasets]);

  // ── Split fields into Dimensions / Measures / Temporal ──
  const { dimensions, measures, temporals } = useMemo(() => {
    if (!boundDataset) return { dimensions: [], measures: [], temporals: [] };

    const cols = boundDataset.resultSchema;
    return {
      dimensions: cols.filter(c => c.role === 'dimension' || (!c.role && inferRole(c.type) === 'dimension')),
      measures: cols.filter(c => c.role === 'measure' || (!c.role && inferRole(c.type) === 'measure')),
      temporals: cols.filter(c => c.role === 'temporal' || (!c.role && inferRole(c.type) === 'temporal')),
    };
  }, [boundDataset]);

  // All X-axis candidates (dimensions + temporals)
  const xCandidates = useMemo(() => [...dimensions, ...temporals], [dimensions, temporals]);

  // ── Data validation warnings ──
  const dataWarnings = useMemo(() => {
    if (!boundDataset) return [];
    const warnings: string[] = [];
    const rowCount = boundDataset.resultRowCount || boundDataset.cachedPreviewRows?.length || 0;
    const schema = boundDataset.resultSchema;

    // Too few rows for chart types
    const chartTypes = new Set(['bar', 'line', 'area', 'pie', 'donut', 'scatter', 'funnel', 'heatmap']);
    if (chartTypes.has(widget.type) && rowCount > 0 && rowCount < 2) {
      warnings.push(`Dataset has only ${rowCount} row — consider using a KPI or table instead`);
    }

    // No numeric columns at all
    if (measures.length === 0 && widget.type !== 'table' && widget.type !== 'text') {
      warnings.push('No numeric fields found — charts need at least one measure');
    }

    // Y field is set but not numeric
    if (widget.fieldY) {
      const yCol = schema.find(c => c.name === widget.fieldY);
      if (yCol) {
        const yRole = yCol.role || inferRole(yCol.type);
        if (yRole !== 'measure') {
          warnings.push(`Y axis "${widget.fieldY}" is ${yCol.type} — expected a numeric field`);
        }
      }
    }

    // Pie/donut with too many categories
    if ((widget.type === 'pie' || widget.type === 'donut') && rowCount > 12) {
      warnings.push(`${rowCount} categories is hard to read in a ${widget.type} chart — consider filtering or using bar chart`);
    }

    return warnings;
  }, [boundDataset, widget.type, widget.fieldY, measures]);

  // ── Split by candidates — exclude text/content/blob fields ──
  const TEXT_TYPES = new Set(['text', 'varchar', 'character varying', 'json', 'jsonb', 'bytea', 'blob']);
  const splitCandidates = useMemo(() => {
    return xCandidates.filter(col => {
      const t = col.type.toLowerCase();
      // Exclude fields whose type suggests long text
      if (TEXT_TYPES.has(t)) return false;
      // Exclude fields named 'content', 'body', 'description', 'text', 'html', 'raw'
      const n = col.name.toLowerCase();
      if (['content', 'body', 'description', 'text', 'html', 'raw', 'json', 'payload', 'notes'].includes(n)) return false;
      return true;
    });
  }, [xCandidates]);

  const isBadSplitField = useCallback((fieldName: string): boolean => {
    const col = boundDataset?.resultSchema.find(c => c.name === fieldName);
    if (!col) return false;
    const t = col.type.toLowerCase();
    if (TEXT_TYPES.has(t)) return true;
    const n = col.name.toLowerCase();
    if (['content', 'body', 'description', 'text', 'html', 'raw', 'json', 'payload'].includes(n)) return true;
    return false;
  }, [boundDataset]);
  const needsFields = widget.type !== 'text';
  const needsY = widget.type !== 'table' && widget.type !== 'text';
  const needsX = widget.type !== 'kpi' && widget.type !== 'text';
  const showColor = ['bar', 'line', 'area', 'scatter'].includes(widget.type);
  const showAgg = needsY && widget.type !== 'table';

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RENDER
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  return (
    <div className={styles.configPanel}>
      {/* ── Header ── */}
      <div className={styles.configPanelHeader}>
        <span className={styles.configPanelTitle}>Widget</span>
        <button className={styles.configPanelClose} onClick={onClose}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 3l8 8M11 3l-8 8" /></svg>
        </button>
      </div>

      {/* ══════════════════════════════════════════════
          SECTION: Widget basics
          ══════════════════════════════════════════════ */}
      <div className={styles.configSection}>
        {/* Title */}
        <div className={styles.configField}>
          <span className={styles.configFieldLabel}>Title</span>
          <input className={styles.configInput} value={widget.title}
            onChange={e => onUpdateWidget({ title: e.target.value })}
          />
        </div>

        {/* Visualization type */}
        <div className={styles.configField}>
          <span className={styles.configFieldLabel}>Visualization</span>
          <select className={styles.configSelect} value={widget.type}
            onChange={e => {
              const newType = e.target.value as WidgetType;
              const catalog = WIDGET_CATALOG.find(w => w.type === newType);
              const updates: Partial<DashboardWidget> = { type: newType };

              // Auto-update title if it matches the old type's default label
              const oldLabel = WIDGET_CATALOG.find(w => w.type === widget.type)?.label;
              if (widget.title === oldLabel || !widget.title.trim()) {
                updates.title = catalog?.label || newType;
              }

              // Clear incompatible field bindings
              const noX = newType === 'kpi' || newType === 'text';
              const noY = newType === 'table' || newType === 'text';
              const noColor = !['bar', 'line', 'area', 'scatter'].includes(newType);
              if (noX) updates.fieldX = undefined;
              if (noY) updates.fieldY = undefined;
              if (noColor) updates.fieldColor = undefined;

              onUpdateWidget(updates);
            }}>
            {WIDGET_CATALOG.map(w => <option key={w.type} value={w.type}>{w.label}</option>)}
          </select>
        </div>

        {/* Width */}
        <div className={styles.configField}>
          <span className={styles.configFieldLabel}>Width</span>
          <div className={styles.configChipGroup}>
            {[1, 2, 3].filter(n => n <= layoutCols).map(n => (
              <button key={n} className={`${styles.configChip} ${widget.w === n ? styles.configChipActive : ''}`}
                onClick={() => onUpdateWidget({ w: n })}>
                {n} col{n > 1 ? 's' : ''}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════
          SECTION: Dataset binding
          ══════════════════════════════════════════════ */}
      {needsFields && (
        <div className={styles.configSection}>
          <div className={styles.configSectionTitle}>
            Dataset
            {boundDataset && (
              <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 6, fontSize: 10, color: 'var(--ws-text-quaternary)' }}>
                {boundDataset.resultSchema.length} fields
              </span>
            )}
          </div>

          {/* Dataset picker */}
          <div className={styles.configField}>
            <select className={styles.configSelect} value={widget.datasetId || ''}
              onChange={e => onUpdateWidget({
                datasetId: e.target.value || undefined,
                fieldX: undefined, fieldY: undefined, fieldColor: undefined, aggregation: undefined,
              })}>
              <option value="">Select dataset…</option>
              {datasets.map(ds => (
                <option key={ds.id} value={ds.id}>
                  {ds.type === 'query' ? '⚡ ' : ''}{ds.name}
                  {ds.resultRowCount ? ` (${ds.resultRowCount} rows)` : ''}
                </option>
              ))}
            </select>
            {datasets.length === 0 && (
              <span style={{ fontSize: 10, color: 'var(--ws-text-quaternary)', marginTop: 2, lineHeight: 1.3 }}>
                Go to the Data tab to create datasets first
              </span>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════
          SECTION: Field slots (X, Y, Color, Aggregation)
          ══════════════════════════════════════════════ */}
      {needsFields && boundDataset && boundDataset.resultSchema.length > 0 && (
        <div className={styles.configSection}>
          <div className={styles.configSectionTitle}>Fields</div>

          {/* X axis */}
          {needsX && (
            <div className={styles.configField}>
              <span className={styles.configFieldLabel}>
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginRight: 4, verticalAlign: -1 }}><path d="M1 11h10M1 11V1" /></svg>
                X axis
              </span>
              <select className={styles.configSelect} value={widget.fieldX || ''}
                onChange={e => onUpdateWidget({ fieldX: e.target.value || undefined })}>
                <option value="">Select field…</option>
                {xCandidates.length > 0 && (
                  <optgroup label="Dimensions">
                    {xCandidates.map(f => (
                      <option key={f.name} value={f.name}>
                        {f.displayName || f.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {measures.length > 0 && (
                  <optgroup label="Measures">
                    {measures.map(f => (
                      <option key={f.name} value={f.name}>
                        {f.displayName || f.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {widget.fieldX && (
                <FieldBadge col={boundDataset.resultSchema.find(c => c.name === widget.fieldX)} />
              )}
            </div>
          )}

          {/* Y axis — only numeric measures */}
          {needsY && (
            <div className={styles.configField}>
              <span className={styles.configFieldLabel}>
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginRight: 4, verticalAlign: -1 }}><path d="M1 11V1M1 11h10" /></svg>
                Y axis
              </span>
              <select className={styles.configSelect} value={widget.fieldY || ''}
                onChange={e => onUpdateWidget({ fieldY: e.target.value || undefined })}>
                <option value="">Select measure…</option>
                {measures.length > 0 && (
                  <optgroup label="Measures (numeric)">
                    {measures.map(f => (
                      <option key={f.name} value={f.name}>
                        {f.displayName || f.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {measures.length === 0 && (
                  <option disabled>No numeric fields available</option>
                )}
              </select>
              {widget.fieldY && (
                <FieldBadge col={boundDataset.resultSchema.find(c => c.name === widget.fieldY)} />
              )}
              {widget.fieldY && !measures.find(m => m.name === widget.fieldY) && (
                <FieldWarning message={`"${widget.fieldY}" is not numeric — chart may not render correctly`} />
              )}
            </div>
          )}

          {/* Data warnings */}
          {dataWarnings.length > 0 && (
            <div style={{ marginTop: 4 }}>
              {dataWarnings.map((w, i) => (
                <FieldWarning key={i} message={w} />
              ))}
            </div>
          )}

          {/* Color picker */}
          {showColor && (
            <div className={styles.configField}>
              <span className={styles.configFieldLabel}>
                Color
                <span style={{
                  display: 'inline-block', width: 12, height: 12, borderRadius: 3,
                  background: widget.config?.color || '#2d72d2', marginLeft: 6,
                  border: '1px solid var(--ws-border)', verticalAlign: -1,
                }} />
              </span>
              <ColorPicker
                value={widget.config?.color || '#2d72d2'}
                onChange={color => onUpdateWidget({ config: { ...widget.config, color } })}
              />
            </div>
          )}

          {/* Split by (multi-series) — only categorical fields, not text/content */}
          {showColor && splitCandidates.length > 0 && (
            <div className={styles.configField}>
              <span className={styles.configFieldLabel}>
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" style={{ marginRight: 4, verticalAlign: -1 }}><path d="M6 1v10M1 6h10" /></svg>
                Split by
              </span>
              <select className={styles.configSelect} value={widget.fieldColor || ''}
                onChange={e => onUpdateWidget({ fieldColor: e.target.value || undefined })}>
                <option value="">None (single series)</option>
                {splitCandidates.map(f => (
                  <option key={f.name} value={f.name}>{f.displayName || f.name}</option>
                ))}
              </select>
              {widget.fieldColor && isBadSplitField(widget.fieldColor) && (
                <FieldWarning message={`"${widget.fieldColor}" may have too many unique values or long text — consider a different field`} />
              )}
            </div>
          )}

          {/* Aggregation */}
          {showAgg && (
            <div className={styles.configField}>
              <span className={styles.configFieldLabel}>Aggregation</span>
              <div className={styles.configChipGroup}>
                {AGGREGATIONS.map(agg => (
                  <button key={agg.value}
                    className={`${styles.configChip} ${(widget.aggregation || 'SUM') === agg.value ? styles.configChipActive : ''}`}
                    onClick={() => onUpdateWidget({ aggregation: agg.value })}>
                    {agg.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════
          SECTION: Available fields (Tableau-style)
          ══════════════════════════════════════════════ */}
      {needsFields && boundDataset && boundDataset.resultSchema.length > 0 && (
        <div className={styles.configSection}>
          <div className={styles.configSectionTitle}>Available fields</div>
          <div style={{ marginTop: 4 }}>
            {/* Dimensions */}
            {(dimensions.length > 0 || temporals.length > 0) && (
              <>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.4px', padding: '6px 0 4px', borderBottom: '1px solid var(--ws-border-subtle)' }}>
                  Dimensions
                </div>
                {[...temporals, ...dimensions].map(col => (
                  <FieldRow key={col.name} col={col} widget={widget} onUpdateWidget={onUpdateWidget} />
                ))}
              </>
            )}
            {/* Measures */}
            {measures.length > 0 && (
              <>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.4px', padding: '8px 0 4px', borderBottom: '1px solid var(--ws-border-subtle)' }}>
                  Measures
                </div>
                {measures.map(col => (
                  <FieldRow key={col.name} col={col} widget={widget} onUpdateWidget={onUpdateWidget} />
                ))}
              </>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════
          SECTION: No dataset bound
          ══════════════════════════════════════════════ */}
      {needsFields && !boundDataset && widget.datasetId && (
        <div style={{ padding: '16px', fontSize: 12, color: 'var(--ws-text-quaternary)', textAlign: 'center' }}>
          Dataset not found. It may have been removed.
        </div>
      )}
    </div>
  );
}

// ============================================================================
// FIELD ROW — clickable field in the "Available fields" list
// ============================================================================

function FieldRow({ col, widget, onUpdateWidget }: {
  col: DatasetColumn;
  widget: DashboardWidget;
  onUpdateWidget: (updates: Partial<DashboardWidget>) => void;
}) {
  const role = col.role || inferRole(col.type);
  const isX = widget.fieldX === col.name;
  const isY = widget.fieldY === col.name;
  const isColor = widget.fieldColor === col.name;
  const isAssigned = isX || isY || isColor;

  // Click to auto-assign: first dimension click → X, first measure click → Y
  const handleClick = () => {
    if (isAssigned) return; // already assigned
    if (role === 'measure') {
      if (!widget.fieldY) onUpdateWidget({ fieldY: col.name });
    } else {
      if (!widget.fieldX) onUpdateWidget({ fieldX: col.name });
      else if (!widget.fieldColor) onUpdateWidget({ fieldColor: col.name });
    }
  };

  return (
    <div
      onClick={handleClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 6,
        padding: '5px 4px', cursor: isAssigned ? 'default' : 'pointer',
        borderRadius: 3, fontSize: 12, color: 'var(--ws-text-secondary)',
        transition: 'background .08s',
        background: isAssigned ? 'rgba(45,114,210,.06)' : 'transparent',
      }}
      onMouseOver={e => { if (!isAssigned) (e.currentTarget.style.background = 'var(--ws-bg-hover)'); }}
      onMouseOut={e => { if (!isAssigned) (e.currentTarget.style.background = 'transparent'); }}
    >
      {/* Type icon */}
      <span style={{ fontSize: 11, width: 16, textAlign: 'center', flexShrink: 0 }}>
        {role === 'temporal' ? (
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.3"><circle cx="7" cy="7" r="5.5" /><path d="M7 4v3.5l2.5 1.5" /></svg>
        ) : role === 'measure' ? (
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="#238551" strokeWidth="1.3"><path d="M2 12l3-4 2.5 2 3-5 1.5 2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="#2d72d2" strokeWidth="1.3"><path d="M3 3h3v3H3zM8 3h3v3H8zM3 8h3v3H3zM8 8h3v3H8z" /></svg>
        )}
      </span>

      {/* Field name */}
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: isAssigned ? 600 : 400 }}>
        {col.displayName || col.name}
      </span>

      {/* Assignment badge */}
      {isX && <AssignBadge label="X" color="#2d72d2" />}
      {isY && <AssignBadge label="Y" color="#238551" />}
      {isColor && <AssignBadge label="C" color="#7c3aed" />}

      {/* Type hint */}
      {!isAssigned && (
        <span style={{ fontSize: 9, color: 'var(--ws-text-quaternary)', fontFamily: "'SF Mono', monospace", flexShrink: 0 }}>
          {col.type.toUpperCase().slice(0, 6)}
        </span>
      )}
    </div>
  );
}

// ============================================================================
// SMALL UI COMPONENTS
// ============================================================================

function AssignBadge({ label, color }: { label: string; color: string }) {
  return (
    <span style={{
      fontSize: 9, fontWeight: 700, color: '#fff', background: color,
      padding: '1px 5px', borderRadius: 3, flexShrink: 0, lineHeight: '14px',
    }}>
      {label}
    </span>
  );
}

function FieldWarning({ message }: { message: string }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'flex-start', gap: 5, marginTop: 4,
      padding: '5px 8px', borderRadius: 4,
      background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)',
    }}>
      <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="#f59e0b" strokeWidth="1.5" style={{ flexShrink: 0, marginTop: 1 }}>
        <path d="M7 1l6 11H1L7 1z" /><path d="M7 5.5v3M7 10h.01" />
      </svg>
      <span style={{ fontSize: 10, color: '#b45309', lineHeight: 1.3 }}>{message}</span>
    </div>
  );
}

function FieldBadge({ col }: { col?: DatasetColumn }) {
  if (!col) return null;
  const role = col.role || inferRole(col.type);
  const color = role === 'measure' ? '#238551' : role === 'temporal' ? '#f59e0b' : '#2d72d2';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 3 }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, flexShrink: 0 }} />
      <span style={{ fontSize: 10, color: 'var(--ws-text-quaternary)' }}>
        {role} · {col.type}
      </span>
    </div>
  );
}

// ============================================================================
// COLOR PICKER — Databricks-style palette grid
// ============================================================================

const VIZ_COLORS = [
  '#2d72d2', '#238551', '#7c3aed', '#f59e0b', '#ef4444',
  '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1',
];
const UI_COLORS = [
  '#64748b', '#6b7280', '#78716c', '#a3e635', '#2dd4bf',
  '#38bdf8', '#818cf8', '#c084fc', '#fb7185', '#fdba74',
];

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const [open, setOpen] = React.useState(false);

  return (
    <div style={{ position: 'relative' }}>
      <button onClick={() => setOpen(!open)} style={{
        display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px',
        border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-input-bg)',
        cursor: 'pointer', fontFamily: 'inherit', fontSize: 11, color: 'var(--ws-text-secondary)',
        width: '100%',
      }}>
        <span style={{ width: 16, height: 16, borderRadius: 3, background: value, border: '1px solid var(--ws-border)', flexShrink: 0 }} />
        <span style={{ flex: 1, textAlign: 'left' }}>{value}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 4l3 3 3-3" /></svg>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, zIndex: 20,
          background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
          borderRadius: 6, padding: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
        }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.3px' }}>Visualization</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4, marginBottom: 8 }}>
            {VIZ_COLORS.map(c => (
              <button key={c} onClick={() => { onChange(c); setOpen(false); }} style={{
                width: '100%', aspectRatio: '1', borderRadius: 4, border: value === c ? '2px solid var(--ws-text)' : '1px solid var(--ws-border-subtle)',
                background: c, cursor: 'pointer', padding: 0,
              }} />
            ))}
          </div>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '.3px' }}>UI</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
            {UI_COLORS.map(c => (
              <button key={c} onClick={() => { onChange(c); setOpen(false); }} style={{
                width: '100%', aspectRatio: '1', borderRadius: 4, border: value === c ? '2px solid var(--ws-text)' : '1px solid var(--ws-border-subtle)',
                background: c, cursor: 'pointer', padding: 0,
              }} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}