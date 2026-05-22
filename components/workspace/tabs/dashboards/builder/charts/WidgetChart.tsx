// components/workspace/tabs/dashboards/builder/charts/WidgetChart.tsx — v2.0
/**
 * WidgetChart — Production Recharts visualization engine
 *
 * This is THE bridge between the widget config and real data.
 *
 * Pipeline per widget:
 *   1. Resolve widget.datasetId → DashboardDataset (passed as prop)
 *   2. buildWidgetRequest() → WidgetDataRequest (sourceId or datasetQuery path)
 *   3. useWidgetData() → fetch /api/dashboards/query → aggregated rows
 *   4. Recharts renders the rows with the appropriate chart type
 *
 * Chart types:
 *   kpi     → single metric card with formatted value + delta
 *   bar     → BarChart with vertical bars, multi-series via fieldColor
 *   line    → LineChart with smooth curves, multi-series
 *   area    → AreaChart with gradient fill
 *   pie     → PieChart with labels
 *   donut   → PieChart with innerRadius + center label
 *   scatter → ScatterChart with dot size
 *   table   → sortable HTML table with pagination
 *   heatmap → grid of colored intensity cells
 *   funnel  → descending width bars
 *   text    → static text content (no data)
 *
 * Enterprise features:
 *   - Number formatting (K, M, B suffixes, locale-aware)
 *   - Responsive: uses 100% of parent container
 *   - Graceful fallbacks: no dataset → placeholder, no fields → hint, error → message
 *   - Loading skeleton while data fetches
 *   - Multi-series support via fieldColor with auto-pivot
 *   - Custom tooltip with formatted values
 *   - Consistent color palette across all chart types
 */

'use client';

import React, { useMemo, useCallback, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  BarChart, Bar, LineChart, Line, AreaChart, Area,
  PieChart, Pie, Cell, ScatterChart, Scatter,
  XAxis, YAxis, ZAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer,
} from 'recharts';
import type { DashboardWidget, DashboardDataset, WidgetFilter } from '../types';
import { useWidgetData, buildWidgetRequest } from '../hooks/useWidgetData';
import { augmentRowsWithCalcFields } from '@/lib/dashboards/calc-eval';
import { useDashboardTelemetry } from '../TelemetryContext';
import type { TelemetryStatus } from '@/lib/dashboards/telemetry';
import { renderDatasetIcon, DATASET_COLOR } from '@/lib/icons/dataset';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { Skeleton } from '../../shared';

// Lazy-load map components (heavy deps: maplibre-gl, react-map-gl)
const PointMapViz = dynamic(() => import('./WidgetMapViz').then(m => m.PointMapViz), {
  ssr: false, loading: () => <div style={{ width: '100%', height: '100%', background: 'var(--ws-bg-subtle)', borderRadius: 6 }} />,
});
const ChoroplethViz = dynamic(() => import('./WidgetMapViz').then(m => m.ChoroplethViz), {
  ssr: false, loading: () => <div style={{ width: '100%', height: '100%', background: 'var(--ws-bg-subtle)', borderRadius: 6 }} />,
});

// ============================================================================
// PROPS
// ============================================================================

interface Props {
  widget: DashboardWidget;
  dataset: DashboardDataset | undefined;
  userId: string;
  globalFilters?: WidgetFilter[];
  onCrossFilter?: (field: string, value: any) => void;
}

// ============================================================================
// CONSTANTS
// ============================================================================

// Chart palette resolves to --ws-chart-1..15 defined in DarkModeContext.
// Recharts passes these through to SVG fill/stroke attributes; modern
// browsers resolve CSS vars in SVG attributes so no inline computation.
const COLORS = [
  'var(--ws-chart-1)',  'var(--ws-chart-2)',  'var(--ws-chart-3)',  'var(--ws-chart-4)',  'var(--ws-chart-5)',
  'var(--ws-chart-6)',  'var(--ws-chart-7)',  'var(--ws-chart-8)',  'var(--ws-chart-9)',  'var(--ws-chart-10)',
  'var(--ws-chart-11)', 'var(--ws-chart-12)', 'var(--ws-chart-13)', 'var(--ws-chart-14)', 'var(--ws-chart-15)',
];

