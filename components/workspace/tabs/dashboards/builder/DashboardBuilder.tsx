// components/workspace/tabs/dashboards/builder/DashboardBuilder.tsx — v3.1
/**
 * Dashboard Builder — Full dashboard authoring tool (SQL only)
 *
 * Dashboards run on SQL against `dataset` and `object_type` sources. Object
 * types attach through their backing dataset. Cypher and graph-only source
 * types (objects, link_type, twin_graph, knowledge) live in the Graphs tab.
 *
 * Pipeline:
 *   - DashboardDataset: query-based (SQL) + reference-based (attached source)
 *   - DatasetEditorPanel: Monaco editor + results table (Databricks-style)
 *   - WidgetChart + useWidgetData render live data via /api/dashboards/query
 *   - datasets[] persisted in dashboard metadata alongside widgets[]
 *
 * Props:
 *   dashboard       — the Dashboard object to edit
 *   userId          — Clerk user ID
 *   onBack          — navigate back to listing
 *   onUpdate        — propagate dashboard mutations to parent
 *   onSave          — persist dashboard to DB
 */

'use client';

import React, {
  useState, useCallback, useEffect, useRef, useMemo,
} from 'react';
import styles from '../dashboards.module.css';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import InlineRename from '@/components/workspace/shared/InlineRename';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import FavoriteStar from '@/components/workspace/shared/FavoriteStar';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';
import { DataSourcePanel, type AttachedSource, type SourceField } from '../data';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import OrphanIndicator from '@/components/sources/OrphanIndicator';
import DatasetEditorPanel from './DatasetEditorPanel';
import WidgetConfigSidebar from './WidgetConfigSidebar';
import WidgetChart from './charts/WidgetChart';
import WidgetErrorBoundary from './WidgetErrorBoundary';
import { useDashboardTelemetry } from './TelemetryContext';
import type { SaveResult, SaveFailureMode } from '@/lib/dashboards/save-types';
import { useFocusTrap, useEscape } from '@/lib/a11y';
import { EmptyState } from '../shared';
import type { DashboardDataset, WidgetFilter } from './types';
import { uid as genId, inferRole, migrateWidgetsToDatasets } from './types';
import { decodeBuilderState, writeBuilderStateToUrl } from '@/lib/dashboards/url-state';
import { clearWidgetDataCache } from './hooks/useWidgetData';
import { BacklinksButton } from '@/components/workspace/shared/BacklinksButton';
import RGL from 'react-grid-layout';
const ReactGridLayout = RGL as any;
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';

type RGLLayout = { i: string; x: number; y: number; w: number; h: number; minW?: number; minH?: number };

// ============================================================================
// TYPES (shared with DashboardTab — consider a shared types file)
// ============================================================================

export type WidgetType =
  | 'kpi' | 'bar' | 'line' | 'area' | 'pie' | 'scatter'
  | 'table' | 'heatmap' | 'funnel' | 'text' | 'donut'
  | 'point_map' | 'choropleth';

export interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  config: Record<string, any>;
  x?: number;
  y?: number;
  w: number;
  h: number;
  datasetId?: string;
  fieldX?: string;
  fieldY?: string;
  fieldColor?: string;
  fieldSize?: string;
  fieldLat?: string;
  fieldLng?: string;
  aggregation?: string;
  /** Drill-down hierarchy (3.E) — see types.ts for semantics. */
  hierarchy?: string[];
}

export interface Dashboard {
  id: string;
  fileId?: string;
  projectId?: string;
  name: string;
  description: string;
  status: 'draft' | 'published' | 'archived';
  widgets: DashboardWidget[];
  datasets: DashboardDataset[];
  attachedSources: AttachedSource[];
  dismissedNodeIds: string[];
  layout: string;
  createdAt: string;
  updatedAt: string;
  starred: boolean;
  tags: string[];
}

// ============================================================================
// CROSS-FILTERS
// ============================================================================
//
// A user click on a chart datum (bar, point, slice, cell) emits a cross-
// filter scoped to the source widget. Every other widget on the canvas
// re-queries with the filter appended; the source widget excludes its own
// emissions so it stays stable.
//
// Click semantics:
//   - first click on field=value      → apply
//   - click again same field=value    → clear (toggle off)
//   - click same field, new value     → replace value
//
// Each source widget can hold at most one filter per field. Filters from
// different widgets compose (AND).

interface CrossFilter {
  sourceWidgetId: string;
  sourceWidgetTitle: string;
  field: string;
  value: any;
}

// ============================================================================
// DRILL-DOWN — per-widget hierarchy navigation
// ============================================================================
//
// `DrillStep` is one rung climbed: the field+value the user clicked. The
// widget's effective fieldX advances to `widget.hierarchy[path.length]`.
// Empty path = top level. When path.length === hierarchy.length the user
// has reached the deepest rung and clicks become inert.

interface DrillStep {
  field: string;
  value: any;
}

type DrillStates = Record<string /* widgetId */, DrillStep[]>;

// Stable empty array — passed as the slot prop when a widget has no drill
// state, so React.memo doesn't see a fresh array per render.
const EMPTY_DRILL_PATH: DrillStep[] = [];

// ============================================================================
// TIME RANGE — global temporal scope shared across all widgets that have a
// detectable temporal column. Widgets without one ignore the range silently.
// ============================================================================

type TimeRangePreset =
  | 'all'
  | 'last_7d' | 'last_30d' | 'last_90d'
  | 'this_quarter' | 'ytd'
  | 'custom';

interface TimeRange {
  preset: TimeRangePreset;
  // Only populated for 'custom'. ISO 8601 timestamps; the picker normalises
  // a date-only `to` to end-of-day so today's rows are inclusive.
  from?: string;
  to?: string;
}

const TIME_RANGE_DEFAULT: TimeRange = { preset: 'all' };

const TIME_RANGE_PRESETS: { preset: Exclude<TimeRangePreset, 'all' | 'custom'>; label: string }[] = [
  { preset: 'last_7d',      label: 'Last 7 days' },
  { preset: 'last_30d',     label: 'Last 30 days' },
  { preset: 'last_90d',     label: 'Last 90 days' },
  { preset: 'this_quarter', label: 'This quarter' },
  { preset: 'ytd',          label: 'Year to date' },
];

/**
 * Resolve a TimeRange into concrete ISO bounds. Returns null when the range
 * imposes no filter (preset === 'all' or a custom range with missing bounds).
 *
 * `now` is injectable for deterministic tests.
 */
function resolveTimeRange(range: TimeRange, now: Date = new Date()): { from: string; to: string } | null {
  if (range.preset === 'all') return null;
  if (range.preset === 'custom') {
    if (!range.from || !range.to) return null;
    return { from: range.from, to: range.to };
  }
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const to = dayEnd.toISOString();
  const fromOffsetDays = (days: number) => {
    const f = new Date(dayStart); f.setDate(f.getDate() - (days - 1));
    return f.toISOString();
  };
  switch (range.preset) {
    case 'last_7d':  return { from: fromOffsetDays(7),  to };
    case 'last_30d': return { from: fromOffsetDays(30), to };
    case 'last_90d': return { from: fromOffsetDays(90), to };
    case 'this_quarter': {
      const qStartMonth = now.getMonth() - (now.getMonth() % 3);
      const f = new Date(now.getFullYear(), qStartMonth, 1);
      return { from: f.toISOString(), to };
    }
    case 'ytd': {
      const f = new Date(now.getFullYear(), 0, 1);
      return { from: f.toISOString(), to };
    }
    default: return null;
  }
}

function timeRangeLabel(range: TimeRange): string {
  if (range.preset === 'all') return 'All time';
  if (range.preset === 'custom') {
    const f = range.from?.slice(0, 10) ?? '';
    const t = range.to?.slice(0, 10) ?? '';
    return `${f} → ${t}`;
  }
  return TIME_RANGE_PRESETS.find(p => p.preset === range.preset)?.label ?? range.preset;
}

/**
 * First column tagged as temporal — falls back to a type sniff so legacy
 * datasets without explicit roles still get auto-detected. Returns null
 * when no time column exists; the caller skips the time filter for that
 * widget without warning.
 */
