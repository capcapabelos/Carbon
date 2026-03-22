// components/workspace/tabs/dashboards/builder/WidgetConfigPanel.tsx
/**
 * WidgetConfigPanel — Right sidebar for configuring a selected widget
 *
 * Databricks-style dynamic field slot system:
 *   - Each widget type defines its own slots (X, Y, Color, Size, Tooltip, etc.)
 *   - Slots are rendered dynamically from WIDGET_SLOT_CONFIG
 *   - Field pills auto-assign to the first empty compatible slot
 *   - Dataset picker, aggregation, and widget size controls
 *
 * All changes propagate immediately via onUpdateWidget.
 */

'use client';

import React, { useState, useMemo } from 'react';
import styles from '../dashboards.module.css';
import type { DashboardWidget, DashboardDataset, DatasetColumn, WidgetType } from './types';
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

// ============================================================================
// DYNAMIC SLOT CONFIG — defines which field slots each widget type shows
// ============================================================================

type WidgetFieldKey = 'fieldX' | 'fieldY' | 'fieldColor' | 'fieldSize' | 'fieldTooltip' | 'fieldLat' | 'fieldLng';

interface SlotConfig {
  label: string;
  widgetField: WidgetFieldKey;
  fieldFilter: 'all' | 'dimensions' | 'measures';
  required?: boolean;
}