// ============================================================================
// ONTOLOGY DISPLAY RESOLUTION (5.B)
// ============================================================================
// When a key column lands on the PK of an object_type and a title column
// exists, the API ships a parallel `__display_<key>` column. Charts render
// that display value in axes / labels / pie names while keeping the raw
// key intact for cross-filter, drill, and tooltip identity.

const DISPLAY_PREFIX = '__display_';

function buildDisplayMap(rows: Record<string, any>[], key: string): Map<string, string> {
  const m = new Map<string, string>();
  if (!key || !rows?.length) return m;
  const dKey = `${DISPLAY_PREFIX}${key}`;
  for (const r of rows) {
    const raw = r?.[key];
    if (raw == null) continue;
    const disp = r?.[dKey];
    if (disp == null) continue;
    m.set(String(raw), String(disp));
  }
  return m;
}

// ============================================================================
// NUMBER FORMATTING
// ============================================================================

function formatNumber(val: any, compact = true): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (isNaN(n)) return String(val);
  if (!compact) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  if (Number.isInteger(n)) return n.toLocaleString('en-US');
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function formatAxis(val: any): string {
  if (val === null || val === undefined) return '';
  const n = Number(val);
  if (!isNaN(n) && val !== '' && val !== true && val !== false) return formatNumber(n, true);
  const s = String(val);
  if (s.length > 14) return s.slice(0, 12) + '…';
  return s;
}

// ============================================================================
// CUSTOM TOOLTIP
// ============================================================================

function ChartTooltip({ active, payload, label, ontology, xKey }: any) {
  if (!active || !payload?.length) return null;

  // Display resolution (5.B). Recharts puts the original row at
  // payload[0].payload — that's where the `__display_<xKey>` alias lives
  // when the API ships one. Falls back to the raw label otherwise.
  let resolvedLabel: any = label;
  const rawRow = payload[0]?.payload;
  if (xKey && rawRow) {
    const dKey = `__display_${xKey}`;
    if (dKey in rawRow && rawRow[dKey] != null) resolvedLabel = rawRow[dKey];
  }
  const displayLabel = resolvedLabel != null && resolvedLabel !== ''
    ? (String(resolvedLabel).length > 40 ? String(resolvedLabel).slice(0, 37) + '…' : String(resolvedLabel))
    : '';

  // Ontology header: when the chart is bound to an object_type, prepend a
  // small "<icon> <pluralName>" line so the tooltip carries the entity's
  // identity without the user having to read axis labels.
  const showOntologyHeader = !!(ontology?.pluralName);

  return (
    <div style={{
      background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
      borderRadius: 6, padding: '8px 12px', fontSize: 12, color: 'var(--ws-text)',
      boxShadow: '0 4px 16px rgba(0,0,0,0.12)', maxWidth: 280,
    }}>
      {showOntologyHeader && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3,
          paddingBottom: 3, borderBottom: '1px solid var(--ws-border-subtle)',
          fontSize: 10, fontWeight: 700, letterSpacing: '.3px',
          textTransform: 'uppercase',
          color: ontology.color || 'var(--ws-accent-primary)',
        }}>
          <span style={{
            width: 14, height: 14, borderRadius: 3,
            background: ontology.color ? `${ontology.color}22` : 'var(--ws-accent-primary-softer)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: ontology.color || 'var(--ws-accent-primary)',
            flexShrink: 0,
          }}>
            {ontology.icon
              ? renderIconByName(ontology.icon, 9, ontology.color || 'var(--ws-accent-primary)')
              : <span style={{ fontSize: 9 }}>◆</span>}
          </span>
          <span>{ontology.pluralName}</span>
        </div>
      )}
      {displayLabel && <div style={{ fontWeight: 600, marginBottom: 4, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayLabel}</div>}
      {payload.slice(0, 10).map((entry: any, i: number) => {
        const name = String(entry.name || entry.dataKey || '');
        const truncName = name.length > 30 ? name.slice(0, 27) + '…' : name;
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: entry.color, flexShrink: 0 }} />
            <span style={{ color: 'var(--ws-text-secondary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {truncName}
            </span>
            <span style={{ fontWeight: 600, fontFamily: "'SF Mono', monospace", flexShrink: 0 }}>
              {formatNumber(entry.value, false)}
            </span>
          </div>
        );
      })}
      {payload.length > 10 && (
        <div style={{ fontSize: 10, color: 'var(--ws-text-quaternary)', marginTop: 2 }}>+{payload.length - 10} more</div>
      )}
    </div>
  );
}