function firstTemporalField(dataset: DashboardDataset | undefined): string | null {
  if (!dataset?.resultSchema?.length) return null;
  const explicit = dataset.resultSchema.find(c => c.role === 'temporal');
  if (explicit) return explicit.name;
  const sniff = dataset.resultSchema.find(c => /timestamp|date|time/i.test(c.type || ''));
  return sniff?.name ?? null;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const WIDGET_CATALOG: { type: WidgetType; label: string; desc: string; icon: string }[] = [
  { type: 'kpi',     label: 'KPI Counter',    desc: 'Key metric with delta',    icon: 'counter' },
  { type: 'bar',     label: 'Bar Chart',      desc: 'Compare categories',       icon: 'bar' },
  { type: 'line',    label: 'Line Chart',     desc: 'Trends over time',         icon: 'line' },
  { type: 'area',    label: 'Area Chart',     desc: 'Volume trends',            icon: 'area' },
  { type: 'pie',     label: 'Pie Chart',      desc: 'Proportions',              icon: 'pie' },
  { type: 'donut',   label: 'Donut Chart',    desc: 'Proportional ring',        icon: 'donut' },
  { type: 'scatter', label: 'Scatter Plot',   desc: 'Correlation analysis',     icon: 'scatter' },
  { type: 'table',   label: 'Data Table',     desc: 'Tabular data view',        icon: 'table' },
  { type: 'heatmap', label: 'Heatmap',        desc: 'Matrix intensity',         icon: 'heatmap' },
  { type: 'funnel',     label: 'Funnel',          desc: 'Stage progression',        icon: 'funnel' },
  { type: 'point_map',  label: 'Point Map',       desc: 'Points on a globe',        icon: 'point_map' },
  { type: 'choropleth', label: 'Choropleth Map',  desc: 'Regions by value',         icon: 'choropleth' },
  { type: 'text',       label: 'Rich Text',       desc: 'Markdown / annotation',    icon: 'text' },
];

// ============================================================================
// SVG ICONS
// ============================================================================

function WidgetIcon({ type, size = 18, color }: { type: string; size?: number; color?: string }) {
  const c = color || 'currentColor';
  const s = { width: size, height: size, flexShrink: 0 as const };
  switch (type) {
    case 'counter':
    case 'kpi': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="4" width="14" height="10" rx="2" /><path d="M6 10V8M9 10V7M12 10V9" /></svg>;
    case 'bar': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="3" y="10" width="3" height="5" rx="0.5" /><rect x="7.5" y="6" width="3" height="9" rx="0.5" /><rect x="12" y="3" width="3" height="12" rx="0.5" /></svg>;
    case 'line': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6 3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case 'area': return <svg style={s} viewBox="0 0 18 18" fill="none"><path d="M2 14l4-5 3 2 4-6 3 3V15H2z" fill={c} opacity=".15" /><path d="M2 14l4-5 3 2 4-6 3 3" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case 'pie': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><circle cx="9" cy="9" r="6" /><path d="M9 3v6h6" /><path d="M9 9l-4.24 4.24" /></svg>;
    case 'donut': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="2.5"><circle cx="9" cy="9" r="5" /><path d="M9 4a5 5 0 013.54 8.54" stroke="var(--ws-accent-success)" strokeWidth="2.5" strokeLinecap="round" /></svg>;
    case 'scatter': return <svg style={s} viewBox="0 0 18 18" fill={c}><circle cx="5" cy="12" r="1.5" /><circle cx="8" cy="7" r="1.5" /><circle cx="12" cy="10" r="1.5" /><circle cx="14" cy="5" r="1.5" /><circle cx="6" cy="5" r="1.5" opacity=".5" /></svg>;
    case 'table': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="2" width="14" height="14" rx="2" /><path d="M2 6h14M2 10h14M7 2v14" /></svg>;
    case 'heatmap': return <svg style={s} viewBox="0 0 18 18" fill="none"><rect x="2" y="2" width="4" height="4" rx="1" fill={c} opacity=".2" /><rect x="7" y="2" width="4" height="4" rx="1" fill={c} opacity=".6" /><rect x="12" y="2" width="4" height="4" rx="1" fill={c} opacity=".9" /><rect x="2" y="7" width="4" height="4" rx="1" fill={c} opacity=".5" /><rect x="7" y="7" width="4" height="4" rx="1" fill={c} opacity=".3" /><rect x="12" y="7" width="4" height="4" rx="1" fill={c} opacity=".7" /><rect x="2" y="12" width="4" height="4" rx="1" fill={c} opacity=".8" /><rect x="7" y="12" width="4" height="4" rx="1" fill={c} opacity=".4" /><rect x="12" y="12" width="4" height="4" rx="1" fill={c} opacity=".1" /></svg>;
    case 'funnel': return <svg style={s} viewBox="0 0 18 18" fill={c} opacity=".6"><path d="M1 3h16l-3 4h-10zM4 8h10l-2 4H6zM6 13h6l-1.5 3h-3z" /></svg>;
    case 'point_map': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><circle cx="9" cy="7" r="3.5" /><path d="M9 10.5L5.5 16h7z" fill={c} opacity=".3" /><circle cx="4.5" cy="13" r="1" fill={c} opacity=".5" /><circle cx="14" cy="12" r="1" fill={c} opacity=".5" /></svg>;
    case 'choropleth': return <svg style={s} viewBox="0 0 18 18" fill="none"><path d="M2 4l4-1 4 1 6-1v12l-6 1-4-1-4 1z" stroke={c} strokeWidth="1.3" fill={c} opacity=".1" /><path d="M6 3v12M10 4v12" stroke={c} strokeWidth="1" opacity=".35" /></svg>;
    case 'text': return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><path d="M4 4h10M9 4v10M6 14h6" strokeLinecap="round" /></svg>;
    default: return <svg style={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4"><rect x="2" y="2" width="14" height="14" rx="2" /></svg>;
  }
}

function SourceCategoryIcon({ type, size = 16, meta }: { type: string; size?: number; meta?: Record<string, any> }) {
  const s = { width: size, height: size, flexShrink: 0 as const };

  // Object types (and datasets promoted from object_type) show their real Blueprint icon + color
  if (meta?.icon && (type === 'object_type' || meta?.promotedFrom === 'object_type')) {
    const color = meta.color || 'var(--ws-accent-primary)';
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        {renderIconByName(meta.icon, size, color)}
      </span>
    );
  }

  const iconMap: Record<string, { bp: string; color: string }> = {
    dataset: { bp: 'th', color: 'var(--ws-icon-dataset)' },
    object_type: { bp: 'page-layout', color: 'var(--ws-icon-object-type)' },
  };
  const cfg = iconMap[type] || { bp: 'document', color: 'var(--ws-icon-muted)' };
  return <>{renderIconByName(cfg.bp, size, cfg.color)}</>;
}

// ============================================================================
// SIDEBAR GROUP — collapsible section
// ============================================================================

function SidebarGroup({ groupKey, label, sources, previewSourceId, onSelect, onDetach, collapsedSections, toggleSection }: {
  groupKey: string; label: string; sources: AttachedSource[];
  previewSourceId: string | null;
  onSelect: (id: string) => void;
  onDetach: (id: string) => void;
  collapsedSections: Set<string>; toggleSection: (key: string) => void;
}) {
  const collapsed = collapsedSections.has(groupKey);

  return (
    <div>
      <div
        onClick={() => toggleSection(groupKey)}
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '7px 12px 5px', cursor: 'pointer', userSelect: 'none',
        }}
      >
        <svg width="8" height="8" viewBox="0 0 10 10" fill="var(--ws-text-quaternary)"
          style={{ flexShrink: 0, transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)', transition: 'transform .12s' }}>
          <path d="M3 1l5 4-5 4z" />
        </svg>
        <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px', color: 'var(--ws-text-quaternary)', flex: 1 }}>
          {label}
        </span>
        <span className={styles.sidebarGroupCount} aria-label={`${sources.length} items`}>{sources.length}</span>
      </div>

      {!collapsed && sources.map(src => (
        <div
          key={src.id}
          className={`${styles.dataSidebarItem} ${previewSourceId === src.id ? styles.dataSidebarItemActive : ''}`}
          onClick={() => onSelect(src.id)}
          style={{ gap: 6 }}
        >
          <SourceCategoryIcon type={src.type} size={14} meta={src.meta} />
          <span className={styles.dataSidebarItemName}>{src.displayName}</span>
          <OrphanIndicator
            orphaned={src.type === 'dataset' && src.meta?.status === 'orphaned'}
            size={11}
          />
          <button
            className={styles.dataSidebarItemMenu}
            onClick={e => { e.stopPropagation(); onDetach(src.id); }}
            aria-label={`Remove ${src.displayName}`}
            title="Remove"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="6" cy="3" r="0.8" fill="currentColor" /><circle cx="6" cy="6" r="0.8" fill="currentColor" /><circle cx="6" cy="9" r="0.8" fill="currentColor" /></svg>
          </button>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// PROPS
// ============================================================================

interface DashboardBuilderProps {
  dashboard: Dashboard;
  userId: string;
  onBack: () => void;
  onUpdate: (updated: Dashboard) => void;
  onSave: (dashboard: Dashboard) => Promise<SaveResult>;
  /** File ▸ New dashboard — returns to the listing and opens the create modal. */
  onNew?: () => void;
  /** Breadcrumb deep-link — opens Project & Files at the project root or a folder. */
  onOpenInFiles?: (projectId: string, folderId?: string | null) => void;
}

// ============================================================================
// WIDGET SLOT WITH RESIZE HANDLES — Databricks-style
// ============================================================================

const GRID_GAP = 12;
const GRID_ROW_H = 80;
const DEFAULT_WIDGET_H = 3;

// ============================================================================
// WIDGET SLOT — memoised so tocar un widget no re-renderiza los demás.
// ============================================================================
//
// Receives widget + dataset + userId + isSelected + stable callbacks.
// React.memo with default shallow equality handles the rest:
//   - widget and dataset keep identity when unchanged (immutable updates)
//   - onSelect/onRemove are deps=[] callbacks in the parent
//   - isSelected is a boolean
// Result: a 50-widget canvas only re-renders the slot whose props changed.

interface WidgetSlotProps {
  widget: DashboardWidget;
  dataset: DashboardDataset | undefined;
  userId: string;
  isSelected: boolean;
  crossFilters: CrossFilter[];
  resolvedTimeRange: { from: string; to: string } | null;
  drillPath: DrillStep[];
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onCrossFilter: (
    sourceWidget: DashboardWidget,
    sourceDataset: DashboardDataset | undefined,
    field: string,
    value: any,
  ) => void;
  onDrillDown: (widgetId: string, field: string, value: any) => void;
  onDrillUpTo: (widgetId: string, level: number) => void;
}

const WidgetSlot = React.memo(function WidgetSlot({
  widget, dataset, userId, isSelected, crossFilters, resolvedTimeRange, drillPath,
  onSelect, onRemove, onCrossFilter, onDrillDown, onDrillUpTo,
}: WidgetSlotProps) {
  const handleSelect = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onSelect(widget.id);
  }, [onSelect, widget.id]);

  const handleRemove = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onRemove(widget.id);
  }, [onRemove, widget.id]);

  // Time range applies if this widget's dataset has a temporal column.
  // Widgets without one ignore the global range silently — keeps mixed
  // dashboards (charts with time + lookup tables without it) coherent.
  const timeFilter: WidgetFilter | null = useMemo(() => {
    if (!resolvedTimeRange) return null;
    const tCol = firstTemporalField(dataset);
    if (!tCol) return null;
    return {
      field: tCol,
      operator: 'between' as const,
      value: [resolvedTimeRange.from, resolvedTimeRange.to],
    };
  }, [resolvedTimeRange, dataset]);

  // Drill-down: compute effective widget (X axis advances down the
  // hierarchy) and the per-step filters that scope the query.
  const hasHierarchy = !!widget.hierarchy && widget.hierarchy.length > 0;
  const drillLevel = drillPath.length;
  const hasActiveDrill = hasHierarchy && drillLevel > 0;
  const atDeepestLevel = hasHierarchy && drillLevel >= (widget.hierarchy?.length ?? 0);

  const effectiveWidget = useMemo<DashboardWidget>(() => {
    if (!hasHierarchy) return widget;
    const targetLevel = Math.min(drillLevel, (widget.hierarchy!.length - 1));
    const newFieldX = widget.hierarchy![targetLevel];
    if (newFieldX === widget.fieldX) return widget;
    return { ...widget, fieldX: newFieldX };
  }, [widget, hasHierarchy, drillLevel]);

  const drillFilters: WidgetFilter[] = useMemo(
    () => drillPath.map(s => ({ field: s.field, operator: 'eq' as const, value: s.value })),
    [drillPath],
  );

  // Cross-filters from OTHER widgets + time + own drill filters.
  const ownGlobalFilters: WidgetFilter[] = useMemo(() => {
    const fromCross: WidgetFilter[] = crossFilters
      .filter(f => f.sourceWidgetId !== widget.id)
      .map(f => ({ field: f.field, operator: 'eq' as const, value: f.value }));
    const merged = [...fromCross, ...drillFilters];
    return timeFilter ? [...merged, timeFilter] : merged;
  }, [crossFilters, widget.id, drillFilters, timeFilter]);

  // Click router: hierarchy widget → drill; otherwise → cross-filter (existing).
  // At the deepest level, clicks become inert (no further drill possible).
  const onChartClick = useCallback(
    (field: string, value: any) => {
      if (hasHierarchy) {
        if (atDeepestLevel) return;
        onDrillDown(widget.id, field, value);
      } else {
        onCrossFilter(widget, dataset, field, value);
      }
    },
    [hasHierarchy, atDeepestLevel, onDrillDown, onCrossFilter, widget, dataset],
  );

  const handleBreadcrumbHome = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onDrillUpTo(widget.id, 0);
  }, [onDrillUpTo, widget.id]);

  const handleBreadcrumbStep = useCallback((toLevel: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    onDrillUpTo(widget.id, toLevel);
  }, [onDrillUpTo, widget.id]);

  return (
    <div
      className={`${styles.widgetSlot} ${isSelected ? styles.widgetSlotSelected : ''}`}
      onClick={handleSelect}
      role="gridcell"
      aria-selected={isSelected}
      aria-label={`${widget.title} — ${widget.type} widget`}
      tabIndex={isSelected ? 0 : -1}
      data-widget-id={widget.id}
    >
      <div className={styles.widgetHeader} style={{ cursor: 'grab' }}>
        <WidgetIcon type={widget.type} size={14} color="var(--ws-text-tertiary)" />
        <span className={styles.widgetTitle}>{widget.title}</span>
        <button
          className={styles.widgetHeaderBtn}
          onClick={handleRemove}
          aria-label={`Remove widget ${widget.title}`}
          title="Remove widget"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l8 8M10 2l-8 8" /></svg>
        </button>
      </div>
      {hasActiveDrill && (
        <DrillBreadcrumb
          hierarchy={widget.hierarchy!}
          drillPath={drillPath}
          onHome={handleBreadcrumbHome}
          onStep={handleBreadcrumbStep}
        />
      )}
      <div className={styles.widgetBody}>
        <WidgetErrorBoundary widget={effectiveWidget} dataset={dataset}>
          <WidgetChart
            widget={effectiveWidget}
            dataset={dataset}
            userId={userId}
            globalFilters={ownGlobalFilters}
            onCrossFilter={onChartClick}
          />
        </WidgetErrorBoundary>
      </div>
    </div>
  );
});

// ============================================================================
// CROSS-FILTER BAR — sticky strip above the grid showing active filters
// ============================================================================
//
// Lives inside the canvas (not the toolbar) because the filters affect the
// canvas. Each pill names the source widget so users can trace where a
// filter came from. Single click on a pill's × removes that filter; "Clear
// all" wipes them all.

function formatFilterValue(value: any): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const s = String(value);
  return s.length > 24 ? s.slice(0, 22) + '…' : s;
}

function CrossFilterBar({
  crossFilters, onRemove, onClearAll,
}: {
  crossFilters: CrossFilter[];
  onRemove: (sourceWidgetId: string, field: string) => void;
  onClearAll: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="Active cross-filters"
      style={{
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6,
        padding: '8px 12px', marginBottom: 10,
        background: 'var(--ws-bg-subtle)',
        border: '1px solid var(--ws-border-subtle)',
        borderRadius: 6,
        position: 'sticky', top: 0, zIndex: 5,
      }}
    >
      <span style={{
        fontSize: 10, fontWeight: 700, color: 'var(--ws-text-quaternary)',
        textTransform: 'uppercase', letterSpacing: '.4px', marginRight: 4,
      }}>
        Filters
      </span>

      {crossFilters.map(f => (
        <span
          key={`${f.sourceWidgetId}:${f.field}`}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '3px 4px 3px 10px',
            background: 'var(--ws-accent-primary-softer)',
            border: '1px solid var(--ws-accent-primary-border)',
            borderRadius: 4,
            color: 'var(--ws-accent-primary)',
            fontSize: 11.5, fontWeight: 600,
            maxWidth: 320,
          }}
        >
          <span style={{
            color: 'var(--ws-text-tertiary)', fontWeight: 500,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 110,
          }}>
            {f.sourceWidgetTitle}
          </span>
          <span style={{ opacity: 0.5 }}>·</span>
          <span style={{ fontFamily: "'SF Mono', monospace", fontSize: 11 }}>
            {f.field} = {formatFilterValue(f.value)}
          </span>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRemove(f.sourceWidgetId, f.field); }}
            aria-label={`Remove filter ${f.field} from ${f.sourceWidgetTitle}`}
            style={{
              border: 'none', background: 'transparent',
              color: 'var(--ws-accent-primary)',
              cursor: 'pointer', padding: '0 4px', fontSize: 14, lineHeight: 1,
              opacity: 0.7,
            }}
          >
            ×
          </button>
        </span>
      ))}

      {crossFilters.length > 1 && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onClearAll(); }}
          aria-label="Clear all cross-filters"
          style={{
            marginLeft: 'auto',
            padding: '4px 10px', border: '1px solid var(--ws-border)',
            background: 'transparent', color: 'var(--ws-text-tertiary)',
            borderRadius: 4, cursor: 'pointer',
            fontSize: 11, fontWeight: 600, fontFamily: 'inherit',
          }}
        >
          Clear all
        </button>
      )}
    </div>
  );
}

