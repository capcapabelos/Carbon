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

import React, { useState, useMemo, useRef, useEffect } from 'react';
import styles from '../dashboards.module.css';
import type { DashboardWidget, DashboardDataset, DatasetColumn, WidgetType } from './types';
import { inferRole } from './types';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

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

type WidgetFieldKey = 'fieldX' | 'fieldY' | 'fieldColor' | 'fieldSize' | 'fieldLat' | 'fieldLng';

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
  ],
  line: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'all',        required: true },
    { label: 'Y Axis',   widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
  ],
  area: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'all',        required: true },
    { label: 'Y Axis',   widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
  ],
  scatter: [
    { label: 'X Axis',   widgetField: 'fieldX',       fieldFilter: 'all',        required: true },
    { label: 'Y Axis',   widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldColor',    fieldFilter: 'dimensions' },
    { label: 'Size',     widgetField: 'fieldSize',     fieldFilter: 'measures' },
  ],
  pie: [
    { label: 'Angle',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldX',       fieldFilter: 'dimensions', required: true },
  ],
  donut: [
    { label: 'Angle',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
    { label: 'Color',    widgetField: 'fieldX',       fieldFilter: 'dimensions', required: true },
  ],
  kpi: [
    { label: 'Value',    widgetField: 'fieldY',       fieldFilter: 'measures',   required: true },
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
  ],
  choropleth: [
    { label: 'Region',    widgetField: 'fieldX',        fieldFilter: 'dimensions', required: true },
    { label: 'Value',     widgetField: 'fieldY',        fieldFilter: 'measures',   required: true },
  ],
  table: [],
  text: [],
};

// All widget field keys for clearing on dataset change
const ALL_FIELD_KEYS: WidgetFieldKey[] = ['fieldX', 'fieldY', 'fieldColor', 'fieldSize', 'fieldLat', 'fieldLng'];

// Widget types that support drill-down (single dimension grouping). KPI,
// table, text, and map widgets stay out — drill semantics don't fit there.
const DRILLABLE_TYPES = new Set<WidgetType>([
  'bar', 'line', 'area', 'scatter', 'pie', 'donut', 'heatmap', 'funnel',
]);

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
  field, role, onClick, active, small, calculated, marker,
}: {
  field: string; role: 'dimension' | 'measure' | 'temporal';
  onClick?: () => void; active?: boolean; small?: boolean; calculated?: boolean;
  /** Ontology identity marker — 'pk' = primary key column, 'title' = display column. */
  marker?: 'pk' | 'title';
}) {
  const colors = {
    dimension: { bg: 'var(--ws-accent-primary-softer)', border: 'var(--ws-accent-primary-border)', text: 'var(--ws-accent-primary)' },
    measure: { bg: 'var(--ws-accent-success-softer)', border: 'var(--ws-accent-success-border)', text: 'var(--ws-accent-success)' },
    temporal: { bg: 'var(--ws-accent-amber-softer)', border: 'var(--ws-accent-amber-border)', text: 'var(--ws-accent-amber)' },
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
        color: active ? 'var(--ws-text-on-accent)' : c.text,
        fontSize: small ? 10.5 : 11.5,
        fontWeight: 600,
        cursor: 'pointer',
        fontFamily: 'inherit',
        whiteSpace: 'nowrap',
        transition: 'all .1s',
      }}
    >
      <span style={{ fontSize: small ? 8 : 9, opacity: 0.7 }}>
        {calculated ? 'ƒ' : role === 'measure' ? '𝚺' : role === 'temporal' ? '◷' : '▦'}
      </span>
      {field}
      {marker && (
        <span
          title={marker === 'pk' ? 'Primary key — unique identifier' : 'Title — display name for instances'}
          style={{
            fontSize: small ? 8.5 : 9.5, opacity: 0.85,
            marginLeft: 1, fontWeight: 700, letterSpacing: '.5px',
          }}
        >
          {marker === 'pk' ? '🔑' : '📛'}
        </span>
      )}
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
  primaryKeyColumn, titleColumn,
}: {
  label: string; value: string | undefined;
  fields: DatasetColumn[];
  onSelect: (field: string) => void;
  onClear: () => void;
  required?: boolean;
  /** When provided, dropdown items matching these column names get an
   *  ontology marker (🔑 / 📛) so users see identity at a glance. */
  primaryKeyColumn?: string | null;
  titleColumn?: string | null;
}) {
  const markerFor = (name: string): 'pk' | 'title' | undefined => {
    if (primaryKeyColumn && name === primaryKeyColumn) return 'pk';
    if (titleColumn && name === titleColumn) return 'title';
    return undefined;
  };
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = fields.find(f => f.name === value);
  const role = selected?.role || 'dimension';
  const roleColors: Record<string, string> = {
    dimension: 'var(--ws-accent-primary)', measure: 'var(--ws-accent-success)', temporal: 'var(--ws-accent-amber)',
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
          {value && markerFor(value) && (
            <span style={{ fontSize: 10, opacity: 0.85 }} title={markerFor(value) === 'pk' ? 'Primary key' : 'Title — display name'}>
              {markerFor(value) === 'pk' ? '🔑' : '📛'}
            </span>
          )}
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
                <div style={{ padding: '6px 10px 2px', fontSize: 10, fontWeight: 600, color: 'var(--ws-accent-success)', textTransform: 'uppercase', letterSpacing: '.3px' }}>
                  Measures
                </div>
                {measures.map(f => (
                  <FieldDropdownItem key={f.name} field={f} selected={f.name === value} marker={markerFor(f.name)} onSelect={() => { onSelect(f.name); setOpen(false); setSearch(''); }} />
                ))}
              </>
            )}

            {/* Fields/Dimensions section */}
            {dims.length > 0 && (
              <>
                <div style={{ padding: '6px 10px 2px', fontSize: 10, fontWeight: 600, color: 'var(--ws-accent-primary)', textTransform: 'uppercase', letterSpacing: '.3px' }}>
                  Fields
                </div>
                {dims.map(f => (
                  <FieldDropdownItem key={f.name} field={f} selected={f.name === value} marker={markerFor(f.name)} onSelect={() => { onSelect(f.name); setOpen(false); setSearch(''); }} />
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

function FieldDropdownItem({ field, selected, onSelect, marker }: {
  field: DatasetColumn; selected: boolean; onSelect: () => void;
  marker?: 'pk' | 'title';
}) {
  const role = field.role || 'dimension';
  const icon = field.calculated ? 'ƒ' : role === 'measure' ? '𝚺' : role === 'temporal' ? '◷' : '▦';
  const color = field.calculated ? 'var(--ws-accent-amber)' : role === 'measure' ? 'var(--ws-accent-success)' : role === 'temporal' ? 'var(--ws-accent-amber)' : 'var(--ws-accent-primary)';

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
      {marker && (
        <span
          title={marker === 'pk' ? 'Primary key' : 'Title — display name'}
          style={{ fontSize: 10, opacity: 0.85 }}
        >
          {marker === 'pk' ? '🔑' : '📛'}
        </span>
      )}
      {selected && <span style={{ fontSize: 13, color: 'var(--ws-accent-primary)' }}>&#10003;</span>}
    </div>
  );
}

// ============================================================================
// HIERARCHY EDITOR — ordered list of drill-down columns for chart widgets
// ============================================================================
//
// When configured, the widget's X axis dynamically becomes
// `hierarchy[currentDrillLevel]` and a click on a datum drills to the next
// rung instead of cross-filtering. Empty hierarchy = drill disabled, click
// behaviour reverts to cross-filter.

function HierarchyEditor({
  hierarchy, dimensions, onChange,
}: {
  hierarchy: string[];
  dimensions: DatasetColumn[];
  onChange: (next: string[]) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);

  const remove = (idx: number) => onChange(hierarchy.filter((_, i) => i !== idx));
  const append = (col: string) => {
    if (hierarchy.includes(col)) return;
    onChange([...hierarchy, col]);
    setPickerOpen(false);
  };

  const available = dimensions.filter(d => !hierarchy.includes(d.name));

  return (
    <div style={{ marginBottom: 14, position: 'relative' }}>
      <div style={{
        fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)',
        textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      }}>
        <span>Drill-down hierarchy</span>
        {hierarchy.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            style={{
              border: 'none', background: 'transparent', color: 'var(--ws-text-quaternary)',
              fontSize: 10, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
              textTransform: 'none', letterSpacing: 0,
            }}
            title="Remove the drill hierarchy"
          >
            Clear
          </button>
        )}
      </div>

      {hierarchy.length === 0 && (
        <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary)', marginBottom: 6, lineHeight: 1.4 }}>
          Add columns in order to enable click-to-drill (e.g. Region → City → Store).
        </div>
      )}

      {hierarchy.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', marginBottom: 6 }}>
          {hierarchy.map((col, i) => (
            <React.Fragment key={`${col}:${i}`}>
              {i > 0 && <span style={{ color: 'var(--ws-text-quaternary)', fontSize: 11 }}>›</span>}
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 4,
                padding: '3px 4px 3px 8px', borderRadius: 4,
                background: 'var(--ws-accent-primary-softer)',
                border: '1px solid var(--ws-accent-primary-border)',
                color: 'var(--ws-accent-primary)',
                fontSize: 11, fontWeight: 600,
              }}>
                <span style={{ fontSize: 9, opacity: 0.6 }}>{i + 1}.</span>
                {col}
                <button
                  type="button"
                  onClick={() => remove(i)}
                  aria-label={`Remove ${col} from hierarchy`}
                  style={{
                    border: 'none', background: 'transparent', color: 'inherit',
                    cursor: 'pointer', padding: '0 2px', fontSize: 13, lineHeight: 1, opacity: 0.7,
                  }}
                >
                  ×
                </button>
              </span>
            </React.Fragment>
          ))}
        </div>
      )}

      {available.length > 0 && (
        <button
          type="button"
          onClick={() => setPickerOpen(o => !o)}
          aria-expanded={pickerOpen}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            padding: '4px 10px', borderRadius: 4,
            border: '1px dashed var(--ws-border)',
            background: 'transparent', color: 'var(--ws-text-tertiary)',
            fontSize: 11, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          + Add level
        </button>
      )}

      {pickerOpen && available.length > 0 && (
        <div style={{
          position: 'absolute', bottom: '100%', left: 0, marginBottom: 4, zIndex: 50,
          width: 220, background: 'var(--ws-bg-elevated)',
          border: '1px solid var(--ws-border)', borderRadius: 6,
          boxShadow: '0 8px 24px rgba(0,0,0,.18)', maxHeight: 220, overflow: 'auto',
        }}>
          {available.map(col => (
            <button
              key={col.name}
              type="button"
              onClick={() => append(col.name)}
              style={{
                display: 'block', width: '100%', textAlign: 'left',
                padding: '6px 10px', border: 'none', background: 'transparent',
                color: 'var(--ws-text)', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--ws-bg-subtle)'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
            >
              <span style={{ fontSize: 9, color: col.role === 'temporal' ? 'var(--ws-accent-amber)' : 'var(--ws-accent-primary)', marginRight: 6 }}>
                {col.role === 'temporal' ? '◷' : '▦'}
              </span>
              {col.displayName || col.name}
            </button>
          ))}
        </div>
      )}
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
                color: v.type === value ? 'var(--ws-accent-primary)' : 'var(--ws-text)',
                background: v.type === value ? 'rgba(45,114,210,0.06)' : 'transparent',
                fontWeight: v.type === value ? 600 : 500,
              }}
              onMouseEnter={e => { if (v.type !== value) e.currentTarget.style.background = 'var(--ws-bg-subtle)'; }}
              onMouseLeave={e => { if (v.type !== value) e.currentTarget.style.background = 'transparent'; }}
            >
              <VizIcon type={v.type} size={16} />
              <span style={{ flex: 1 }}>{v.label}</span>
              {v.type === value && <span style={{ fontSize: 13, color: 'var(--ws-accent-primary)' }}>&#10003;</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// THEMED SELECT — custom dropdown that fully respects design tokens
// (native <select> options ignore CSS color in the OS popup)
// ============================================================================

function ThemedSelect({
  value, options, placeholder, onChange, openUp,
}: {
  value: string | undefined;
  options: { value: string; label: string }[];
  placeholder?: string;
  onChange: (value: string) => void;
  openUp?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = options.find(o => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div ref={rootRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setOpen(p => !p)}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 8,
          padding: '5px 8px', border: '1px solid var(--ws-border)',
          borderRadius: 4, background: 'var(--ws-input-bg)', color: 'var(--ws-text)',
          fontSize: 12, fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left',
        }}
      >
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {current?.label || placeholder || ''}
        </span>
        <span style={{ fontSize: 9, color: 'var(--ws-text-quaternary)' }}>▾</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute',
          ...(openUp ? { bottom: '100%', marginBottom: 2 } : { top: '100%', marginTop: 2 }),
          left: 0, right: 0, zIndex: 50,
          background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
          borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.18)', maxHeight: 280, overflow: 'auto',
        }}>
          {options.map(o => {
            const selected = o.value === value;
            return (
              <div
                key={o.value}
                onClick={() => { onChange(o.value); setOpen(false); }}
                style={{
                  padding: '6px 12px', cursor: 'pointer', fontSize: 12,
                  display: 'flex', alignItems: 'center', gap: 8,
                  color: selected ? 'var(--ws-accent-primary)' : 'var(--ws-text)',
                  background: selected ? 'rgba(45,114,210,0.06)' : 'transparent',
                  fontWeight: selected ? 600 : 500,
                }}
                onMouseEnter={e => { if (!selected) e.currentTarget.style.background = 'var(--ws-bg-subtle)'; }}
                onMouseLeave={e => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
              >
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {o.label}
                </span>
                {selected && <span style={{ fontSize: 13, color: 'var(--ws-accent-primary)' }}>&#10003;</span>}
              </div>
            );
          })}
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

  // Calculated fields appear as additional measure columns. They live in
  // dataset.calculatedFields and are evaluated client-side in WidgetChart;
  // here we just expose them in the panel so users can pick them like any
  // other measure. Collisions with real columns are filtered out (defensive
  // — the editor blocks them on save).
  const allFieldsWithCalc = useMemo((): DatasetColumn[] => {
    const calcs = currentDataset?.calculatedFields;
    if (!calcs?.length) return allFields;
    const realNames = new Set(allFields.map(f => f.name));
    const calcCols: DatasetColumn[] = calcs
      .filter(cf => cf.name && cf.expression && !realNames.has(cf.name))
      .map(cf => ({
        name: cf.name,
        type: 'numeric',
        displayName: cf.displayName || cf.name,
        role: 'measure' as const,
        calculated: true,
      }));
    return calcCols.length > 0 ? [...allFields, ...calcCols] : allFields;
  }, [allFields, currentDataset]);

  const dimensions = useMemo(() => allFieldsWithCalc.filter(f => f.role === 'dimension' || f.role === 'temporal'), [allFieldsWithCalc]);
  const measures = useMemo(() => allFieldsWithCalc.filter(f => f.role === 'measure'), [allFieldsWithCalc]);

  // Ontology snapshot — populated only when the bound dataset comes from an
  // object_type. Drives the identity header, the 🔑 / 📛 markers in pills
  // and dropdowns, and the "showing as <titleColumn>" hint below fieldX.
  const ontologyMeta = currentDataset?.ontology;
  const pkCol = ontologyMeta?.primaryKeyColumn || null;
  const titleCol = ontologyMeta?.titleColumn || null;
  const markerFor = (name: string): 'pk' | 'title' | undefined => {
    if (pkCol && name === pkCol) return 'pk';
    if (titleCol && name === titleCol) return 'title';
    return undefined;
  };

  // ── Dynamic slots for current widget type ──
  const wType = widget.type;
  const slots = WIDGET_SLOT_CONFIG[wType] || [];
  const isText = wType === 'text';
  const isTable = wType === 'table';
  const showAggregation = !isTable && !isText && slots.length > 0;

  // ── Check if a field is assigned to any slot ──
  const isFieldActive = (fieldName: string) =>
    slots.some(s => widget[s.widgetField] === fieldName);

  // ── Toggle: unassign if already in a slot, else auto-assign to first empty compatible slot ──
  const toggleDimension = (fieldName: string) => {
    const assignedSlot = slots.find(s => widget[s.widgetField] === fieldName);
    if (assignedSlot) {
      onUpdateWidget({ [assignedSlot.widgetField]: undefined });
      return;
    }
    const emptySlot = slots.find(s =>
      !widget[s.widgetField] &&
      (s.fieldFilter === 'all' || s.fieldFilter === 'dimensions')
    );
    if (emptySlot) onUpdateWidget({ [emptySlot.widgetField]: fieldName });
  };

  const toggleMeasure = (fieldName: string) => {
    const assignedSlot = slots.find(s => widget[s.widgetField] === fieldName);
    if (assignedSlot) {
      onUpdateWidget({ [assignedSlot.widgetField]: undefined });
      return;
    }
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
      case 'measures': return measures.length > 0 ? measures : allFieldsWithCalc;
      default: return allFieldsWithCalc;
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
          <ThemedSelect
            value={widget.datasetId || ''}
            placeholder="— Select dataset —"
            options={[
              { value: '', label: '— Select dataset —' },
              ...datasets
                .filter(ds => ds.resultSchema?.length > 0 || ds.cachedPreviewRows?.length)
                .map(ds => {
                  const rowCount = ds.resultRowCount || ds.cachedPreviewRows?.length || 0;
                  return { value: ds.id, label: `${ds.name}${rowCount > 0 ? ` (${rowCount} rows)` : ''}` };
                }),
            ]}
            onChange={dsId => {
              const clearFields: Partial<DashboardWidget> = { datasetId: dsId || undefined };
              for (const k of ALL_FIELD_KEYS) clearFields[k] = undefined;
              onUpdateWidget(clearFields);
            }}
          />
        </div>

        {/* ── Ontology identity card ── */}
        {/*
            Only shown when the bound dataset originates from an object_type.
            Surfaces the type's icon + plural_name + description so the user
            instantly knows they're configuring against an ontological entity
            (vs a raw dataset). Cero coste cuando es dataset raw.
        */}
        {currentDataset && ontologyMeta && (
          <div style={{
            display: 'flex', alignItems: 'flex-start', gap: 8,
            padding: '8px 10px', marginBottom: 14,
            borderRadius: 6,
            background: 'var(--ws-bg-subtle)',
            border: '1px solid var(--ws-border-subtle)',
          }}>
            <div style={{
              flexShrink: 0, width: 22, height: 22,
              borderRadius: 5,
              background: ontologyMeta.color ? `${ontologyMeta.color}22` : 'var(--ws-accent-primary-softer)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: ontologyMeta.color || 'var(--ws-accent-primary)',
            }}>
              {ontologyMeta.icon
                ? renderIconByName(ontologyMeta.icon, 14, ontologyMeta.color || 'var(--ws-accent-primary)')
                : <span style={{ fontSize: 11, fontWeight: 700 }}>◆</span>}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ws-text)', lineHeight: 1.3 }}>
                {ontologyMeta.pluralName || currentDataset.name}
              </div>
              {ontologyMeta.description && (
                <div style={{
                  fontSize: 10.5, color: 'var(--ws-text-tertiary)',
                  lineHeight: 1.4, marginTop: 2,
                  display: '-webkit-box', WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical' as any, overflow: 'hidden',
                }}>
                  {ontologyMeta.description}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── No dataset selected ── */}
        {!currentDataset && !isText && (
          <div style={{ padding: '16px 0', textAlign: 'center', color: 'var(--ws-text-quaternary)', fontSize: 12 }}>
            Select a dataset to configure fields
          </div>
        )}

        {/* ── Available fields (Dimensions & Measures) ── */}
        {currentDataset && allFieldsWithCalc.length > 0 && slots.length > 0 && (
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
                      calculated={f.calculated}
                      marker={markerFor(f.name)}
                      small
                      active={isFieldActive(f.name)}
                      onClick={() => toggleDimension(f.name)}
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
                      calculated={f.calculated}
                      marker={markerFor(f.name)}
                      small
                      active={isFieldActive(f.name)}
                      onClick={() => toggleMeasure(f.name)}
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
            {slots.map(slot => {
              const value = widget[slot.widgetField];
              // "Showing as <titleColumn>" appears below any slot whose
              // assigned value is the ontology PK and a title column exists
              // — tells the user the chart will substitute display names
              // automatically without them needing to swap fields.
              const showsDisplayHint =
                !!ontologyMeta && !!titleCol && !!value && value === pkCol;
              return (
                <React.Fragment key={slot.widgetField}>
                  <FieldSlot
                    label={slot.label}
                    required={slot.required}
                    value={value}
                    fields={getSlotFields(slot)}
                    onSelect={f => onUpdateWidget({ [slot.widgetField]: f })}
                    onClear={() => onUpdateWidget({ [slot.widgetField]: undefined })}
                    primaryKeyColumn={pkCol}
                    titleColumn={titleCol}
                  />
                  {showsDisplayHint && (
                    <div style={{
                      fontSize: 10.5, color: 'var(--ws-text-tertiary)',
                      padding: '2px 0 6px', lineHeight: 1.4,
                      display: 'flex', alignItems: 'center', gap: 4,
                    }}>
                      <span style={{ opacity: 0.7 }}>↳</span>
                      <span>showing as <strong style={{ color: 'var(--ws-accent-primary)', fontWeight: 600 }}>{titleCol}</strong></span>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        )}

        {/* ── Drill-down hierarchy ── */}
        {currentDataset && DRILLABLE_TYPES.has(wType) && dimensions.length > 0 && (
          <HierarchyEditor
            hierarchy={widget.hierarchy || []}
            dimensions={dimensions}
            onChange={next => onUpdateWidget({ hierarchy: next.length > 0 ? next : undefined })}
          />
        )}

        {/* ── Table: column info ── */}
        {currentDataset && isTable && allFieldsWithCalc.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 6 }}>
              Columns
            </div>
            <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginBottom: 4 }}>
              All {allFieldsWithCalc.length} columns shown. Table displays raw data from the dataset.
            </div>
          </div>
        )}

        {/* ── Aggregation ── */}
        {currentDataset && showAggregation && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 3 }}>
              Aggregation
            </div>
            <ThemedSelect
              value={widget.aggregation || 'SUM'}
              options={AGGREGATIONS.map(a => ({ value: a.value, label: a.label }))}
              onChange={v => onUpdateWidget({ aggregation: v })}
              openUp
            />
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
                    padding: '3px 10px', border: `1px solid ${active ? 'var(--ws-accent-primary)' : 'var(--ws-border)'}`,
                    borderRadius: 4, background: active ? 'rgba(45,114,210,0.1)' : 'transparent',
                    color: active ? 'var(--ws-accent-primary)' : 'var(--ws-text-tertiary)',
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
              <><strong style={{ color: 'var(--ws-text)' }}>{widget.aggregation || 'SUM'}</strong> of <strong style={{ color: 'var(--ws-accent-success)' }}>{widget.fieldY}</strong></>
            )}
            {widget.fieldX && widget.fieldY && ' by '}
            {widget.fieldX && (
              <strong style={{ color: 'var(--ws-accent-primary)' }}>{widget.fieldX}</strong>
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