// ============================================================================
// MULTI-SERIES PIVOT
// ============================================================================

/**
 * Pivots rows for multi-series charts.
 * Input:  [{ region: 'US', product: 'A', value: 100 }, { region: 'US', product: 'B', value: 200 }]
 * Output: [{ region: 'US', A: 100, B: 200 }] + seriesKeys: ['A', 'B']
 *
 * Safety: truncates series labels to 24 chars, caps at 10 series,
 * groups overflow into "Other" bucket.
 */
const MAX_SERIES = 10;
const MAX_LABEL_LEN = 24;

function truncLabel(val: any): string {
  const s = String(val ?? 'Other').trim();
  if (s.length <= MAX_LABEL_LEN) return s;
  return s.slice(0, MAX_LABEL_LEN - 1) + '…';
}

function pivotForMultiSeries(
  rows: Record<string, any>[],
  xKey: string,
  colorKey: string,
): { pivotedRows: Record<string, any>[]; seriesKeys: string[]; overflow: number } {
  // Count distinct values to determine top N
  const counts = new Map<string, number>();
  for (const row of rows) {
    const raw = truncLabel(row[colorKey]);
    counts.set(raw, (counts.get(raw) || 0) + (Number(row.value) || 0));
  }

  // Keep top MAX_SERIES by total value, rest goes to "Other"
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const topKeys = new Set(sorted.slice(0, MAX_SERIES).map(([k]) => k));
  const overflow = Math.max(0, sorted.length - MAX_SERIES);

  const grouped = new Map<string, Record<string, any>>();

  const xDisplayKey = `${DISPLAY_PREFIX}${xKey}`;
  for (const row of rows) {
    const xVal = String(row[xKey] ?? '');
    const rawSeries = truncLabel(row[colorKey]);
    const series = topKeys.has(rawSeries) ? rawSeries : 'Other';

    if (!grouped.has(xVal)) {
      const seed: Record<string, any> = { [xKey]: row[xKey] };
      // Forward the ontology display alias through the pivot so multi-series
      // bar/line charts get named axes too, not just single-series.
      if (xDisplayKey in row) seed[xDisplayKey] = row[xDisplayKey];
      grouped.set(xVal, seed);
    }
    const current = grouped.get(xVal)![series] || 0;
    grouped.get(xVal)![series] = current + (Number(row.value) || 0);
  }

  const seriesKeys = [...Array.from(topKeys)];
  if (overflow > 0) seriesKeys.push('Other');

  return { pivotedRows: Array.from(grouped.values()), seriesKeys, overflow };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function WidgetChart({ widget, dataset, userId, globalFilters = [], onCrossFilter }: Props) {
  const telemetry = useDashboardTelemetry();

  // ── Build the data request from widget config + dataset ──
  const request = useMemo(
    () => buildWidgetRequest(widget, dataset, userId, globalFilters),
    [widget, dataset, userId, globalFilters],
  );

  // ── Fetch data ──
  // Pass widget + dataset as context so the hook can emit telemetry with
  // the ontological dimension (source_kind) preserved.
  const { data, loading, error } = useWidgetData(request, { widget, dataset });

  // ── Cross-filter handler ──
  const handleClick = useCallback((field: string, value: any) => {
    if (onCrossFilter && field && value != null) onCrossFilter(field, value);
  }, [onCrossFilter]);

  // ── Min-fields check (widget config completeness) ──
  const hasMinFields = useMemo(() => {
    if (['table', 'text'].includes(widget.type)) return true;
    if (widget.type === 'kpi') return !!widget.fieldY;
    if (widget.type === 'point_map') return !!widget.fieldX || (!!widget.fieldLat && !!widget.fieldLng);
    if (widget.type === 'choropleth') return !!widget.fieldX && !!widget.fieldY;
    if (widget.type === 'pie' || widget.type === 'donut') return !!widget.fieldX && !!widget.fieldY;
    return !!widget.fieldX || !!widget.fieldY;
  }, [widget.type, widget.fieldX, widget.fieldY, widget.fieldLat, widget.fieldLng]);

  // ── Render outcome for telemetry — null means "don't emit" (transient
  // or config-incomplete states). Only terminal outcomes count. ──
  const renderOutcome = useMemo<TelemetryStatus | null>(() => {
    if (widget.type === 'text') return 'success';
    if (!dataset || !widget.datasetId) return null;
    if (!hasMinFields) return null;
    if (loading && !data) return null;
    if (error) return 'error';
    return 'success';
  }, [widget.type, widget.datasetId, dataset, hasMinFields, loading, data, error]);

  // Emit once per outcome transition (keyed by widget.id + type + status)
  // so a widget that re-renders 100× during interaction only produces
  // one metric point per state change.
  const lastOutcomeKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!renderOutcome) return;
    const key = `${widget.id}:${widget.type}:${renderOutcome}`;
    if (lastOutcomeKeyRef.current === key) return;
    lastOutcomeKeyRef.current = key;
    telemetry.trackRender(widget, dataset, renderOutcome);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderOutcome]);

  // ── Text widget: no data needed ──
  if (widget.type === 'text') {
    return (
      <div style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, textAlign: 'left', width: '100%', padding: 4 }}>
        {widget.config.content || 'Click to edit text…'}
      </div>
    );
  }

  // ── No dataset bound ──
  if (!dataset || !widget.datasetId) {
    return <Placeholder icon="dataset" message="No dataset" hint="Select a dataset in the config panel" />;
  }

  // ── Fields not configured ──
  if (!hasMinFields) {
    return <Placeholder icon="fields" message="Configure fields" hint="Assign fields in the config panel" />;
  }

  // ── Loading ──
  if (loading && !data) {
    return <LoadingSkeleton type={widget.type} />;
  }

  // ── Error ──
  if (error) {
    return <Placeholder icon="error" message="Query error" hint={error} isError />;
  }

  // ── No data ──
  if (!data || data.rows.length === 0) {
    return <Placeholder icon="empty" message="No data" hint={`${data?.executionTimeMs || 0}ms · 0 rows returned`} />;
  }

  // ── Render chart ──
  // Augment rows with calculated fields BEFORE rendering. Cheap per-row,
  // recomputes when the dataset's calculatedFields edit (instant feedback,
  // no re-fetch). For aggregated chart paths the calc-field references may
  // resolve to NULL because the aggregated row only carries the GROUP BY
  // and the aggregated value — that's expected: charts that aggregate
  // server-side can't combine raw columns post-fetch.
  const rows = augmentRowsWithCalcFields(data.rows, dataset.calculatedFields);
  const xKey = widget.fieldX || '';
  const color = COLORS[0];
  // Ontology snapshot — drives axis labels via display resolution and the
  // tooltip header. Always defined when the dataset comes from an
  // object_type; undefined for raw datasets (charts behave exactly as before).
  const ontology = dataset.ontology;

  switch (widget.type) {
    case 'kpi': return <KpiChart rows={rows} widget={widget} />;
    case 'bar': return <BarViz rows={rows} xKey={xKey} widget={widget} color={color} ontology={ontology} onClickBar={handleClick} />;
    case 'line': return <LineViz rows={rows} xKey={xKey} widget={widget} color={color} ontology={ontology} />;
    case 'area': return <AreaViz rows={rows} xKey={xKey} widget={widget} color={color} ontology={ontology} />;
    case 'pie':
    case 'donut': return <PieViz rows={rows} xKey={xKey} widget={widget} isDonut={widget.type === 'donut'} ontology={ontology} onClick={handleClick} />;
    case 'scatter': return <ScatterViz rows={rows} xKey={xKey} widget={widget} color={color} ontology={ontology} />;
    case 'table': return <TableViz rows={rows} />;
    case 'heatmap': return <HeatmapViz rows={rows} xKey={xKey} color={color} />;
    case 'funnel': return <FunnelViz rows={rows} xKey={xKey} color={color} />;
    case 'point_map': return <PointMapViz rows={rows} widget={widget} />;
    case 'choropleth': return <ChoroplethViz rows={rows} widget={widget} />;
    default: return <Placeholder icon="error" message={`Unknown: ${widget.type}`} />;
  }
}