// ============================================================================
// DRILL BREADCRUMB — strip below widget header showing drill path
// ============================================================================
//
// Renders only when the widget is below top of its hierarchy. Each crumb is
// a button: clicking it climbs back to that level, dropping deeper steps.
// "All" is the implicit top-level crumb.

function DrillBreadcrumb({
  hierarchy, drillPath, onHome, onStep,
}: {
  hierarchy: string[];
  drillPath: DrillStep[];
  onHome: (e: React.MouseEvent) => void;
  onStep: (toLevel: number) => (e: React.MouseEvent) => void;
}) {
  const currentField = hierarchy[Math.min(drillPath.length, hierarchy.length - 1)];
  return (
    <div
      role="navigation"
      aria-label="Drill-down breadcrumb"
      style={{
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4,
        padding: '4px 10px',
        borderBottom: '1px solid var(--ws-border-subtle)',
        background: 'var(--ws-bg-subtle)',
        fontSize: 11, color: 'var(--ws-text-tertiary)',
      }}
    >
      <button
        type="button"
        onClick={onHome}
        aria-label="Reset drill — back to top of hierarchy"
        title="Back to top"
        style={{
          border: 'none', background: 'transparent', padding: '2px 4px',
          color: 'var(--ws-accent-primary)', fontSize: 11, fontWeight: 600,
          cursor: 'pointer', fontFamily: 'inherit',
        }}
      >
        All
      </button>
      {drillPath.map((step, i) => {
        const isLast = i === drillPath.length - 1;
        return (
          <React.Fragment key={`${step.field}:${i}`}>
            <span style={{ opacity: 0.4 }}>›</span>
            <button
              type="button"
              onClick={onStep(i)}
              aria-label={`Climb back to ${step.field}`}
              title={`${step.field}: ${String(step.value)}`}
              style={{
                border: 'none', background: 'transparent', padding: '2px 4px',
                color: isLast ? 'var(--ws-text)' : 'var(--ws-accent-primary)',
                fontSize: 11, fontWeight: isLast ? 700 : 600,
                cursor: 'pointer', fontFamily: 'inherit',
                maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}
            >
              {String(step.value)}
            </button>
          </React.Fragment>
        );
      })}
      <span style={{ opacity: 0.4, marginLeft: 4 }}>·</span>
      <span style={{ fontSize: 10, fontStyle: 'italic', opacity: 0.7 }}>
        showing {currentField}
      </span>
    </div>
  );
}

// ============================================================================
// TIME RANGE PICKER — toolbar dropdown
// ============================================================================
//
// Owns its own open/close state. Custom mode reveals two date inputs; the
// `to` input is normalised to end-of-day on submit so today's rows are
// inclusive.

function TimeRangePicker({
  value, onChange,
}: {
  value: TimeRange;
  onChange: (next: TimeRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(value.from?.slice(0, 10) ?? '');
  const [draftTo, setDraftTo] = useState(value.to?.slice(0, 10) ?? '');
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const isActive = value.preset !== 'all';

  const choosePreset = (preset: TimeRangePreset) => {
    if (preset === 'custom') {
      // Switch to custom mode but keep the dropdown open so user can pick dates
      onChange({ preset: 'custom', from: value.from, to: value.to });
      return;
    }
    onChange({ preset });
    setOpen(false);
  };

  const applyCustom = () => {
    if (!draftFrom || !draftTo) return;
    // Normalise: from = start-of-day, to = end-of-day so the range is inclusive
    const from = new Date(`${draftFrom}T00:00:00`).toISOString();
    const to = new Date(`${draftTo}T23:59:59.999`).toISOString();
    onChange({ preset: 'custom', from, to });
    setOpen(false);
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Time range filter"
        title="Time range filter"
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 6,
          padding: '4px 10px', borderRadius: 4,
          border: `1px solid ${isActive ? 'var(--ws-accent-primary-border)' : 'var(--ws-border)'}`,
          background: isActive ? 'var(--ws-accent-primary-softer)' : 'var(--ws-bg-elevated)',
          color: isActive ? 'var(--ws-accent-primary)' : 'var(--ws-text-secondary)',
          fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
        }}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 4v4l2.5 2.5" strokeLinecap="round" />
        </svg>
        <span style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {timeRangeLabel(value)}
        </span>
        <span style={{ fontSize: 9, opacity: 0.6 }}>▾</span>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Time range presets"
          style={{
            position: 'absolute', top: '100%', right: 0, marginTop: 4, zIndex: 50,
            width: 240, background: 'var(--ws-bg-elevated)',
            border: '1px solid var(--ws-border)', borderRadius: 6,
            boxShadow: '0 8px 24px rgba(0,0,0,.18)', overflow: 'hidden',
            padding: 4,
          }}
        >
          <PickerRow
            label="All time"
            selected={value.preset === 'all'}
            onClick={() => choosePreset('all')}
          />
          <div style={{ height: 1, background: 'var(--ws-border-subtle)', margin: '4px 0' }} />
          {TIME_RANGE_PRESETS.map(p => (
            <PickerRow
              key={p.preset}
              label={p.label}
              selected={value.preset === p.preset}
              onClick={() => choosePreset(p.preset)}
            />
          ))}
          <div style={{ height: 1, background: 'var(--ws-border-subtle)', margin: '4px 0' }} />
          <PickerRow
            label="Custom range"
            selected={value.preset === 'custom'}
            onClick={() => choosePreset('custom')}
          />

          {value.preset === 'custom' && (
            <div style={{ padding: '8px 10px 6px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 10, color: 'var(--ws-text-quaternary)', fontWeight: 600, letterSpacing: '.3px', textTransform: 'uppercase' }}>
                From
                <input
                  type="date"
                  value={draftFrom}
                  onChange={e => setDraftFrom(e.target.value)}
                  style={{
                    display: 'block', width: '100%', marginTop: 2,
                    padding: '4px 6px', border: '1px solid var(--ws-border)',
                    borderRadius: 4, background: 'var(--ws-input-bg)',
                    color: 'var(--ws-text)', fontSize: 11.5, fontFamily: 'inherit',
                  }}
                />
              </label>
              <label style={{ fontSize: 10, color: 'var(--ws-text-quaternary)', fontWeight: 600, letterSpacing: '.3px', textTransform: 'uppercase' }}>
                To
                <input
                  type="date"
                  value={draftTo}
                  onChange={e => setDraftTo(e.target.value)}
                  style={{
                    display: 'block', width: '100%', marginTop: 2,
                    padding: '4px 6px', border: '1px solid var(--ws-border)',
                    borderRadius: 4, background: 'var(--ws-input-bg)',
                    color: 'var(--ws-text)', fontSize: 11.5, fontFamily: 'inherit',
                  }}
                />
              </label>
              <button
                type="button"
                onClick={applyCustom}
                disabled={!draftFrom || !draftTo}
                style={{
                  marginTop: 4, padding: '5px 10px', borderRadius: 4,
                  border: '1px solid var(--ws-accent-primary)',
                  background: (!draftFrom || !draftTo) ? 'var(--ws-bg-subtle)' : 'var(--ws-accent-primary)',
                  color: (!draftFrom || !draftTo) ? 'var(--ws-text-quaternary)' : 'var(--ws-text-on-accent)',
                  fontSize: 11.5, fontWeight: 600,
                  cursor: (!draftFrom || !draftTo) ? 'not-allowed' : 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                Apply
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SHARE LINK BUTTON — copies the current URL (with ?d, ?t, ?cf, ?w) to
// clipboard. Recipient opens it in any tab → same dashboard, same filters,
// same time range, same selected widget.
// ============================================================================

function ShareLinkButton() {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const handleCopy = async () => {
    if (typeof window === 'undefined') return;
    const href = window.location.href;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(href);
      } else {
        // Legacy fallback for browsers without async clipboard API
        const ta = document.createElement('textarea');
        ta.value = href;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked (e.g., insecure context) — silently no-op.
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label="Copy shareable link to this view"
      title={copied ? 'Link copied' : 'Copy shareable link'}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '4px 10px', borderRadius: 4,
        border: `1px solid ${copied ? 'var(--ws-accent-success-border)' : 'var(--ws-border)'}`,
        background: copied ? 'var(--ws-accent-success-softer)' : 'var(--ws-bg-elevated)',
        color: copied ? 'var(--ws-accent-success)' : 'var(--ws-text-secondary)',
        fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
        transition: 'all .15s',
      }}
    >
      {copied ? (
        <>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 8l3.5 3.5L13 4" />
          </svg>
          Copied
        </>
      ) : (
        <>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M9 3h-5a1 1 0 00-1 1v8a1 1 0 001 1h6a1 1 0 001-1v-1" />
            <path d="M7 6h5a1 1 0 011 1v5a1 1 0 01-1 1h-5a1 1 0 01-1-1V7a1 1 0 011-1z" />
          </svg>
          Share link
        </>
      )}
    </button>
  );
}

function PickerRow({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      style={{
        display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between',
        padding: '6px 10px', borderRadius: 4,
        border: 'none', background: selected ? 'var(--ws-bg-subtle)' : 'transparent',
        color: selected ? 'var(--ws-accent-primary)' : 'var(--ws-text)',
        fontSize: 12, fontWeight: selected ? 600 : 500,
        cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
      }}
      onMouseEnter={e => { if (!selected) e.currentTarget.style.background = 'var(--ws-bg-subtle)'; }}
      onMouseLeave={e => { if (!selected) e.currentTarget.style.background = 'transparent'; }}
    >
      <span>{label}</span>
      {selected && <span style={{ fontSize: 13 }}>&#10003;</span>}
    </button>
  );
}

// ============================================================================
// CANVAS WITH GRID — react-grid-layout powered free-form canvas
// ============================================================================

function CanvasWithGrid({
  widgets, datasets, cols, selectedWidgetId, userId,
  crossFilters, onCrossFilter, onRemoveCrossFilter, onClearAllCrossFilters,
  resolvedTimeRange,
  drillStates, onDrillDown, onDrillUpTo, onResetDrill,
  onSelectWidget, onRemoveWidget, onLayoutChange, onShowWidgetPicker, addWidget,
}: {
  widgets: DashboardWidget[]; datasets: DashboardDataset[]; cols: number;
  selectedWidgetId: string | null; userId: string;
  crossFilters: CrossFilter[];
  onCrossFilter: (
    sourceWidget: DashboardWidget,
    sourceDataset: DashboardDataset | undefined,
    field: string,
    value: any,
  ) => void;
  onRemoveCrossFilter: (sourceWidgetId: string, field: string) => void;
  onClearAllCrossFilters: () => void;
  resolvedTimeRange: { from: string; to: string } | null;
  drillStates: DrillStates;
  onDrillDown: (widgetId: string, field: string, value: any) => void;
  onDrillUpTo: (widgetId: string, level: number) => void;
  onResetDrill: (widgetId: string) => void;
  onSelectWidget: (id: string | null) => void;
  onRemoveWidget: (id: string) => void;
  onLayoutChange: (widgets: DashboardWidget[]) => void;
  onShowWidgetPicker: () => void;
  addWidget: (type: WidgetType) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(800);

  // Measure canvas width
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        setCanvasWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    setCanvasWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Adaptive grid: shrink columns on narrow viewports so widgets don't
  // squish below usability. On touch-size viewports we also disable
  // drag/resize — otherwise react-grid-layout gestures fight with
  // native scroll.
  const effectiveCols = canvasWidth < 640 ? 4 : canvasWidth < 1024 ? 8 : cols;
  const touchMode = canvasWidth < 768;

  const layout = useMemo(() =>
    widgets.map((w) => {
      // Migrate old 2-3 col grid widths to 12-col grid
      let ww = w.w || 4;
      if (ww <= 3) ww = ww * 4; // 1→4, 2→8, 3→12
      return {
        i: w.id,
        x: w.x ?? 0,
        y: w.y ?? Infinity,
        w: Math.min(ww, 12),
        h: (!w.h || w.h === 1) ? DEFAULT_WIDGET_H : w.h,
        minW: 2,
        minH: 2,
      };
    }),
  [widgets]);

  const handleLayoutChange = useCallback((newLayout: any[]) => {
    let changed = false;
    const nextWidgets = widgets.map(w => {
      const item = newLayout.find((l: any) => l.i === w.id);
      if (!item) return w;
      const curH = (!w.h || w.h === 1) ? DEFAULT_WIDGET_H : w.h;
      if (w.x !== item.x || w.y !== item.y || w.w !== item.w || curH !== item.h) {
        changed = true;
        return { ...w, x: item.x, y: item.y, w: item.w, h: item.h };
      }
      return w;
    });
    if (changed) onLayoutChange(nextWidgets);
  }, [widgets, onLayoutChange]);

  if (widgets.length === 0) {
    return (
      <div className={styles.builderCanvas} onClick={() => onSelectWidget(null)} ref={canvasRef}>
        <div className={styles.canvasEmpty}>
          <div className={styles.canvasEmptyIcon}>
            {renderIconByName('page-layout', 64, '#8b8b96')}
          </div>
          <p className={styles.canvasEmptyPhrase}>
            This page is empty.{' '}
            <button
              className={styles.canvasEmptyLink}
              onClick={e => { e.stopPropagation(); onShowWidgetPicker(); }}
            >
              Add a visualization
            </button>
            {' '}or{' '}
            <button
              className={styles.canvasEmptyLink}
              onClick={e => { e.stopPropagation(); addWidget('text'); }}
            >
              add rich text
            </button>
            {' '}to get started.
          </p>
        </div>
      </div>
    );
  }

  const handleCanvasKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.getAttribute('role') !== 'gridcell') return;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedWidgetId) {
        e.preventDefault();
        onRemoveWidget(selectedWidgetId);
      }
      return;
    }

    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;

    const currentIdx = selectedWidgetId ? widgets.findIndex(w => w.id === selectedWidgetId) : -1;
    if (currentIdx === -1 || widgets.length === 0) return;

    const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    const nextIdx = forward
      ? (currentIdx + 1) % widgets.length
      : (currentIdx - 1 + widgets.length) % widgets.length;

    e.preventDefault();
    const nextId = widgets[nextIdx].id;
    onSelectWidget(nextId);
    requestAnimationFrame(() => {
      canvasRef.current?.querySelector<HTMLElement>(`[data-widget-id="${nextId}"]`)?.focus();
    });
  };

  return (
    <div
      className={styles.builderCanvas}
      onClick={() => onSelectWidget(null)}
      onKeyDown={handleCanvasKey}
      ref={canvasRef}
      role="grid"
      aria-label="Dashboard widgets"
    >
      {crossFilters.length > 0 && (
        <CrossFilterBar
          crossFilters={crossFilters}
          onRemove={onRemoveCrossFilter}
          onClearAll={onClearAllCrossFilters}
        />
      )}

      {/* Floating toolbar — sticky at the top of the canvas scroll area.
          Horizontally centered by the wrapper's flex layout so it shares
          its axis with the "Add widget" button at the bottom of the canvas
          (both reference canvas content width, not the viewport). */}
      <div className={styles.canvasToolbarSticky}>
        <div className={styles.canvasToolbar}>
          <button className={styles.canvasToolBtn} aria-label="Add visualization" title="Add visualization" onClick={e => { e.stopPropagation(); onShowWidgetPicker(); }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 14l4-5 3 2 4-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button className={styles.canvasToolBtn} aria-label="Add text box" title="Add text box" onClick={e => { e.stopPropagation(); addWidget('text'); }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2" width="12" height="12" rx="1.5" /><path d="M5 8h6M8 5v6" /></svg>
          </button>
        </div>
      </div>

      <ReactGridLayout
        className={styles.builderCanvasGrid}
        layout={layout}
        cols={effectiveCols}
        rowHeight={GRID_ROW_H}
        width={canvasWidth}
        margin={[GRID_GAP, GRID_GAP]}
        containerPadding={[0, 0]}
        isDraggable={!touchMode}
        isResizable={!touchMode}
        draggableHandle={`.${styles.widgetHeader}`}
        resizeHandles={['se', 'sw', 'ne', 'nw', 'e', 'w', 'n', 's']}
        onLayoutChange={handleLayoutChange}
        onDragStart={(...args: any[]) => { const item = args[1]; if (item?.i) onSelectWidget(item.i); }}
        onResizeStart={(...args: any[]) => { const item = args[1]; if (item?.i) onSelectWidget(item.i); }}
      >
        {widgets.map(widget => {
          const dataset = datasets.find(d => d.id === widget.datasetId);
          return (
            <div key={widget.id}>
              <WidgetSlot
                widget={widget}
                dataset={dataset}
                userId={userId}
                isSelected={selectedWidgetId === widget.id}
                crossFilters={crossFilters}
                resolvedTimeRange={resolvedTimeRange}
                drillPath={drillStates[widget.id] || EMPTY_DRILL_PATH}
                onSelect={onSelectWidget}
                onRemove={onRemoveWidget}
                onCrossFilter={onCrossFilter}
                onDrillDown={onDrillDown}
                onDrillUpTo={onDrillUpTo}
              />
            </div>
          );
        })}
      </ReactGridLayout>

      {/* Add widget button */}
      <div style={{ display: 'flex', justifyContent: 'center', padding: '16px 0' }}>
        <button
          onClick={e => { e.stopPropagation(); onShowWidgetPicker(); }}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '8px 20px', border: '2px dashed var(--ws-border)',
            borderRadius: 4, background: 'transparent',
            color: 'var(--ws-text-tertiary)', fontSize: 13, fontWeight: 500,
            cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 3v10M3 8h10" /></svg>
          Add widget
        </button>
      </div>
    </div>
  );
}

function WidgetSlotWithHandles({
  widget, isSelected, cols, onSelect, onResize, children,
}: {
  widget: DashboardWidget; isSelected: boolean; cols: number;
  onSelect: () => void; onResize: (w: number, h: number) => void;
  children: React.ReactNode;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  const [liveSize, setLiveSize] = useState<{ w: number; h: number } | null>(null);
  const liveSizeRef = useRef<{ w: number; h: number } | null>(null);

  const wSpan = widget.w || 1;
  // Migrate: h=1 from old 260px grid → use default for new 80px grid
  const hSpan = (!widget.h || widget.h === 1) ? DEFAULT_WIDGET_H : widget.h;

  const handleMouseDown = useCallback((e: React.MouseEvent, handle: string) => {
    e.stopPropagation();
    e.preventDefault();
    const slot = slotRef.current;
    if (!slot) return;
    const grid = slot.parentElement;
    if (!grid) return;

    const gridRect = grid.getBoundingClientRect();
    const cellW = (gridRect.width - GRID_GAP * (cols - 1)) / cols;
    const startX = e.clientX;
    const startY = e.clientY;
    const curW = wSpan;
    const curH = hSpan;

    const cursorMap: Record<string, string> = {
      tl: 'nwse-resize', t: 'ns-resize', tr: 'nesw-resize',
      l: 'ew-resize', r: 'ew-resize',
      bl: 'nesw-resize', b: 'ns-resize', br: 'nwse-resize',
    };
    document.body.style.cursor = cursorMap[handle] || 'default';
    document.body.style.userSelect = 'none';

    const unitW = cellW + GRID_GAP;
    const unitH = GRID_ROW_H + GRID_GAP;

    const onMouseMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let newW = curW;
      let newH = curH;

      const isCorner = handle.length === 2;

      if (isCorner) {
        // Corner handles: resize both axes proportionally
        // Use the larger delta to determine the dominant direction
        const dCols = dx / unitW;
        const dRows = dy / unitH;

        if (handle === 'br') {
          newW = Math.max(1, Math.min(cols, Math.round(curW + dCols)));
          newH = Math.max(1, Math.round(curH + dRows));
        } else if (handle === 'bl') {
          newW = Math.max(1, Math.min(cols, Math.round(curW - dCols)));
          newH = Math.max(1, Math.round(curH + dRows));
        } else if (handle === 'tr') {
          newW = Math.max(1, Math.min(cols, Math.round(curW + dCols)));
          newH = Math.max(1, Math.round(curH - dRows));
        } else if (handle === 'tl') {
          newW = Math.max(1, Math.min(cols, Math.round(curW - dCols)));
          newH = Math.max(1, Math.round(curH - dRows));
        }
      } else {
        // Edge handles: resize single axis
        if (handle === 'r') newW = Math.max(1, Math.min(cols, Math.round(curW + dx / unitW)));
        if (handle === 'l') newW = Math.max(1, Math.min(cols, Math.round(curW - dx / unitW)));
        if (handle === 'b') newH = Math.max(1, Math.round(curH + dy / unitH));
        if (handle === 't') newH = Math.max(1, Math.round(curH - dy / unitH));
      }

      const size = { w: newW, h: newH };
      liveSizeRef.current = size;
      setLiveSize(size);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      const final = liveSizeRef.current;
      if (final && (final.w !== curW || final.h !== curH)) {
        onResize(final.w, final.h);
      }
      liveSizeRef.current = null;
      setLiveSize(null);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [cols, wSpan, hSpan, onResize]);

  // Effective spans (live during drag, committed otherwise)
  const effectiveW = liveSize?.w ?? wSpan;
  const effectiveH = liveSize?.h ?? hSpan;

  return (
    <div
      ref={slotRef}
      className={`${styles.widgetSlot} ${isSelected ? styles.widgetSlotSelected : ''}`}
      style={{
        gridColumn: `span ${Math.min(effectiveW, cols)}`,
        gridRow: `span ${effectiveH}`,
      }}
      onClick={e => { e.stopPropagation(); onSelect(); }}
    >
      {children}

      {/* Resize handles — 8 points, only when selected */}
      {isSelected && (
        <>
          {/* Corners */}
          <ResizeHandle pos="tl" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="tr" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="bl" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="br" onMouseDown={handleMouseDown} />
          {/* Edges */}
          <ResizeHandle pos="t" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="b" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="l" onMouseDown={handleMouseDown} />
          <ResizeHandle pos="r" onMouseDown={handleMouseDown} />
        </>
      )}

      {/* Size badge during drag */}
      {liveSize && (
        <div style={{
          position: 'absolute', bottom: 6, right: 6,
          padding: '2px 6px', borderRadius: 4,
          background: 'var(--ws-accent-primary-strong)', color: 'var(--ws-text-on-accent)',
          fontSize: 10, fontWeight: 700, fontFamily: "'SF Mono', monospace",
          zIndex: 11, pointerEvents: 'none',
        }}>
          {liveSize.w}×{liveSize.h}
        </div>
      )}
    </div>
  );
}

// Handle dot component
function ResizeHandle({ pos, onMouseDown }: { pos: string; onMouseDown: (e: React.MouseEvent, handle: string) => void }) {
  const cursorMap: Record<string, string> = {
    tl: 'nwse-resize', t: 'ns-resize', tr: 'nesw-resize',
    l: 'ew-resize', r: 'ew-resize',
    bl: 'nesw-resize', b: 'ns-resize', br: 'nwse-resize',
  };
  const posStyle: React.CSSProperties = {};
  if (pos.includes('t')) posStyle.top = -4;
  if (pos.includes('b')) posStyle.bottom = -4;
  if (pos.includes('l')) posStyle.left = pos === 'l' ? -4 : -4;
  if (pos.includes('r')) posStyle.right = pos === 'r' ? -4 : -4;
  if (pos === 't' || pos === 'b') { posStyle.left = '50%'; posStyle.transform = 'translateX(-50%)'; }
  if (pos === 'l' || pos === 'r') { posStyle.top = '50%'; posStyle.transform = 'translateY(-50%)'; }

  return (
    <div
      onMouseDown={e => onMouseDown(e, pos)}
      style={{
        position: 'absolute', width: 8, height: 8,
        borderRadius: '50%', background: 'var(--ws-accent-primary)',
        border: '2px solid var(--ws-bg-elevated)',
        boxShadow: '0 0 0 1px var(--ws-accent-primary)',
        zIndex: 10, cursor: cursorMap[pos],
        ...posStyle,
      }}
    />
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DashboardBuilder({ dashboard, userId, onBack, onUpdate, onSave, onNew, onOpenInFiles }: DashboardBuilderProps) {
  // ── Local mirror of the dashboard (single source of truth while editing) ──
  const [dash, setDash] = useState<Dashboard>(dashboard);
  // File ▸ Rename — inline edit of the dashboard name in the crumb.
  const [renaming, setRenaming] = useState(false);
  // File ▸ Move — relocate the dashboard in Project & Files.
  const [moving, setMoving] = useState(false);
  // File ▸ Share — resource details panel for the dashboard.
  const [sharing, setSharing] = useState(false);
  // File ▸ Move to trash / Restore — reversible confirm dialog.
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);

  // Sync if parent replaces the dashboard reference (e.g. after save assigns fileId)
  useEffect(() => {
    if (dashboard.id !== dash.id || dashboard.fileId !== dash.fileId) {
      setDash(dashboard);
      setRenaming(false);               // never carry rename mode across dashboards
      setMoving(false);                 // …nor an open Move dialog
      setSharing(false);                // …nor an open Share panel
      setConfirmAction(null);           // …nor an open Trash/Restore confirm
      clearWidgetDataCache();           // prevent stale data from previous dashboard
      setCrossFilters([]);              // scoped to the open dashboard
      setTimeRange(TIME_RANGE_DEFAULT);
      setDrillStates({});               // drill state too — meaningless across dashboards
      setSelectedWidgetId(null);        // a widget id from dashboard A is meaningless in B
      // hydration ref reset is implicit — its [dashboard.id] dep effect will re-fire
    }
  }, [dashboard.id, dashboard.fileId]);

  // Propagate mutations upward. onUpdate is held in a ref so the
  // callback has deps=[] and stays referentially stable — this is what
  // lets memoised widget slots downstream avoid re-rendering when an
  // unrelated widget is touched.
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const dashRef = useRef(dash);
  dashRef.current = dash;
  const updateDash = useCallback((updated: Dashboard) => {
    setDash(updated);
    onUpdateRef.current(updated);
  }, []);

  // Favourite (pinned) — shared by the top-bar star + File ▸ Favorite item.
  // Seeded from the dashboard's existing `starred` flag and kept in sync.
  const fav = useArtifactFavorite(dash.fileId, {
    initialPinned: !!dash.starred,
    onChange: (p) => updateDash({ ...dash, starred: p }),
  });
  // Reversible trash — File ▸ Move to trash / Restore from trash.
  const trash = useArtifactTrash(dash.fileId);

  // File ▸ Rename — persist the name to project_files (when already saved)
  // then propagate so the crumb + listing reflect it. Unsaved dashboards
  // (no fileId) just update locally; the name rides the first save.
  const handleRename = useCallback(async (next: string) => {
    const current = dashRef.current;
    if (current.fileId) {
      const resp = await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: current.fileId, type: 'file', updates: { name: next } }),
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${resp.status}`);
      }
    }
    updateDash({ ...current, name: next });
  }, [updateDash]);

  // Refs for the ancillary state so actions can merge current datasets /
  // attachedSources without depending on their identities (which would
  // invalidate callbacks on every mutation).
  const datasetsRef = useRef<DashboardDataset[]>(dashboard.datasets || []);
  const attachedSourcesRef = useRef<AttachedSource[]>(dashboard.attachedSources || []);

  // ── Widget state ──
  const [selectedWidgetId, setSelectedWidgetId] = useState<string | null>(null);
  const [showWidgetPicker, setShowWidgetPicker] = useState(false);
  const widgetPickerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(widgetPickerRef, showWidgetPicker);
  useEscape(() => setShowWidgetPicker(false), showWidgetPicker);

  // ── Data source state ──
  const [attachedSources, setAttachedSources] = useState<AttachedSource[]>(dashboard.attachedSources || []);
  attachedSourcesRef.current = attachedSources;
  const [showDataBrowser, setShowDataBrowser] = useState(false);
  const dataBrowserRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dataBrowserRef, showDataBrowser);
  useEscape(() => setShowDataBrowser(false), showDataBrowser);

  // ── Dashboard datasets (hybrid model) ──
  const [datasets, setDatasets] = useState<DashboardDataset[]>(dashboard.datasets || []);
  datasetsRef.current = datasets;
  const [isCreatingDataset, setIsCreatingDataset] = useState(false);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const selectedDataset = useMemo(() => datasets.find(d => d.id === selectedDatasetId) || null, [datasets, selectedDatasetId]);

  // ── Cross-filters (interactivity bus — persisted in URL, not in dashboard JSON) ──
  const [crossFilters, setCrossFilters] = useState<CrossFilter[]>([]);

  // ── Global time range (URL-persisted, not in dashboard JSON) ──
  const [timeRange, setTimeRange] = useState<TimeRange>(TIME_RANGE_DEFAULT);

  // ── Drill state per widget (URL-persisted, not in dashboard JSON) ──
  const [drillStates, setDrillStates] = useState<DrillStates>({});

  // ── URL state hydration ──
  // One-shot per dashboard.id. Runs post-mount so SSR hydration stays clean
  // (no useState(() => readUrl()) which would mismatch server vs client).
  // The brief flash where widgets fetch unfiltered before the URL state
  // applies is acceptable — no UI element depends on URL ↔ state sync.
  const hydratedForDashIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (hydratedForDashIdRef.current === dashboard.id) return;
    hydratedForDashIdRef.current = dashboard.id;

    const urlState = decodeBuilderState();

    if (urlState.crossFilters?.length) {
      const widgetMap = new Map(dashboard.widgets.map(w => [w.id, w]));
      const valid: CrossFilter[] = [];
      for (const f of urlState.crossFilters) {
        const w = widgetMap.get(f.sourceWidgetId);
        if (!w) continue; // widget no longer exists — drop silently
        valid.push({
          sourceWidgetId: f.sourceWidgetId,
          sourceWidgetTitle: w.title,
          field: f.field,
          value: f.value,
        });
      }
      if (valid.length > 0) setCrossFilters(valid);
    }

    if (urlState.timeRange) {
      const validPresets = new Set<TimeRangePreset>(['all','last_7d','last_30d','last_90d','this_quarter','ytd','custom']);
      const preset = urlState.timeRange.preset as TimeRangePreset;
      if (validPresets.has(preset)) {
        if (preset === 'custom' && urlState.timeRange.from && urlState.timeRange.to) {
          setTimeRange({ preset: 'custom', from: urlState.timeRange.from, to: urlState.timeRange.to });
        } else if (preset !== 'custom' && preset !== 'all') {
          setTimeRange({ preset });
        }
      }
    }

    if (urlState.selectedWidgetId && dashboard.widgets.some(w => w.id === urlState.selectedWidgetId)) {
      setSelectedWidgetId(urlState.selectedWidgetId);
    }

    if (urlState.drillStates) {
      const widgetMap = new Map(dashboard.widgets.map(w => [w.id, w]));
      const valid: DrillStates = {};
      for (const [widgetId, path] of Object.entries(urlState.drillStates)) {
        const w = widgetMap.get(widgetId);
        if (!w?.hierarchy?.length) continue;            // widget no longer drillable
        // Path can't exceed hierarchy depth, and each step's field must
        // match the corresponding hierarchy rung (defends against stale URLs
        // where the hierarchy was reordered after the link was generated).
        const trimmed: DrillStep[] = [];
        for (let i = 0; i < path.length && i < w.hierarchy.length; i++) {
          if (path[i].field === w.hierarchy[i]) {
            trimmed.push({ field: path[i].field, value: path[i].value });
          } else {
            break;
          }
        }
        if (trimmed.length > 0) valid[widgetId] = trimmed;
      }
      if (Object.keys(valid).length > 0) setDrillStates(valid);
    }
  }, [dashboard.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mirror state to URL. Idempotent: writeBuilderStateToUrl is a no-op when
  // the resulting URL equals the current one. Fires on every state change
  // so the URL always reflects what the user sees.
  useEffect(() => {
    if (hydratedForDashIdRef.current !== dashboard.id) return;
    writeBuilderStateToUrl({
      timeRange: { preset: timeRange.preset, from: timeRange.from, to: timeRange.to },
      crossFilters: crossFilters.map(f => ({
        sourceWidgetId: f.sourceWidgetId,
        field: f.field,
        value: f.value,
      })),
      selectedWidgetId: selectedWidgetId ?? undefined,
      drillStates,
    });
  }, [crossFilters, timeRange, selectedWidgetId, drillStates, dashboard.id]);

  // Migrate legacy widgets that still carry a top-level `sourceId` (pre-hybrid
  // model) to `datasetId`. Idempotent: returns null when there is nothing to
  // do, so dashboards saved after the cutover pay no cost.
  const migratedRef = useRef(false);
  useEffect(() => {
    if (migratedRef.current) return;
    migratedRef.current = true;
    const result = migrateWidgetsToDatasets(dash.widgets, attachedSources, datasets);
    if (!result) return;
    setDatasets(result.datasets);
    updateDash({ ...dash, widgets: result.widgets, datasets: result.datasets, updatedAt: new Date().toISOString() });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-sync: ensure every attachedSource that resolves to tabular data has
  // a reference dataset. Includes `dataset` sources and `object_type` sources
  // whose backing dataset is known (meta.dataset_id) — schema comes from the
  // backing dataset, not the twin.
  const syncedRef = useRef(false);
  useEffect(() => {
    if (syncedRef.current) return;
    syncedRef.current = true;

    setDatasets(prev => {
      const existingSourceIds = new Set(prev.filter(d => d.sourceId).map(d => d.sourceId));
      const missing = attachedSources.filter(src => {
        if (existingSourceIds.has(src.id)) return false;
        if (src.type === 'dataset') return true;
        if (src.type === 'object_type' && src.meta?.dataset_id) return true;
        return false;
      });
      if (missing.length === 0) return prev;

      return [...prev, ...missing.map(src => ({
        id: genId('ref'),
        name: src.displayName || src.name,
        type: 'reference' as const,
        sourceId: src.id,
        sourceType: src.type as any,
        attachedSource: src,
        resultSchema: src.fields.map(f => ({
          name: f.name, type: f.dataType, displayName: f.displayName, role: f.role,
        })),
        ontology: src.type === 'object_type' && src.meta?.ontology ? src.meta.ontology : undefined,
      }))];
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh attached source metadata (icon, color, backing dataset schema)
  // from the server on mount so Model Manager edits (and any schema drift on
  // the backing dataset) are reflected here.
  useEffect(() => {
    if (!userId || attachedSources.length === 0) return;
    const objectTypeSources = attachedSources.filter(s =>
      s.type === 'object_type' || s.meta?.promotedFrom === 'object_type'
    );
    if (objectTypeSources.length === 0) return;

    (async () => {
      try {
        const resp = await fetch(`/api/dashboards/data?source=object_type`);
        if (!resp.ok) return;
        const data = await resp.json();
        const freshTypes = new Map<string, any>();
        for (const ot of (data.items || [])) freshTypes.set(ot.id, ot);

        let changed = false;
        const updated = attachedSources.map(src => {
          const fresh = freshTypes.get(src.id);
          if (!fresh) return src;

          // Build the ontology-aware role/displayName maps before mapping
          // dataset_schema → SourceField, so semantic roles assigned in
          // Model Manager survive the refresh.
          const rolesByCol = new Map<string, 'dimension' | 'measure' | 'temporal'>();
          const displayByCol = new Map<string, string>();
          for (const p of (fresh.properties || [])) {
            if (p.role) rolesByCol.set(p.column_name, p.role);
            if (p.display_name) displayByCol.set(p.column_name, p.display_name);
          }

          const freshFields: SourceField[] = (fresh.dataset_schema || []).map((col: any) => {
            const key = col.name || col.column_name;
            const dt = col.data_type || col.type || 'text';
            return {
              key, name: key,
              displayName: displayByCol.get(key) || col.display_name || key,
              dataType: dt,
              role: rolesByCol.get(key) || inferRole(dt),
            };
          });

          const freshOntology = {
            primaryKeyColumn: fresh.primary_key_column ?? null,
            titleColumn: fresh.title_column ?? null,
            icon: fresh.icon ?? null,
            color: fresh.color ?? null,
            pluralName: fresh.plural_name ?? null,
            description: fresh.description ?? null,
            properties: (fresh.properties || []).map((p: any) => ({
              columnName: p.column_name,
              displayName: p.display_name ?? null,
              dataType: p.data_type ?? null,
              role: p.role ?? null,
            })),
          };

          const nextMeta = {
            ...src.meta,
            icon: fresh.icon, color: fresh.color,
            dataset_id: fresh.dataset_id || null,
            dataset_name: fresh.dataset_name || null,
            dataset_status: fresh.dataset_status || null,
            ontology: freshOntology,
          };

          const metaChanged =
            src.meta?.icon !== nextMeta.icon ||
            src.meta?.color !== nextMeta.color ||
            src.meta?.dataset_id !== nextMeta.dataset_id;
          const fieldsChanged =
            src.fields.length !== freshFields.length ||
            src.fields.some((f, i) => f.name !== freshFields[i]?.name || f.dataType !== freshFields[i]?.dataType);
          // Cheap structural compare so a no-op refresh doesn't churn state.
          const ontologyChanged =
            JSON.stringify(src.meta?.ontology) !== JSON.stringify(freshOntology);

          if (!metaChanged && !fieldsChanged && !ontologyChanged) return src;
          changed = true;
          return { ...src, meta: nextMeta, fields: freshFields };
        });

        if (changed) {
          setAttachedSources(updated);
          // Propagate the refreshed ontology snapshot into already-created
          // reference datasets pointing at these object_type sources, so
          // widgets see Model Manager edits without a full dashboard reload.
          setDatasets(prev => prev.map(d => {
            if (d.type !== 'reference' || d.sourceType !== 'object_type' || !d.sourceId) return d;
            const src = updated.find(s => s.id === d.sourceId);
            if (!src) return d;
            const nextOnto = src.meta?.ontology;
            if (!nextOnto) return d;
            if (JSON.stringify(d.ontology) === JSON.stringify(nextOnto)) return d;
            return { ...d, attachedSource: src, ontology: nextOnto };
          }));
        }
      } catch { /* silent */ }
    })();
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save/update a query-based dataset
  // When an object_type source's query runs successfully, promote it to a dataset in the sidebar
  const handleSaveDataset = useCallback((ds: DashboardDataset) => {
    const exists = datasets.find(d => d.id === ds.id);
    const nextDatasets = exists ? datasets.map(d => d.id === ds.id ? ds : d) : [...datasets, ds];

    // Promote: if this dataset came from an object_type source, change the source's type to 'dataset'
    // so it moves from OBJECT TYPES group to DATASETS group in the sidebar
    let nextSources = attachedSources;
    if (ds.sourceId) {
      const src = attachedSources.find(s => s.id === ds.sourceId);
      if (src && src.type === 'object_type') {
        nextSources = attachedSources.map(s =>
          s.id === ds.sourceId
            ? { ...s, type: 'dataset' as const, displayName: ds.name, meta: { ...s.meta, promotedFrom: 'object_type' } }
            : s
        );
        setAttachedSources(nextSources);
      }
    }

    setDatasets(nextDatasets);
    setIsCreatingDataset(false);
    setSelectedDatasetId(ds.id);

    queueMicrotask(() => {
      updateDash({ ...dash, datasets: nextDatasets, attachedSources: nextSources, updatedAt: new Date().toISOString() });
    });
  }, [dash, updateDash, datasets, attachedSources]);

  // Auto-create reference datasets when attaching sources
  const createRefDataset = useCallback((src: AttachedSource): DashboardDataset => ({
    id: genId('ref'),
    name: src.displayName || src.name,
    type: 'reference',
    sourceId: src.id,
    sourceType: src.type as any,
    attachedSource: src,
    resultSchema: src.fields.map(f => ({
      name: f.name, type: f.dataType, displayName: f.displayName, role: f.role,
    })),
    // Carry the ontology snapshot through to the dataset only when the
    // attached source is an object_type — raw datasets stay untouched.
    ontology: src.type === 'object_type' && src.meta?.ontology ? src.meta.ontology : undefined,
  }), []);

  // ── Sidebar collapse state ──
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const toggleSection = useCallback((key: string) => {
    setCollapsedSections(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  }, []);

  // ── Sidebar search (client-side filter) ──
  const [sidebarSearch, setSidebarSearch] = useState('');

  // ── Active graph sources ──
  // ── AI assistant ──
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  // ── Save status ──
  const telemetry = useDashboardTelemetry();

  // ── Resolved time range — recomputed only when the user changes the picker.
  // Snapshots `now` at the moment of selection so bounds don't drift across
  // midnight while the dashboard stays open. ──
  const resolvedTimeRange = useMemo(() => resolveTimeRange(timeRange), [timeRange]);

  // ── Cross-filter handlers ──
  // Refs let the callbacks stay deps=[telemetry] without re-creating on
  // every widget mutation. Without this, every dataset/widget edit would
  // invalidate the handler identity and cascade re-renders through the
  // canvas (defeating the React.memo isolation from Fase 2.B).
  const widgetsForXFilterRef = useRef<DashboardWidget[]>(dash.widgets);
  widgetsForXFilterRef.current = dash.widgets;
  const datasetsForXFilterRef = useRef<DashboardDataset[]>(datasets);
  datasetsForXFilterRef.current = datasets;

  const handleCrossFilter = useCallback((
    sourceWidget: DashboardWidget,
    sourceDataset: DashboardDataset | undefined,
    field: string,
    value: any,
  ) => {
    if (!field || value == null || value === '') return;
    setCrossFilters(prev => {
      const existing = prev.find(f => f.sourceWidgetId === sourceWidget.id && f.field === field);
      let next: CrossFilter[];
      let action: 'apply' | 'replace' | 'clear';
      if (existing && existing.value === value) {
        next = prev.filter(f => !(f.sourceWidgetId === sourceWidget.id && f.field === field));
        action = 'clear';
      } else if (existing) {
        next = prev.map(f =>
          f.sourceWidgetId === sourceWidget.id && f.field === field
            ? { ...f, value }
            : f
        );
        action = 'replace';
      } else {
        next = [...prev, {
          sourceWidgetId: sourceWidget.id,
          sourceWidgetTitle: sourceWidget.title,
          field,
          value,
        }];
        action = 'apply';
      }
      telemetry.trackCrossFilter(sourceWidget, sourceDataset, field, action);
      return next;
    });
  }, [telemetry]);

  const removeCrossFilter = useCallback((sourceWidgetId: string, field: string) => {
    setCrossFilters(prev => {
      const removed = prev.find(f => f.sourceWidgetId === sourceWidgetId && f.field === field);
      if (!removed) return prev;
      const w = widgetsForXFilterRef.current.find(x => x.id === sourceWidgetId);
      if (w) {
        const d = datasetsForXFilterRef.current.find(ds => ds.id === w.datasetId);
        telemetry.trackCrossFilter(w, d, field, 'clear');
      }
      return prev.filter(f => !(f.sourceWidgetId === sourceWidgetId && f.field === field));
    });
  }, [telemetry]);

  const clearAllCrossFilters = useCallback(() => {
    setCrossFilters(prev => {
      for (const f of prev) {
        const w = widgetsForXFilterRef.current.find(x => x.id === f.sourceWidgetId);
        if (w) {
          const d = datasetsForXFilterRef.current.find(ds => ds.id === w.datasetId);
          telemetry.trackCrossFilter(w, d, f.field, 'clear');
        }
      }
      return [];
    });
  }, [telemetry]);

  // ── Drill-down handlers ──
  // Drill DOWN one level: append (field, value) to this widget's path. The
  // hierarchy length caps the depth; clicks at the deepest level are inert.
  const drillDown = useCallback((widgetId: string, field: string, value: any) => {
    if (!field || value == null || value === '') return;
    setDrillStates(prev => {
      const w = widgetsForXFilterRef.current.find(x => x.id === widgetId);
      if (!w?.hierarchy?.length) return prev;
      const current = prev[widgetId] || [];
      if (current.length >= w.hierarchy.length) return prev; // already at the deepest rung
      return { ...prev, [widgetId]: [...current, { field, value }] };
    });
  }, []);

  // Climb back to a specific rung (0 = top, path.length = current). Trims
  // the path to that length, dropping deeper steps.
  const drillUpTo = useCallback((widgetId: string, level: number) => {
    setDrillStates(prev => {
      const current = prev[widgetId];
      if (!current || current.length === 0) return prev;
      const next = current.slice(0, Math.max(0, level));
      if (next.length === current.length) return prev;
      if (next.length === 0) {
        const { [widgetId]: _drop, ...rest } = prev;
        return rest;
      }
      return { ...prev, [widgetId]: next };
    });
  }, []);

  const resetDrill = useCallback((widgetId: string) => drillUpTo(widgetId, 0), [drillUpTo]);

  const [saveStatus, setSaveStatus] = useState<'idle' | 'unsaved' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<{ mode: SaveFailureMode; message: string } | null>(null);
  const lastSavedRef = useRef('');

  const getSnapshot = useCallback((d: Dashboard) =>
    JSON.stringify({ w: d.widgets, ds: d.datasets, a: d.attachedSources, d: d.dismissedNodeIds, l: d.layout, n: d.name, desc: d.description, s: d.status, t: d.tags, star: d.starred }),
  []);

  // Set initial snapshot
  useEffect(() => {
    lastSavedRef.current = getSnapshot(dash);
    setSaveStatus('idle');
    setSaveError(null);
  }, [dash.fileId]);

  // Track unsaved changes — but only while we're not actively saving
  // and not in error state (don't bury the error message on keystroke).
  useEffect(() => {
    if (saveStatus === 'saving' || saveStatus === 'error') return;
    const snap = getSnapshot(dash);
    if (lastSavedRef.current && snap !== lastSavedRef.current) {
      setSaveStatus('unsaved');
    }
  }, [dash, getSnapshot, saveStatus]);

  const humanizeSaveFailure = useCallback((mode: SaveFailureMode, raw: string): string => {
    switch (mode) {
      case 'network':    return 'Network issue — check your connection and try again.';
      case 'server':     return `The server had an issue saving this dashboard${raw ? ` (${raw})` : ''}.`;
      case 'validation': return raw || 'Some fields are invalid.';
      case 'conflict':   return 'This dashboard was modified elsewhere. Reload and retry.';
      default:           return raw || 'Something went wrong saving this dashboard.';
    }
  }, []);

  const handleSave = useCallback(async () => {
    // Lock: prevent concurrent saves from rapid Ctrl+S or double-click.
    if (saveStatus === 'saving') return;

    // Merge local state into dash to ensure datasets/sources are current
    const toSave: Dashboard = {
      ...dash,
      datasets,
      attachedSources,
      updatedAt: new Date().toISOString(),
    };
    setSaveStatus('saving');
    setSaveError(null);

    const result = await onSave(toSave);

    telemetry.trackSave(
      result.durationMs,
      result.ok ? 'success' : 'error',
      result.ok ? undefined : result.failureMode,
    );

    if (result.ok) {
      setDash(toSave);
      lastSavedRef.current = getSnapshot(toSave);
      setSaveStatus('saved');
      setTimeout(() => {
        setSaveStatus(curr => curr === 'saved' ? 'idle' : curr);
      }, 2000);
    } else {
      setSaveStatus('error');
      setSaveError({ mode: result.failureMode, message: humanizeSaveFailure(result.failureMode, result.message) });
    }
  }, [dash, datasets, attachedSources, onSave, getSnapshot, saveStatus, telemetry, humanizeSaveFailure]);

  const dismissSaveError = useCallback(() => {
    setSaveError(null);
    // Keep the unsaved status so the user knows there are still pending changes
    setSaveStatus('unsaved');
  }, []);

  // Ctrl+S
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSave]);

  // ── Builder tab state ──
  const [builderTab, setBuilderTab] = useState<'data' | 'page'>('data');

  // ── Data preview state ──
  const [previewSourceId, setPreviewSourceId] = useState<string | null>(null);
  const previewSource = attachedSources.find(s => s.id === previewSourceId) || null;

  const selectPreview = useCallback((id: string) => {
    setPreviewSourceId(id);
    setIsCreatingDataset(false);

    const src = attachedSources.find(s => s.id === id);
    if (!src) { setSelectedDatasetId(null); return; }

    // object_type sources resolve to a reference dataset backed by the
    // real dataset (schema comes from the dataset, not the twin). An
    // object_type without a backing dataset_id is not usable here —
    // DataSourcePanel blocks attaching those, so we just no-op.
    if (src.type === 'object_type') {
      const existingRef = datasets.find(d => d.type === 'reference' && d.sourceId === id);
      if (existingRef) { setSelectedDatasetId(existingRef.id); return; }

      if (src.meta?.dataset_id) {
        const refDs = createRefDataset(src);
        const next = [...datasets, refDs];
        setDatasets(next);
        setSelectedDatasetId(refDs.id);
        queueMicrotask(() => {
          updateDash({ ...dash, datasets: next, updatedAt: new Date().toISOString() });
        });
        return;
      }

      setSelectedDatasetId(null);
      return;
    }

    // dataset sources
    const queryDs = datasets.find(d => d.type === 'query' && d.sourceId === id);
    if (queryDs) {
      setSelectedDatasetId(queryDs.id);
      return;
    }
    const refDs = datasets.find(d => d.type === 'reference' && d.sourceId === id);
    setSelectedDatasetId(refDs ? refDs.id : null);
  }, [datasets, attachedSources, dash, updateDash]);

  // ─── Real preview data — keyset-paginated (datasets-tab paradigm) ───
  // Datasets can hold millions of rows so we never scan by offset. Each page
  // is fetched via `afterIndex=<row_index>` cursor — O(1) regardless of page
  // depth — and the cursor for the NEXT page is appended to `previewCursorsRef`
  // after every successful response. Prev nav just decrements the page and
  // re-reads the existing cursor for that page.
  //
  // State layout:
  //   • previewPage           — 0-indexed page counter
  //   • previewCursorsRef     — cursor history; previewCursorsRef.current[n]
  //                             is the `afterIndex` needed to fetch page n
  //                             (null = first page). Lives in a ref so cursor
  //                             appends don't retrigger the fetch effect.
  //   • previewLoading        — initial big spinner (first-ever fetch)
  //   • previewLoadingPage    — inline spinner during navigation
  //   • previewHasMore        — gates the Next button; surfaced in footer
  //   • previewTotalRows      — authoritative dataset size; used for total
  //                             pages in PaginationFooter
  const PREVIEW_PAGE_SIZE = 100;
  const [previewRows, setPreviewRows] = useState<Record<string, any>[]>([]);
  const [previewColumns, setPreviewColumns] = useState<{ name: string; type: string }[]>([]);
  const [previewTotalRows, setPreviewTotalRows] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewLoadingPage, setPreviewLoadingPage] = useState(false);
  const [previewPage, setPreviewPage] = useState(0);
  const [previewHasMore, setPreviewHasMore] = useState(false);
  // Cursor history (ref, not state): writes don't trigger the fetch effect,
  // and reads happen inline at fetch time so they always see the latest value.
  const previewCursorsRef = useRef<(number | null)[]>([null]);

  // Reset paging + cursor history whenever the preview source changes.
  // A new source invalidates every cached cursor because row_index ordinals
  // only make sense within a single dataset.
  useEffect(() => {
    setPreviewPage(0);
    previewCursorsRef.current = [null];
  }, [previewSource?.id, previewSource?.type, previewSource?.meta?.dataset_id]);

  useEffect(() => {
    if (!previewSource || !userId) {
      setPreviewRows([]); setPreviewColumns([]); setPreviewTotalRows(0);
      setPreviewHasMore(false);
      return;
    }
    // Resolve the dataset_id to preview: for `dataset` sources that's the
    // source id itself; for `object_type` sources it's the backing dataset
    // (meta.dataset_id). Everything else falls through to the graph/empty
    // preview path.
    const backingDatasetId =
      previewSource.type === 'dataset' ? previewSource.id
      : previewSource.type === 'object_type' ? (previewSource.meta?.dataset_id || null)
      : null;

    if (!backingDatasetId) {
      setPreviewRows([]); setPreviewColumns([]); setPreviewTotalRows(0);
      setPreviewLoading(false); setPreviewLoadingPage(false); setPreviewHasMore(false);
      return;
    }

    let cancelled = false;
    // First fetch of a source → big spinner. Page navigations keep the old
    // rows on screen and only flash the inline indicator.
    const isInitial = previewPage === 0 && previewRows.length === 0;
    if (isInitial) setPreviewLoading(true);
    else setPreviewLoadingPage(true);

    (async () => {
      try {
        const cursor = previewCursorsRef.current[previewPage] ?? null;
        const params = new URLSearchParams({
          datasetId: backingDatasetId,
          rows: 'true',
          pageSize: String(PREVIEW_PAGE_SIZE),
        });
        if (cursor !== null) params.set('afterIndex', String(cursor));

        const resp = await fetch(`/api/datasets?${params.toString()}`);
        if (resp.ok) {
          const data = await resp.json();
          const schemaArr = data.dataset?.schema || [];
          // Unwrap {row_index, data} envelopes into flat row objects while
          // preserving the source ordinal as `_row_index` so the editor can
          // render stable, globally-correct row numbers across pages.
          const rows = (data.rows || []).map((r: any) => {
            if (r && typeof r === 'object' && 'data' in r && 'row_index' in r) {
              return { ...(r.data || {}), _row_index: r.row_index };
            }
            return r;
          });
          if (!cancelled) {
            setPreviewColumns(schemaArr.map((col: any) => ({ name: col.name || col.column_name, type: col.type || col.data_type || 'STRING' })));
            setPreviewRows(rows);
            setPreviewTotalRows(data.totalRows ?? rows.length);
            setPreviewHasMore(!!data.hasMore);
            // Append the cursor for the NEXT page so forward nav stays O(1).
            // Slice to `previewPage + 1` first: if the user navigated back and
            // then forward along a different branch, we discard any stale
            // cursors that came after the current page.
            if (data.hasMore && typeof data.nextCursor === 'number') {
              const history = previewCursorsRef.current;
              if (history[previewPage + 1] !== data.nextCursor) {
                const next = history.slice(0, previewPage + 1);
                next.push(data.nextCursor);
                previewCursorsRef.current = next;
              }
            }
          }
          return;
        }
      } catch (err) {
        console.warn('[DashboardBuilder] Preview fetch failed:', err);
      } finally {
        if (!cancelled) {
          setPreviewLoading(false);
          setPreviewLoadingPage(false);
        }
      }
    })();

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSource, userId, previewPage]);

  const handlePreviewPrev = useCallback(() => setPreviewPage(p => Math.max(0, p - 1)), []);
  const handlePreviewNext = useCallback(() => { if (previewHasMore) setPreviewPage(p => p + 1); }, [previewHasMore]);

  // ── Widget helpers ──
  const selectedWidget = dash.widgets.find(w => w.id === selectedWidgetId) || null;

  const addWidget = useCallback((type: WidgetType) => {
    const catalog = WIDGET_CATALOG.find(w => w.type === type);
    const newWidget: DashboardWidget = {
      id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      title: catalog?.label || type,
      config: type === 'kpi' ? { value: '0', delta: '0%', deltaDir: 'up' } : { color: 'var(--ws-accent-primary)' },
      w: ['table', 'point_map', 'choropleth'].includes(type) ? 12
        : ['line', 'area', 'bar', 'heatmap'].includes(type) ? 6
        : ['kpi', 'text'].includes(type) ? 3
        : 4,
      h: ['point_map', 'choropleth'].includes(type) ? 5
        : ['table'].includes(type) ? 4
        : ['kpi'].includes(type) ? 2
        : DEFAULT_WIDGET_H,
    };
    const next = { ...dashRef.current, widgets: [...dashRef.current.widgets, newWidget], updatedAt: new Date().toISOString() };
    setDash(next);
    onUpdateRef.current(next);
    setShowWidgetPicker(false);
    setSelectedWidgetId(newWidget.id);
  }, []);

  const removeWidget = useCallback((widgetId: string) => {
    const next = { ...dashRef.current, widgets: dashRef.current.widgets.filter(w => w.id !== widgetId), updatedAt: new Date().toISOString() };
    setDash(next);
    onUpdateRef.current(next);
    setSelectedWidgetId(curr => curr === widgetId ? null : curr);
  }, []);

  // Update a single widget's properties. Merges the latest datasets /
  // attachedSources via refs so the dashboard persists a coherent
  // snapshot without the callback capturing those arrays.
  const updateWidget = useCallback((widgetId: string, updates: Partial<DashboardWidget>) => {
    const prev = dashRef.current;
    const next = {
      ...prev,
      datasets: datasetsRef.current,
      attachedSources: attachedSourcesRef.current,
      widgets: prev.widgets.map(w => w.id === widgetId ? { ...w, ...updates } : w),
      updatedAt: new Date().toISOString(),
    };
    setDash(next);
    onUpdateRef.current(next);
  }, []);

  // ── Data source attach/detach ──
  const handleAttachSource = useCallback((src: AttachedSource) => {
    // Every supported source (dataset, object_type-with-backing-dataset)
    // maps to a reference dataset. DataSourcePanel blocks object_types
    // without a backing dataset_id so we don't need a fallback.
    const newDs = createRefDataset(src);

    const nextSources = [...attachedSources, src];
    const nextDatasets = [...datasets, newDs];
    setAttachedSources(nextSources);
    setDatasets(nextDatasets);
    setSelectedDatasetId(newDs.id);
    setPreviewSourceId(src.id);

    queueMicrotask(() => {
      updateDash({ ...dash, attachedSources: nextSources, datasets: nextDatasets, updatedAt: new Date().toISOString() });
    });
  }, [dash, updateDash, attachedSources, datasets, createRefDataset]);

  // Batch attach: called from DataSourcePanel onConfirm with all selected sources
  const handleAttachSources = useCallback((sources: AttachedSource[]) => {
    if (sources.length === 0) return;

    const newDatasets: DashboardDataset[] = sources.map(src => createRefDataset(src));

    const nextSources = [...attachedSources, ...sources];
    const nextDatasets = [...datasets, ...newDatasets];

    setAttachedSources(nextSources);
    setDatasets(nextDatasets);
    // Select the last added
    const lastDs = newDatasets[newDatasets.length - 1];
    setSelectedDatasetId(lastDs.id);
    setPreviewSourceId(sources[sources.length - 1].id);

    queueMicrotask(() => {
      updateDash({
        ...dash,
        attachedSources: nextSources,
        datasets: nextDatasets,
        updatedAt: new Date().toISOString(),
      });
    });
  }, [dash, updateDash, attachedSources, datasets, createRefDataset]);

  const handleDetachSource = useCallback((srcId: string) => {
    const nextSources = attachedSources.filter(s => s.id !== srcId);
    const removedDatasetIds = new Set(datasets.filter(d => d.sourceId === srcId).map(d => d.id));
    const nextDatasets = datasets.filter(d => d.sourceId !== srcId);

    setAttachedSources(nextSources);
    setDatasets(nextDatasets);
    if (previewSourceId === srcId) setPreviewSourceId(null);
    if (selectedDatasetId && removedDatasetIds.has(selectedDatasetId)) setSelectedDatasetId(null);

    // Clear widget bindings that pointed to removed datasets
    const nextWidgets = dash.widgets.map(w =>
      w.datasetId && removedDatasetIds.has(w.datasetId)
        ? { ...w, datasetId: undefined, fieldX: undefined, fieldY: undefined, fieldColor: undefined, fieldSize: undefined, fieldLat: undefined, fieldLng: undefined }
        : w
    );

    queueMicrotask(() => {
      updateDash({ ...dash, attachedSources: nextSources, datasets: nextDatasets, widgets: nextWidgets, updatedAt: new Date().toISOString() });
    });
  }, [dash, previewSourceId, selectedDatasetId, updateDash, attachedSources, datasets]);

  // ── AI generation ──
  const handleAiGenerate = useCallback(async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    await new Promise(r => setTimeout(r, 1500));
    const prompt = aiPrompt.toLowerCase();
    const generated: DashboardWidget[] = [];
    const uid = () => `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (prompt.includes('revenue') || prompt.includes('sales') || prompt.includes('financial')) {
      generated.push({ id: uid(), type: 'kpi', title: 'Total Revenue', config: { value: '$2.4M', delta: '+12.5%', deltaDir: 'up' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'line', title: 'Revenue Trend', config: { color: 'var(--ws-accent-primary)' }, w: 2, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'bar', title: 'Revenue by Segment', config: { color: 'var(--ws-accent-success)' }, w: 1, h: DEFAULT_WIDGET_H });
    } else if (prompt.includes('user') || prompt.includes('customer') || prompt.includes('churn')) {
      generated.push({ id: uid(), type: 'kpi', title: 'Active Users', config: { value: '84,293', delta: '+5.2%', deltaDir: 'up' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'kpi', title: 'Churn Rate', config: { value: '3.1%', delta: '-0.8%', deltaDir: 'down' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'funnel', title: 'User Journey', config: {}, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'area', title: 'User Growth', config: { color: 'var(--ws-accent-info)' }, w: 2, h: DEFAULT_WIDGET_H });
    } else if (prompt.includes('object') || prompt.includes('relationship') || prompt.includes('ontology')) {
      generated.push({ id: uid(), type: 'donut', title: 'Object Distribution', config: { color: 'var(--ws-accent-primary)' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'heatmap', title: 'Relationship Density', config: {}, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'table', title: 'Object Types Overview', config: {}, w: 2, h: DEFAULT_WIDGET_H });
    } else {
      generated.push({ id: uid(), type: 'kpi', title: 'Primary Metric', config: { value: '1,234', delta: '+8%', deltaDir: 'up' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'bar', title: 'Distribution', config: { color: 'var(--ws-accent-primary)' }, w: 1, h: DEFAULT_WIDGET_H });
      generated.push({ id: uid(), type: 'line', title: 'Trend Analysis', config: { color: 'var(--ws-accent-success)' }, w: 2, h: DEFAULT_WIDGET_H });
    }

    const updated = { ...dash, widgets: [...dash.widgets, ...generated], updatedAt: new Date().toISOString() };
    updateDash(updated);
    setAiPrompt('');
    setAiLoading(false);
  }, [aiPrompt, dash, updateDash]);

  // ── Layout ──
  // Always 12-column grid (industry standard: Grafana, Databricks, Tableau)
  const cols = 12;

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // RENDER
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  return (
    <div className={styles.builderContainer}>
      {moving && dash.fileId && (
        <MoveArtifactModal
          userId={userId}
          fileId={dash.fileId}
          name={dash.name}
          fileType="dashboard"
          onClose={() => setMoving(false)}
        />
      )}
      {sharing && dash.fileId && (
        <ShareResourceModal
          fileId={dash.fileId}
          name={dash.name}
          fileType="dashboard"
          onClose={() => setSharing(false)}
        />
      )}
      {confirmAction === 'trash' && dash.fileId && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{dash.name}</strong> to trash?</>}
          body="You will be able to restore it later from this menu."
          confirmLabel="Move to trash"
          onConfirm={async () => { await trash.trash(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'restore' && dash.fileId && (
        <ConfirmDialog
          title={<>Do you want to restore <strong>{dash.name}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await trash.restore(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {/* ── Normalized top bar (persists across the builder deep-state) ── */}
      <AppTopBar
        icon="timeline-area-chart"
        iconColor="#7c3aed"
        shadedIcon
        onIconClick={onBack}
        flush
        multiRow
        content={
          <>
          <div className={styles.builderToolbar}>
        <ArtifactBreadcrumb
          fileId={dash.fileId}
          name={dash.name}
          fallbackRoot="Dashboard"
          onOpenInFiles={onOpenInFiles}
          onRootClick={onBack}
          renameNode={renaming ? (
            <InlineRename
              value={dash.name}
              onSubmit={handleRename}
              onClose={() => setRenaming(false)}
              checkAvailability={(n) => checkArtifactNameAvailable(dash.fileId, n)}
              width={220}
            />
          ) : undefined}
          trailing={dash.fileId ? <FavoriteStar pinned={fav.pinned} onToggle={fav.toggle} /> : undefined}
        />
        {/* File / Help — right after the route, mirroring the saved-Map top bar */}
        <AppMenuBar
          resourceNoun="dashboard"
          pathLabel={`Dashboard / ${dash.name}`}
          fileId={dash.fileId}
          onNew={onNew ?? onBack}
          onOpen={onBack}
          onMove={dash.fileId ? () => setMoving(true) : undefined}
          onShare={dash.fileId ? () => setSharing(true) : undefined}
          onRename={() => setRenaming(true)}
          favorite={fav.pinned}
          onToggleFavorite={dash.fileId ? fav.toggle : undefined}
          trashed={trash.trashed}
          onTrash={dash.fileId ? () => setConfirmAction('trash') : undefined}
          onRestore={dash.fileId ? () => setConfirmAction('restore') : undefined}
          leadingDivider
        />
        <div className={styles.builderToolbarSpacer} />
        
        {dash.fileId && (
          <div style={{ marginRight: 8, display: 'flex' }}>
            <BacklinksButton resourceId={dash.fileId} resourceType="dashboard" />
          </div>
        )}

        {/* Global time range — affects every widget whose dataset has a temporal column */}
        <TimeRangePicker value={timeRange} onChange={setTimeRange} />

        {/* Share link — copies current URL incl. d, t, cf, w params */}
        <ShareLinkButton />

        {/* Save status + button */}
        {saveError && (
          <div
            role="alert"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '5px 10px', borderRadius: 4,
              background: 'rgba(205, 66, 70, 0.08)',
              border: '1px solid rgba(205, 66, 70, 0.22)',
              color: 'var(--ws-accent-error-hover)', fontSize: 11.5, fontWeight: 500,
              maxWidth: 360,
            }}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--ws-accent-error)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M8 1.5L15 14H1L8 1.5z" />
              <path d="M8 6.5v3M8 11.5v.01" />
            </svg>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={saveError.message}>
              {saveError.message}
            </span>
            <button
              onClick={dismissSaveError}
              style={{
                border: 'none', background: 'transparent', color: 'currentColor',
                cursor: 'pointer', padding: 2, display: 'flex', alignItems: 'center',
                fontFamily: 'inherit',
              }}
              aria-label="Dismiss save error"
              title="Dismiss"
            >
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M3 3l6 6M9 3l-6 6" />
              </svg>
            </button>
          </div>
        )}
        <button
          onClick={handleSave}
          disabled={saveStatus === 'saving' || saveStatus === 'saved' || saveStatus === 'idle'}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '4px 12px', borderRadius: 4,
            border: saveStatus === 'error' ? '1px solid var(--ws-accent-error)' : '1px solid var(--ws-border)',
            background: saveStatus === 'unsaved' ? 'var(--ws-accent-primary)' : saveStatus === 'error' ? 'var(--ws-accent-error)' : 'var(--ws-bg-elevated)',
            color: (saveStatus === 'unsaved' || saveStatus === 'error') ? 'var(--ws-text-on-accent)' : 'var(--ws-text-secondary)',
            fontSize: 12.5, fontWeight: 600,
            cursor: (saveStatus === 'unsaved' || saveStatus === 'error') ? 'pointer' : 'default',
            fontFamily: 'inherit', transition: 'all .15s', opacity: saveStatus === 'idle' ? 0.6 : 1,
          }}
        >
          {saveStatus === 'saving' ? (
            <><svg width="12" height="12" viewBox="0 0 12 12" style={{ animation: 'gpSpin 0.7s linear infinite' }}><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="7 21" strokeLinecap="round" /></svg> Saving…</>
          ) : saveStatus === 'saved' ? (
            <><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="var(--ws-accent-success)" strokeWidth="1.8"><path d="M2.5 6l2.5 2.5L9.5 4" /></svg> Saved</>
          ) : saveStatus === 'error' ? (
            <><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2 8a6 6 0 0111.3-2.8M14 8a6 6 0 01-11.3 2.8" /><path d="M14 2v4h-4M2 14v-4h4" /></svg> Retry</>
          ) : saveStatus === 'unsaved' ? (
            <><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 1v7M3 5l3 3 3-3M2 10h8" /></svg> Save</>
          ) : (
            <><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 1v7M3 5l3 3 3-3M2 10h8" /></svg> Saved</>
          )}
        </button>
        <style>{`@keyframes gpSpin { to { transform: rotate(360deg); } }`}</style>

        <button className={styles.builderAiBtn} onClick={() => { setBuilderTab('page'); setTimeout(() => document.getElementById('ai-prompt-input')?.focus(), 100); }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.41 1.41M11.54 11.54l1.41 1.41M3.05 12.95l1.41-1.41M11.54 4.46l1.41-1.41" /><circle cx="8" cy="8" r="3" /></svg>
          AI Assist
        </button>
        <button className={styles.builderPublishBtn}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 14l12-6L2 2v4.5L10 8 2 9.5z" /></svg>
          Publish
        </button>
      </div>

      {/* ── Tab bar: Data | Page 1 | + ── */}
      <div className={styles.builderTabBar}>
        <button className={`${styles.builderTabBtn} ${builderTab === 'data' ? styles.builderTabBtnActive : ''}`} onClick={() => setBuilderTab('data')}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12M2 9h12M6 3v10" /></svg>
          Data
        </button>
        <button className={`${styles.builderTabBtn} ${builderTab === 'page' ? styles.builderTabBtnActive : ''}`} onClick={() => setBuilderTab('page')}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="5" height="4" rx="1" /><rect x="9" y="2" width="5" height="6" rx="1" /><rect x="2" y="8" width="5" height="6" rx="1" /><rect x="9" y="10" width="5" height="4" rx="1" /></svg>
          Untitled page
        </button>
        <button className={styles.builderTabBtnAdd} aria-label="Add page" title="Add page">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 1v10M1 6h10" /></svg>
        </button>
      </div>
          </>
        }
      />

      {/* ── TAB CONTENT ── */}
      <div className={styles.builderBody}>

        {/* ══════════════════════════════════════════════
            DATA TAB — sidebar + preview area
            ══════════════════════════════════════════════ */}
        {builderTab === 'data' && (
          <>
            {/* Left: Datasets sidebar */}
            <nav className={styles.dataSidebar} aria-label="Dashboard data sources">
              <div className={styles.dataSidebarHeader}>
                <span className={styles.dataSidebarTitle}>Data sources</span>
                {attachedSources.length > 0 && (
                  <span className={styles.dataSidebarCount} aria-label={`${attachedSources.length} attached`}>
                    {attachedSources.length}
                  </span>
                )}
                <button className={styles.dataSidebarClose} aria-label="Close data sidebar" title="Close">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 2l8 8M10 2l-8 8" /></svg>
                </button>
              </div>

              {attachedSources.length > 1 && (
                <div className={styles.dataSidebarSearchRow}>
                  <svg className={styles.dataSidebarSearchIcon} width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="5" /><path d="M11 11l3 3" /></svg>
                  <input
                    className={styles.dataSidebarSearchInput}
                    type="text"
                    placeholder="Search sources…"
                    value={sidebarSearch}
                    onChange={e => setSidebarSearch(e.target.value)}
                    aria-label="Filter attached sources"
                  />
                  {sidebarSearch && (
                    <button
                      className={styles.dataSidebarSearchClear}
                      onClick={() => setSidebarSearch('')}
                      aria-label="Clear search"
                      title="Clear"
                    >
                      <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3 3l6 6M9 3l-6 6" /></svg>
                    </button>
                  )}
                </div>
              )}

              {/* Attached sources list — grouped by type */}
              <div className={styles.dataSidebarList}>
                {(() => {
                  const q = sidebarSearch.trim().toLowerCase();
                  const matches = (src: AttachedSource) =>
                    !q || src.displayName.toLowerCase().includes(q) || src.name.toLowerCase().includes(q);

                  const groups: { key: string; label: string; sources: AttachedSource[] }[] = [
                    { key: 'dataset',     label: 'DATASETS',     sources: attachedSources.filter(s => s.type === 'dataset' && matches(s)) },
                    { key: 'object_type', label: 'OBJECT TYPES', sources: attachedSources.filter(s => s.type === 'object_type' && matches(s)) },
                  ];
                  const activeGroups = groups.filter(g => g.sources.length > 0);

                  if (attachedSources.length === 0) {
                    return (
                      <EmptyState
                        compact
                        icon={renderIconByName('select', 32, 'currentColor')}
                        title="No sources yet"
                        description="Attach a dataset or object type to start building widgets."
                        action={{
                          label: '+ Add data source',
                          onClick: () => setShowDataBrowser(true),
                          tone: 'primary',
                        }}
                      />
                    );
                  }

                  if (activeGroups.length === 0) {
                    return (
                      <EmptyState
                        compact
                        title="No matches"
                        description={`Nothing matches "${sidebarSearch}".`}
                      />
                    );
                  }

                  return activeGroups.map(group => (
                    <SidebarGroup
                      key={group.key}
                      groupKey={group.key}
                      label={group.label}
                      sources={group.sources}
                      previewSourceId={previewSourceId}
                      onSelect={selectPreview}
                      onDetach={handleDetachSource}
                      collapsedSections={collapsedSections}
                      toggleSection={toggleSection}
                    />
                  ));
                })()}
              </div>

              {/* Actions */}
              <div className={styles.dataSidebarActions}>

                <button className={styles.dataSidebarActionBtn} onClick={() => { setIsCreatingDataset(true); setPreviewSourceId(null); setSelectedDatasetId(null); }}>
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="10" height="10" rx="1.5" /><path d="M5 7h4M7 5v4" /></svg>
                  + Create from SQL
                </button>
                <button className={styles.dataSidebarActionBtn} onClick={() => setShowDataBrowser(true)}>
                  {renderIconByName('page-layout', 13, 'currentColor')}
                  + Add data source
                </button>
                <button className={styles.dataSidebarActionBtn}>
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M11 2H5a1.5 1.5 0 00-1.5 1.5v9A1.5 1.5 0 005 14h6a1.5 1.5 0 001.5-1.5v-9A1.5 1.5 0 0011 2z" /><path d="M8 5v4M6 7h4" /></svg>
                  Upload file
                </button>
              </div>
            </nav>

            {/* Right: unified SQL editor for every source.
                Datasets and object_types both resolve to a DashboardDataset
                and render through DatasetEditorPanel.
            */}
            <DatasetEditorPanel
                dataset={(() => {
                  if (isCreatingDataset) return null;
                  if (selectedDataset?.type === 'query') return selectedDataset;
                  if (selectedDataset?.type === 'reference') return selectedDataset;
                  if (previewSource) {
                    // Find existing reference dataset for this source
                    const refDs = datasets.find(d => d.type === 'reference' && d.sourceId === previewSource.id);
                    if (refDs) return refDs;
                    return {
                      id: previewSource.id,
                      name: previewSource.displayName,
                      type: 'reference' as const,
                      sourceId: previewSource.id,
                      sourceType: previewSource.type as any,
                      attachedSource: previewSource,
                      resultSchema: previewSource.fields.map(f => ({
                        name: f.name, type: f.dataType, displayName: f.displayName, role: f.role,
                      })),
                    };
                  }
                  return null;
                })()}
                isCreating={isCreatingDataset}
                userId={userId}
                onSaveDataset={handleSaveDataset}
                onCancelCreate={() => { setIsCreatingDataset(false); }}
                previewRows={previewRows}
                previewColumns={previewColumns}
                previewTotalRows={previewTotalRows}
                previewLoading={previewLoading}
                previewPagination={{
                  page: previewPage,
                  pageSize: PREVIEW_PAGE_SIZE,
                  totalRows: previewTotalRows,
                  hasMore: previewHasMore,
                  loading: previewLoadingPage,
                  onPrev: handlePreviewPrev,
                  onNext: handlePreviewNext,
                }}
                autoRun={!!(
                  selectedDataset?.type === 'reference' ||
                  (selectedDataset?.type === 'query' && selectedDataset.queryStatus === 'idle') ||
                  (previewSource?.type === 'dataset' && !isCreatingDataset && !selectedDataset)
                )}
              />
          </>
        )}

        {/* ══════════════════════════════════════════════
            PAGE TAB — canvas with widgets
            ══════════════════════════════════════════════ */}
        {builderTab === 'page' && (
          <>
            {/* Center: Canvas */}
            <CanvasWithGrid
              widgets={dash.widgets}
              datasets={datasets}
              cols={cols}
              selectedWidgetId={selectedWidgetId}
              userId={userId}
              crossFilters={crossFilters}
              onCrossFilter={handleCrossFilter}
              onRemoveCrossFilter={removeCrossFilter}
              onClearAllCrossFilters={clearAllCrossFilters}
              resolvedTimeRange={resolvedTimeRange}
              drillStates={drillStates}
              onDrillDown={drillDown}
              onDrillUpTo={drillUpTo}
              onResetDrill={resetDrill}
              onSelectWidget={setSelectedWidgetId}
              onRemoveWidget={removeWidget}
              onLayoutChange={(nextWidgets: DashboardWidget[]) => updateDash({ ...dash, datasets, attachedSources, widgets: nextWidgets, updatedAt: new Date().toISOString() })}
              onShowWidgetPicker={() => setShowWidgetPicker(true)}
              addWidget={addWidget}
            />

            {/* Right: Config panel */}
            <WidgetConfigSidebar
              selectedWidget={selectedWidget}
              datasets={datasets}
              layoutCols={cols}
              onUpdateWidget={(updates) => selectedWidget && updateWidget(selectedWidget.id, updates)}
              onClose={() => setSelectedWidgetId(null)}
            />
          </>
        )}
      </div>

      {/* ── Data browser modal ── */}
      {showDataBrowser && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowDataBrowser(false); }}>
          <div
            ref={dataBrowserRef}
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-label="Add data source"
            style={{ width: 780, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}
          >
            <DataSourcePanel
              userId={userId}
              attachedSources={attachedSources}
              onConfirm={sources => {
                handleAttachSources(sources);
                setShowDataBrowser(false);
              }}
              onCancel={() => setShowDataBrowser(false)}
            />
          </div>
        </div>
      )}

      {/* Widget picker modal */}
      {showWidgetPicker && (
        <div className={styles.modalOverlay} onClick={e => { if (e.target === e.currentTarget) setShowWidgetPicker(false); }}>
          <div
            ref={widgetPickerRef}
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="widget-picker-title"
            style={{ width: 520 }}
          >
            <div className={styles.modalHeader}>
              <h3 id="widget-picker-title" className={styles.modalTitle}>Add widget</h3>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.widgetPicker}>
                {WIDGET_CATALOG.map(w => (
                  <button
                    key={w.type}
                    className={styles.widgetPickerItem}
                    onClick={() => addWidget(w.type)}
                    aria-label={`Add ${w.label} widget — ${w.desc}`}
                  >
                    <WidgetIcon type={w.type} size={24} color="var(--ws-accent-primary)" />
                    <span className={styles.widgetPickerItemLabel}>{w.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button className={styles.modalCancelBtn} onClick={() => setShowWidgetPicker(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