const WIDGET_SLOT_CONFIG: Record<WidgetType, SlotConfig[]> = {
  bar: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'all',        required: true },
    { label: 'Y Axis',   widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
    { label: 'Tooltip',  widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  line: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'all',        required: true },
    { label: 'Y Axis',   widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
    { label: 'Tooltip',  widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  area: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'all',        required: true },
    { label: 'Y Axis',   widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
    { label: 'Tooltip',  widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  scatter: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'all',        required: true },
    { label: 'Y Axis',   widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
    { label: 'Size',     widgetField: 'fieldSize',     fieldFilter: 'measures' },
    { label: 'Tooltip',  widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  pie: [
    { label: 'Angle',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldX',       fieldFilter: 'dimensions', required: true },
    { label: 'Tooltip',  widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  donut: [
    { label: 'Angle',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldX',       fieldFilter: 'dimensions', required: true },
    { label: 'Tooltip',  widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  kpi: [
    { label: 'Value',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Group by', widgetField: 'fieldX',       fieldFilter: 'dimensions' },
  ],
  funnel: [
    { label: 'Category', widgetField: 'fieldX',       fieldFilter: 'dimensions', required: true },
    { label: 'Value',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
  ],
  heatmap: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'dimensions', required: true },
    { label: 'Value',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
  ],
  point_map: [
    { label: 'Label',     widgetField: 'fieldX',        fieldFilter: 'dimensions', required: true },
    { label: 'Latitude',  widgetField: 'fieldLat',      fieldFilter: 'measures' },
    { label: 'Longitude', widgetField: 'fieldLng',      fieldFilter: 'measures' },
    { label: 'Color',     widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
    { label: 'Size',      widgetField: 'fieldSize',     fieldFilter: 'measures' },
    { label: 'Tooltip',   widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  choropleth: [
    { label: 'Region',    widgetField: 'fieldX',        fieldFilter: 'dimensions', required: true },
    { label: 'Value',     widgetField: 'fieldY',        fieldFilter: 'measures',   required: true },
    { label: 'Tooltip',   widgetField: 'fieldTooltip',  fieldFilter: 'all' },
  ],
  table: [],
  text: [],
};

// All widget field keys for clearing on dataset change
const ALL_FIELD_KEYS: WidgetFieldKey[] = ['fieldX', 'fieldY', 'fieldColor', 'fieldSize', 'fieldTooltip', 'fieldLat', 'fieldLng'];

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
// FIELD PILL — clickable field chip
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
// VISUALIZATION TYPE CATALOG
// ============================================================================

const VIZ_CATALOG: { type: WidgetType; label: string; icon: string }[] = [
  { type: 'bar',     label: 'Bar',       icon: 'bar' },
  { type: 'line',    label: 'Line',      icon: 'line' },
  { type: 'area',    label: 'Area',      icon: 'area' },
  { type: 'scatter', label: 'Scatter',   icon: 'scatter' },
  { type: 'pie',     label: 'Pie',       icon: 'pie' },
  { type: 'donut',   label: 'Donut',     icon: 'donut' },
  { type: 'kpi',     label: 'Counter',   icon: 'kpi' },
  { type: 'funnel',  label: 'Funnel',    icon: 'funnel' },
  { type: 'heatmap', label: 'Heatmap',   icon: 'heatmap' },
  { type: 'table',   label: 'Table',     icon: 'table' },
  { type: 'point_map',  label: 'Point Map',      icon: 'point_map' },
  { type: 'choropleth', label: 'Choropleth Map', icon: 'choropleth' },
  { type: 'text',       label: 'Text',           icon: 'text' },
];

function VizIcon({ type, size = 14 }: { type: string; size?: number }) {
  const s = { width: size, height: size, flexShrink: 0 as const };
  const c = 'currentColor';
  switch (type) {
    case 'bar': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3"><rect x="2" y="9" width="3" height="5" rx=".5" /><rect x="6.5" y="5" width="3" height="9" rx=".5" /><rect x="11" y="2" width="3" height="12" rx=".5" /></svg>;
    case 'line': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4"><path d="M2 12l3-4 3 2 3-5 3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case 'area': return <svg style={s} viewBox="0 0 16 16" fill="none"><path d="M2 12l3-4 3 2 3-5 3 3V14H2z" fill={c} opacity=".12" /><path d="M2 12l3-4 3 2 3-5 3 3" stroke={c} strokeWidth="1.4" strokeLinecap="round" /></svg>;
    case 'scatter': return <svg style={s} viewBox="0 0 16 16" fill={c}><circle cx="4" cy="11" r="1.3" /><circle cx="7" cy="6" r="1.3" /><circle cx="10" cy="9" r="1.3" /><circle cx="13" cy="4" r="1.3" /></svg>;
    case 'pie': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3"><circle cx="8" cy="8" r="5.5" /><path d="M8 2.5v5.5h5.5" /></svg>;
    case 'donut': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="2.2"><circle cx="8" cy="8" r="4.5" /></svg>;
    case 'kpi': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3"><rect x="2" y="3" width="12" height="10" rx="2" /><path d="M5 9V7M8 9V6M11 9V8" /></svg>;
    case 'funnel': return <svg style={s} viewBox="0 0 16 16" fill={c} opacity=".5"><path d="M1 3h14l-3 4H4zM4 8h8l-2 4H6z" /></svg>;
    case 'heatmap': return <svg style={s} viewBox="0 0 16 16" fill="none"><rect x="1" y="1" width="4" height="4" rx="1" fill={c} opacity=".2" /><rect x="6" y="1" width="4" height="4" rx="1" fill={c} opacity=".6" /><rect x="11" y="1" width="4" height="4" rx="1" fill={c} opacity=".9" /><rect x="1" y="6" width="4" height="4" rx="1" fill={c} opacity=".7" /><rect x="6" y="6" width="4" height="4" rx="1" fill={c} opacity=".3" /><rect x="11" y="6" width="4" height="4" rx="1" fill={c} opacity=".5" /></svg>;
    case 'table': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3"><rect x="1" y="1" width="14" height="14" rx="2" /><path d="M1 5h14M1 9h14M6 1v14" /></svg>;
    case 'point_map': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3"><circle cx="8" cy="6" r="3" /><path d="M8 9l-3 5h6z" fill={c} opacity=".3" /><circle cx="4" cy="11" r="1" fill={c} opacity=".4" /><circle cx="12" cy="10" r="1" fill={c} opacity=".4" /></svg>;
    case 'choropleth': return <svg style={s} viewBox="0 0 16 16" fill="none"><path d="M2 4l3-1 4 1 5-1v10l-5 1-4-1-3 1z" stroke={c} strokeWidth="1.2" fill={c} opacity=".1" /><path d="M5 3v10M9 4v10" stroke={c} strokeWidth="1" opacity=".4" /></svg>;
    case 'text': return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3"><path d="M4 3h8M8 3v10M5 13h6" strokeLinecap="round" /></svg>;
    default: return <svg style={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3"><rect x="2" y="2" width="12" height="12" rx="2" /></svg>;
  }
}

// ============================================================================
// FIELD SLOT — Databricks-style: label + "+" button or assigned field chip
// ============================================================================

function FieldSlot({
  label, value, fields, onSelect, onClear, required,
}: {
  label: string; value: string | undefined;
  fields: DatasetColumn[];
  onSelect: (field: string) => void;
  onClear: () => void;
  required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = fields.find(f => f.name === value);
  const role = selected?.role || 'dimension';
  const roleColors: Record<string, string> = {
    dimension: '#2d72d2', measure: '#238551', temporal: '#ca8a04',
  };

  const filtered = search
    ? fields.filter(f => (f.displayName || f.name).toLowerCase().includes(search.toLowerCase()))
    : fields;

  const measures = filtered.filter(f => f.role === 'measure');
  const dims = filtered.filter(f => f.role !== 'measure');

  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '6px 0',
      borderBottom: '1px solid var(--ws-border-subtle)',
      position: 'relative',
    }}>
      {/* Label */}
      <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ws-text-secondary)', minWidth: 60 }}>
        {label}
      </span>

      {/* Assigned field chip OR + button */}
      {value ? (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 4,
          padding: '3px 8px', borderRadius: 4,
          background: `${roleColors[role]}12`,
          border: `1px solid ${roleColors[role]}30`,
          color: roleColors[role],
          fontSize: 12, fontWeight: 600, cursor: 'pointer',
          maxWidth: 160, overflow: 'hidden',
        }}
          onClick={() => setOpen(p => !p)}
        >
          <span style={{ fontSize: 9, opacity: 0.7 }}>
            {role === 'measure' ? '𝚺' : role === 'temporal' ? '◷' : '▦'}
          </span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {selected?.displayName || value}
          </span>
          <button
            onClick={e => { e.stopPropagation(); onClear(); }}
            style={{
              border: 'none', background: 'none', color: roleColors[role],
              cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 0, marginLeft: 2, opacity: 0.6,
            }}
          >
            -
          </button>
        </div>
      ) : (
        <button
          onClick={() => { setOpen(p => !p); setSearch(''); }}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: 22, height: 22, borderRadius: 4,
            border: '1px solid var(--ws-border)',
            background: 'transparent', color: 'var(--ws-text-quaternary)',
            cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: 0,
          }}
        >
          +
        </button>
      )}

      {/* Dropdown */}
      {open && (
        <div style={{
          position: 'absolute', top: '100%', right: 0, marginTop: 2, zIndex: 50,
          width: 220, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
          borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.18)', overflow: 'hidden',
        }}>
          {/* Search */}
          <div style={{ padding: '6px 8px', borderBottom: '1px solid var(--ws-border-subtle)' }}>
            <input
              autoFocus
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search fields"
              style={{
                width: '100%', padding: '4px 6px', border: '1px solid var(--ws-border)',
                borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
                fontSize: 11.5, fontFamily: 'inherit', outline: 'none',
              }}
            />
          </div>

          <div style={{ maxHeight: 220, overflow: 'auto' }}>
            {/* Measures section */}
            {measures.length > 0 && (
              <>
                <div style={{ padding: '6px 10px 2px', fontSize: 10, fontWeight: 600, color: '#238551', textTransform: 'uppercase', letterSpacing: '.3px' }}>
                  Measures
                </div>
                {measures.map(f => (
                  <FieldDropdownItem key={f.name} field={f} selected={f.name === value} onSelect={() => { onSelect(f.name); setOpen(false); setSearch(''); }} />
                ))}
              </>
            )}

            {/* Fields/Dimensions section */}
            {dims.length > 0 && (
              <>
                <div style={{ padding: '6px 10px 2px', fontSize: 10, fontWeight: 600, color: '#2d72d2', textTransform: 'uppercase', letterSpacing: '.3px' }}>
                  Fields
                </div>
                {dims.map(f => (
                  <FieldDropdownItem key={f.name} field={f} selected={f.name === value} onSelect={() => { onSelect(f.name); setOpen(false); setSearch(''); }} />
                ))}
              </>
            )}

            {filtered.length === 0 && (
              <div style={{ padding: '12px 10px', fontSize: 11, color: 'var(--ws-text-quaternary)', textAlign: 'center' }}>
                No matching fields
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FieldDropdownItem({ field, selected, onSelect }: { field: DatasetColumn; selected: boolean; onSelect: () => void }) {
  const role = field.role || 'dimension';
  const icon = role === 'measure' ? '𝚺' : role === 'temporal' ? '◷' : '▦';
  const color = role === 'measure' ? '#238551' : role === 'temporal' ? '#ca8a04' : '#2d72d2';

  return (
    <div
      onClick={onSelect}
      style={{
        padding: '5px 10px', cursor: 'pointer', fontSize: 12,
        display: 'flex', alignItems: 'center', gap: 6,
        color: 'var(--ws-text)',
        background: selected ? 'var(--ws-bg-subtle)' : 'transparent',
      }}
      onMouseEnter={e => { if (!selected) e.currentTarget.style.background = 'var(--ws-bg-subtle)'; }}
      onMouseLeave={e => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
    >
      <span style={{ fontSize: 10, color, opacity: 0.7, fontFamily: 'serif' }}>{icon}</span>
      <span style={{ fontWeight: 500, flex: 1 }}>{field.displayName || field.name}</span>
      {selected && <span style={{ fontSize: 13, color: '#2d72d2' }}>&#10003;</span>}
    </div>
  );
}

// ============================================================================
// VISUALIZATION PICKER — dropdown to change widget type
// ============================================================================

function VisualizationPicker({ value, onChange }: { value: WidgetType; onChange: (t: WidgetType) => void }) {
  const [open, setOpen] = useState(false);
  const current = VIZ_CATALOG.find(v => v.type === value);

  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen(p => !p)}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 8,
          padding: '6px 10px', border: '1px solid var(--ws-border)',
          borderRadius: 6, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
          fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
        }}
      >
        <VizIcon type={value} size={16} />
        <span style={{ flex: 1 }}>{current?.label || value}</span>
        <span style={{ fontSize: 9, color: 'var(--ws-text-quaternary)' }}>▾</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 2, zIndex: 50,
          background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
          borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.18)', maxHeight: 280, overflow: 'auto',
        }}>
          {VIZ_CATALOG.map(v => (
            <div
              key={v.type}
              onClick={() => { onChange(v.type); setOpen(false); }}
              style={{
                padding: '6px 12px', cursor: 'pointer', fontSize: 12,
                display: 'flex', alignItems: 'center', gap: 8,
                color: v.type === value ? '#2d72d2' : 'var(--ws-text)',
                background: v.type === value ? 'rgba(45,114,210,0.06)' : 'transparent',
                fontWeight: v.type === value ? 600 : 500,
              }}
              onMouseEnter={e => { if (v.type !== value) e.currentTarget.style.background = 'var(--ws-bg-subtle)'; }}
              onMouseLeave={e => { if (v.type !== value) e.currentTarget.style.background = 'transparent'; }}
            >
              <VizIcon type={v.type} size={16} />
              <span style={{ flex: 1 }}>{v.label}</span>
              {v.type === value && <span style={{ fontSize: 13, color: '#2d72d2' }}>&#10003;</span>}
            </div>
          ))}
        </div>
      )}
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

  // ── Dynamic slots for current widget type ──
  const wType = widget.type;
  const slots = WIDGET_SLOT_CONFIG[wType] || [];
  const isText = wType === 'text';
  const isTable = wType === 'table';
  const showAggregation = !isTable && !isText && slots.length > 0;

  // ── Check if a field is assigned to any slot ──
  const isFieldActive = (fieldName: string) =>
    slots.some(s => widget[s.widgetField] === fieldName);

  // ── Auto-assign to first empty compatible slot ──
  const autoAssignDimension = (fieldName: string) => {
    const emptySlot = slots.find(s =>
      !widget[s.widgetField] &&
      (s.fieldFilter === 'all' || s.fieldFilter === 'dimensions')
    );
    if (emptySlot) onUpdateWidget({ [emptySlot.widgetField]: fieldName });
  };

  const autoAssignMeasure = (fieldName: string) => {
    const emptySlot = slots.find(s =>
      !widget[s.widgetField] &&
      (s.fieldFilter === 'all' || s.fieldFilter === 'measures')
    );
    if (emptySlot) onUpdateWidget({ [emptySlot.widgetField]: fieldName });
  };

  // ── Resolve filtered fields for a slot ──
  const getSlotFields = (slot: SlotConfig): DatasetColumn[] => {
    switch (slot.fieldFilter) {
      case 'dimensions': return dimensions;
      case 'measures': return measures.length > 0 ? measures : allFields;
      default: return allFields;
    }
  };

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

        {/* ── Visualization type ── */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 3 }}>
            Visualization
          </div>
          <VisualizationPicker
            value={widget.type}
            onChange={newType => {
              const clearFields: Partial<DashboardWidget> = { type: newType };
              for (const k of ALL_FIELD_KEYS) clearFields[k] = undefined;
              onUpdateWidget(clearFields);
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
              const clearFields: Partial<DashboardWidget> = { datasetId: dsId };
              for (const k of ALL_FIELD_KEYS) clearFields[k] = undefined;
              onUpdateWidget(clearFields);
            }}
            style={{
              width: '100%', padding: '5px 8px', border: '1px solid var(--ws-border)',
              borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
              fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
            }}
          >
            <option value="">— Select dataset —</option>
            {datasets
              .filter(ds => ds.resultSchema?.length > 0 || ds.cachedPreviewRows?.length)
              .map(ds => {
                const rowCount = ds.resultRowCount || ds.cachedPreviewRows?.length || 0;
                return (
                  <option key={ds.id} value={ds.id}>
                    {ds.name}{rowCount > 0 ? ` (${rowCount} rows)` : ''}
                  </option>
                );
              })}
          </select>
        </div>

        {/* ── No dataset selected ── */}
        {!currentDataset && !isText && (
          <div style={{ padding: '16px 0', textAlign: 'center', color: 'var(--ws-text-quaternary)', fontSize: 12 }}>
            Select a dataset to configure fields
          </div>
        )}

        {/* ── Available fields (Dimensions & Measures) ── */}
        {currentDataset && allFields.length > 0 && slots.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6 }}>
              Available fields
            </div>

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
                      active={isFieldActive(f.name)}
                      onClick={() => autoAssignDimension(f.name)}
                    />
                  ))}
                </div>
              </div>
            )}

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
                      active={isFieldActive(f.name)}
                      onClick={() => autoAssignMeasure(f.name)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Dynamic field slots ── */}
        {currentDataset && slots.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            {slots.map(slot => (
              <FieldSlot
                key={slot.widgetField}
                label={slot.label}
                required={slot.required}
                value={widget[slot.widgetField]}
                fields={getSlotFields(slot)}
                onSelect={f => onUpdateWidget({ [slot.widgetField]: f })}
                onClear={() => onUpdateWidget({ [slot.widgetField]: undefined })}
              />
            ))}
          </div>
        )}

        {/* ── Table: column info ── */}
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
        {currentDataset && showAggregation && (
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
        {currentDataset && (widget.fieldX || widget.fieldY) && (
          <div style={{
            padding: '8px 10px', borderRadius: 4,
            background: 'var(--ws-bg-subtle)', fontSize: 11, color: 'var(--ws-text-tertiary)',
            lineHeight: 1.5,
          }}>
            {widget.fieldY && (
              <><strong style={{ color: 'var(--ws-text)' }}>{widget.aggregation || 'SUM'}</strong> of <strong style={{ color: '#238551' }}>{widget.fieldY}</strong></>
            )}
            {widget.fieldX && widget.fieldY && ' by '}
            {widget.fieldX && (
              <strong style={{ color: '#2d72d2' }}>{widget.fieldX}</strong>
            )}
            {widget.fieldColor && (
              <> / <strong style={{ color: 'var(--ws-text)' }}>{widget.fieldColor}</strong></>
            )}
            {' from '}
            <strong style={{ color: 'var(--ws-text)' }}>{currentDataset.name}</strong>
          </div>
        )}
      </div>
    </div>
  );
}