// ============================================================================
// CHART COMPONENTS
// ============================================================================

// ── KPI ──
function KpiChart({ rows, widget }: { rows: any[]; widget: DashboardWidget }) {
  const raw = rows[0]?.value ?? rows[0]?.[widget.fieldY || ''] ?? 0;
  const formatted = formatNumber(raw, true);
  const rowCount = rows[0]?.row_count || rows.length;
  const prefix = widget.config.prefix || '';
  const suffix = widget.config.suffix || '';
  const delta = widget.config.delta;
  const deltaDir = delta ? (String(delta).startsWith('-') ? 'down' : 'up') : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, height: '100%', padding: 8 }}>
      <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--ws-text)', letterSpacing: -0.5, lineHeight: 1.1 }}>
        {prefix}{formatted}{suffix}
      </div>
      {delta && (
        <div style={{ fontSize: 13, fontWeight: 600, color: deltaDir === 'up' ? 'var(--ws-accent-success)' : 'var(--ws-accent-error)', display: 'flex', alignItems: 'center', gap: 3 }}>
          {deltaDir === 'up' ? '↑' : '↓'} {delta}
        </div>
      )}
      <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary)' }}>
        {widget.aggregation || 'SUM'} of {widget.fieldY} · {formatNumber(rowCount)} rows
      </div>
    </div>
  );
}

// ── BAR ──
function BarViz({ rows, xKey, widget, color, ontology, onClickBar }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string; ontology: any; onClickBar: (f: string, v: any) => void }) {
  // Single map drives the X-axis tickFormatter AND survives through the
  // multi-series pivot (which copies __display_<xKey> per row).
  const displayMap = useMemo(() => buildDisplayMap(rows, xKey), [rows, xKey]);
  const xTickFormatter = (v: any) => displayMap.get(String(v)) ?? formatAxis(v);
  const tooltipRender = (props: any) => <ChartTooltip {...props} ontology={ontology} xKey={xKey} />;

  if (widget.fieldColor) {
    const { pivotedRows, seriesKeys } = pivotForMultiSeries(rows, xKey, widget.fieldColor);
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={pivotedRows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle)" vertical={false} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={{ stroke: 'var(--ws-border-subtle)' }} interval="preserveStartEnd" tickFormatter={xTickFormatter} />
          <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
          <Tooltip content={tooltipRender} />
          <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
          {seriesKeys.map((key, i) => (
            <Bar key={key} dataKey={key} fill={COLORS[i % COLORS.length]} radius={[3, 3, 0, 0]} maxBarSize={40} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    );
  }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle)" vertical={false} />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={{ stroke: 'var(--ws-border-subtle)' }} interval="preserveStartEnd" tickFormatter={xTickFormatter} />
        <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
        <Tooltip content={tooltipRender} />
        <Bar dataKey={widget.fieldY || 'value'} fill={color} radius={[3, 3, 0, 0]} maxBarSize={40} cursor="pointer"
          onClick={(entry: any) => onClickBar(xKey, entry?.[xKey])} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ── LINE ──
function LineViz({ rows, xKey, widget, color, ontology }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string; ontology: any }) {
  const displayMap = useMemo(() => buildDisplayMap(rows, xKey), [rows, xKey]);
  const xTickFormatter = (v: any) => displayMap.get(String(v)) ?? formatAxis(v);
  const tooltipRender = (props: any) => <ChartTooltip {...props} ontology={ontology} xKey={xKey} />;

  if (widget.fieldColor) {
    const { pivotedRows, seriesKeys } = pivotForMultiSeries(rows, xKey, widget.fieldColor);
    return (
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={pivotedRows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle)" vertical={false} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} interval="preserveStartEnd" tickFormatter={xTickFormatter} />
          <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
          <Tooltip content={tooltipRender} />
          <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
          {seriesKeys.map((key, i) => (
            <Line key={key} type="monotone" dataKey={key} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    );
  }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle)" vertical={false} />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} interval="preserveStartEnd" tickFormatter={xTickFormatter} />
        <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
        <Tooltip content={tooltipRender} />
        <Line type="monotone" dataKey={widget.fieldY || 'value'} stroke={color} strokeWidth={2} dot={{ r: 3, fill: color, strokeWidth: 0 }} activeDot={{ r: 5, stroke: color, strokeWidth: 2, fill: 'var(--ws-bg-elevated)' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ── AREA ──
function AreaViz({ rows, xKey, widget, color, ontology }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string; ontology: any }) {
  const displayMap = useMemo(() => buildDisplayMap(rows, xKey), [rows, xKey]);
  const xTickFormatter = (v: any) => displayMap.get(String(v)) ?? formatAxis(v);
  const tooltipRender = (props: any) => <ChartTooltip {...props} ontology={ontology} xKey={xKey} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
        <defs>
          <linearGradient id={`grad-${widget.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.2} />
            <stop offset="95%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle)" vertical={false} />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} interval="preserveStartEnd" tickFormatter={xTickFormatter} />
        <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
        <Tooltip content={tooltipRender} />
        <Area type="monotone" dataKey={widget.fieldY || 'value'} stroke={color} fill={`url(#grad-${widget.id})`} strokeWidth={2} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ── PIE / DONUT ──
function PieViz({ rows, xKey, widget, isDonut, ontology, onClick }: { rows: any[]; xKey: string; widget: DashboardWidget; isDonut: boolean; ontology: any; onClick: (f: string, v: any) => void }) {
  const total = rows.reduce((sum, r) => sum + (Number(r.value) || 0), 0);
  const showLabels = rows.length <= 6;

  // Pies use `nameKey` for slice labels / legend / tooltip — Recharts reads
  // it verbatim. Pre-process rows once so nameKey can point at __label,
  // which is the display value when present, falling back to the raw key.
  // The original xKey survives on each row, so onClick still cross-filters
  // by the actual identifier.
  const enrichedRows = useMemo(() => {
    const dKey = `${DISPLAY_PREFIX}${xKey}`;
    return rows.map(r => ({ ...r, __label: r?.[dKey] ?? r?.[xKey] }));
  }, [rows, xKey]);

  const tooltipRender = (props: any) => <ChartTooltip {...props} ontology={ontology} xKey={xKey} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={enrichedRows}
          dataKey="value"
          nameKey="__label"
          cx="50%" cy={rows.length > 6 ? '45%' : '50%'}
          innerRadius={isDonut ? '45%' : 0}
          outerRadius={showLabels ? '70%' : '80%'}
          paddingAngle={rows.length > 1 ? 2 : 0}
          cursor="pointer"
          onClick={(entry: any) => onClick(xKey, entry?.[xKey])}
          label={showLabels ? ({ name, percent }: any) => {
            const label = String(name);
            const truncated = label.length > 14 ? label.slice(0, 12) + '…' : label;
            return `${truncated} ${Math.round(percent * 100)}%`;
          } : false}
          labelLine={showLabels}
        >
          {enrichedRows.map((_, i) => (
            <Cell key={i} fill={COLORS[i % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip content={tooltipRender} />
        {rows.length <= 12 && (
          <Legend
            layout="horizontal"
            verticalAlign="bottom"
            align="center"
            wrapperStyle={{ fontSize: 11, paddingTop: 4 }}
            formatter={(value: any) => {
              const s = String(value);
              return s.length > 18 ? s.slice(0, 16) + '…' : s;
            }}
          />
        )}
        {isDonut && total > 0 && (
          <text x="50%" y={rows.length > 6 ? '45%' : '50%'} textAnchor="middle" dominantBaseline="central"
            style={{ fontSize: 20, fontWeight: 700, fill: 'var(--ws-text)' }}>
            {formatNumber(total)}
          </text>
        )}
      </PieChart>
    </ResponsiveContainer>
  );
}

// ── SCATTER ──
function ScatterViz({ rows, xKey, widget, color, ontology }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string; ontology: any }) {
  const sizeKey = widget.fieldSize;
  const yKey = widget.fieldY || 'value';
  const displayMap = useMemo(() => buildDisplayMap(rows, xKey), [rows, xKey]);
  const xTickFormatter = (v: any) => displayMap.get(String(v)) ?? formatAxis(v);
  const tooltipRender = (props: any) => <ChartTooltip {...props} ontology={ontology} xKey={xKey} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <ScatterChart margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle)" />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} name={xKey} tickFormatter={xTickFormatter} />
        <YAxis dataKey={yKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} name={widget.fieldY} tickFormatter={formatAxis} width={52} />
        {sizeKey && <ZAxis dataKey={sizeKey} range={[20, 400]} name={sizeKey} />}
        {!sizeKey && <ZAxis range={[60, 60]} />}
        <Tooltip content={tooltipRender} cursor={{ strokeDasharray: '3 3' }} />
        <Scatter data={rows} fill={color}>
          {rows.map((_, i) => (
            <Cell key={i} fill={color} fillOpacity={0.65} />
          ))}
        </Scatter>
      </ScatterChart>
    </ResponsiveContainer>
  );
}

// ── TABLE ──
// Virtualised rows via @tanstack/react-virtual. Uses role="table"/row/cell
// on divs instead of a real <table> because the virtualiser positions
// items absolutely — which fights <tbody>/<tr> layout rules. A11y is
// preserved via ARIA roles.
function TableViz({ rows }: { rows: Record<string, any>[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const columns = useMemo(() => {
    if (rows.length === 0) return [];
    return Object.keys(rows[0]).filter(k => !k.startsWith('_') && k !== 'row_index');
  }, [rows]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 28,
    overscan: 10,
  });

  if (columns.length === 0) return <Placeholder icon="empty" message="No columns" />;

  const gridTemplate = `36px repeat(${columns.length}, minmax(120px, 1fr))`;

  return (
    <div
      ref={scrollRef}
      role="table"
      aria-rowcount={rows.length}
      aria-colcount={columns.length + 1}
      style={{ overflow: 'auto', width: '100%', height: '100%', fontSize: 12 }}
    >
      <div
        role="row"
        style={{
          display: 'grid',
          gridTemplateColumns: gridTemplate,
          position: 'sticky',
          top: 0,
          zIndex: 1,
          background: 'var(--ws-bg-subtle)',
          borderBottom: '1px solid var(--ws-border)',
        }}
      >
        <div role="columnheader" style={thStyle}>#</div>
        {columns.map(col => (
          <div key={col} role="columnheader" style={thStyle}>{col}</div>
        ))}
      </div>

      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map(virtualRow => {
          const row = rows[virtualRow.index];
          return (
            <div
              key={virtualRow.key}
              role="row"
              aria-rowindex={virtualRow.index + 1}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: virtualRow.size,
                transform: `translateY(${virtualRow.start}px)`,
                display: 'grid',
                gridTemplateColumns: gridTemplate,
                borderBottom: '1px solid var(--ws-border-subtle)',
              }}
            >
              <div role="cell" style={{ ...tdStyle, color: 'var(--ws-text-quaternary)', textAlign: 'center' }}>
                {virtualRow.index + 1}
              </div>
              {columns.map(col => {
                const val = row[col];
                const display = val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : typeof val === 'number' ? formatNumber(val, false) : String(val);
                const truncated = String(display).length > 40 ? String(display).slice(0, 37) + '…' : display;
                return (
                  <div key={col} role="cell" style={tdStyle} title={String(display).length > 40 ? String(display) : undefined}>
                    {truncated}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const thStyle: React.CSSProperties = {
  padding: '6px 10px',
  textAlign: 'left',
  fontSize: 10,
  fontWeight: 600,
  color: 'var(--ws-text-secondary)',
  textTransform: 'uppercase',
  letterSpacing: '.3px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  display: 'flex',
  alignItems: 'center',
};

const tdStyle: React.CSSProperties = {
  padding: '5px 10px',
  color: 'var(--ws-text-secondary)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  fontFamily: "'SF Mono', Consolas, monospace",
  fontSize: 12,
  display: 'flex',
  alignItems: 'center',
};

// ── HEATMAP ──
function HeatmapViz({ rows, xKey, color }: { rows: any[]; xKey: string; color: string }) {
  const maxVal = Math.max(...rows.map(r => Math.abs(Number(r.value) || 0)), 1);
  const cols = Math.max(3, Math.min(8, Math.ceil(Math.sqrt(rows.length))));
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 4,
      width: '100%', height: '100%', padding: 8, alignContent: 'center',
    }}>
      {rows.slice(0, 48).map((row, i) => {
        const intensity = Math.abs(Number(row.value) || 0) / maxVal;
        // Display resolution wins when present; otherwise fall back to raw key.
        const label = String(row?.[`${DISPLAY_PREFIX}${xKey}`] ?? row?.[xKey] ?? '');
        return (
          <div key={i} title={`${label}: ${formatNumber(row.value, false)}`} style={{
            borderRadius: 6, background: color,
            opacity: 0.1 + intensity * 0.8,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            padding: '6px 4px', minHeight: 40,
            fontSize: 10, fontWeight: 600, gap: 2,
            color: intensity > 0.45 ? 'var(--ws-text-on-accent)' : 'var(--ws-text-secondary)',
          }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
              {label.length > 12 ? label.slice(0, 10) + '…' : label}
            </span>
            <span style={{ fontSize: 9, opacity: 0.8, fontFamily: "'SF Mono', monospace" }}>
              {formatNumber(row.value)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── FUNNEL ──
function FunnelViz({ rows, xKey, color }: { rows: any[]; xKey: string; color: string }) {
  const maxVal = Math.max(...rows.map(r => Math.abs(Number(r.value) || 0)), 1);
  const items = rows.slice(0, 10);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%', height: '100%', padding: '12px 16px', justifyContent: 'center', alignItems: 'center' }}>
      {items.map((row, i) => {
        const pct = (Math.abs(Number(row.value) || 0) / maxVal) * 100;
        const opacity = 0.4 + (1 - i / Math.max(items.length, 1)) * 0.5;
        const ci = COLORS[i % COLORS.length];
        return (
          <div key={i} style={{
            width: `${Math.max(pct, 25)}%`, flex: '1 1 0', minHeight: 28, maxHeight: 48, borderRadius: 6,
            background: ci, opacity,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '0 12px',
            fontSize: 12, fontWeight: 600, color: 'var(--ws-text-on-accent)',
            transition: 'width .3s ease',
          }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {row?.[`${DISPLAY_PREFIX}${xKey}`] ?? row?.[xKey] ?? ''}
            </span>
            <span style={{ fontFamily: "'SF Mono', monospace", fontSize: 11, flexShrink: 0, marginLeft: 8 }}>
              {formatNumber(row.value)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// Map components are lazy-loaded from WidgetMapViz.tsx via dynamic imports at top of file

// ============================================================================
// PLACEHOLDER STATES
// ============================================================================

function Placeholder({ icon, message, hint, isError }: { icon: string; message: string; hint?: string; isError?: boolean }) {
  const iconEl = icon === 'dataset' ? (
    renderDatasetIcon(28, isError ? 'var(--ws-accent-error)' : DATASET_COLOR)
  ) : icon === 'fields' ? (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.2"><path d="M8 8v12M14 12v8M20 6v14" strokeLinecap="round" /></svg>
  ) : icon === 'empty' ? (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.2"><circle cx="14" cy="14" r="9" /><path d="M14 10v5M14 18h.01" /></svg>
  ) : (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="var(--ws-accent-error)" strokeWidth="1.2"><path d="M14 4l10 18H4L14 4z" /><path d="M14 12v4M14 19h.01" /></svg>
  );

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      height: '100%', gap: 6, padding: 16, textAlign: 'center',
    }}>
      {iconEl}
      <div style={{ fontSize: 12, fontWeight: 600, color: isError ? 'var(--ws-accent-error)' : 'var(--ws-text-quaternary)' }}>
        {message}
      </div>
      {hint && (
        <div style={{
          fontSize: 11, color: isError ? 'rgba(205,66,70,0.65)' : 'var(--ws-text-quaternary)',
          maxWidth: 200, lineHeight: 1.4,
          display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as any,
          overflow: 'hidden',
        }}>
          {hint}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// LOADING SKELETON
// ============================================================================

function LoadingSkeleton({ type }: { type: string }) {
  if (type === 'kpi') return <Skeleton variant="kpi" />;
  if (type === 'table') return <Skeleton variant="table" />;
  return <Skeleton variant="chart" />;
}
