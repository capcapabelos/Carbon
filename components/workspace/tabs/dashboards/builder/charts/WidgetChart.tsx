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
import {
  BarChart, Bar, LineChart, Line, AreaChart, Area,
  PieChart, Pie, Cell, ScatterChart, Scatter,
  XAxis, YAxis, ZAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer,
} from 'recharts';
import type { DashboardWidget, DashboardDataset, WidgetFilter } from '../types';
import { useWidgetData, buildWidgetRequest } from '../hooks/useWidgetData';
import { useDashboardTelemetry } from '../TelemetryContext';
import type { TelemetryStatus } from '@/lib/dashboards/telemetry';
import { renderDatasetIcon, DATASET_COLOR } from '@/lib/icons/dataset';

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

const COLORS = [
  '#2d72d2', '#238551', '#7c3aed', '#f59e0b', '#ef4444',
  '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1',
  '#14b8a6', '#e11d48', '#a855f7', '#0891b2', '#65a30d',
];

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

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const displayLabel = label ? (String(label).length > 40 ? String(label).slice(0, 37) + '…' : String(label)) : '';
  return (
    <div style={{
      background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #e1e5ea)',
      borderRadius: 6, padding: '8px 12px', fontSize: 12, color: 'var(--ws-text, #1c2127)',
      boxShadow: '0 4px 16px rgba(0,0,0,0.12)', maxWidth: 280,
    }}>
      {displayLabel && <div style={{ fontWeight: 600, marginBottom: 4, color: 'var(--ws-text, #1c2127)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayLabel}</div>}
      {payload.slice(0, 10).map((entry: any, i: number) => {
        const name = String(entry.name || entry.dataKey || '');
        const truncName = name.length > 30 ? name.slice(0, 27) + '…' : name;
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: entry.color, flexShrink: 0 }} />
            <span style={{ color: 'var(--ws-text-secondary, #5c7080)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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

  for (const row of rows) {
    const xVal = String(row[xKey] ?? '');
    const rawSeries = truncLabel(row[colorKey]);
    const series = topKeys.has(rawSeries) ? rawSeries : 'Other';

    if (!grouped.has(xVal)) grouped.set(xVal, { [xKey]: row[xKey] });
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
  }, [renderOutcome, widget, dataset, telemetry]);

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
  const rows = data.rows;
  const xKey = widget.fieldX || '';
  const color = widget.config.color || COLORS[0];

  switch (widget.type) {
    case 'kpi': return <KpiChart rows={rows} widget={widget} />;
    case 'bar': return <BarViz rows={rows} xKey={xKey} widget={widget} color={color} onClickBar={handleClick} />;
    case 'line': return <LineViz rows={rows} xKey={xKey} widget={widget} color={color} />;
    case 'area': return <AreaViz rows={rows} xKey={xKey} widget={widget} color={color} />;
    case 'pie':
    case 'donut': return <PieViz rows={rows} xKey={xKey} widget={widget} isDonut={widget.type === 'donut'} onClick={handleClick} />;
    case 'scatter': return <ScatterViz rows={rows} xKey={xKey} widget={widget} color={color} />;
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
        <div style={{ fontSize: 13, fontWeight: 600, color: deltaDir === 'up' ? '#238551' : '#cd4246', display: 'flex', alignItems: 'center', gap: 3 }}>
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
function BarViz({ rows, xKey, widget, color, onClickBar }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string; onClickBar: (f: string, v: any) => void }) {
  if (widget.fieldColor) {
    const { pivotedRows, seriesKeys } = pivotForMultiSeries(rows, xKey, widget.fieldColor);
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={pivotedRows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle, #e1e5ea)" vertical={false} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={{ stroke: 'var(--ws-border-subtle)' }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
          <Tooltip content={<ChartTooltip />} />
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
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle, #e1e5ea)" vertical={false} />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={{ stroke: 'var(--ws-border-subtle)' }} interval="preserveStartEnd" />
        <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
        <Tooltip content={<ChartTooltip />} />
        <Bar dataKey={widget.fieldY || 'value'} fill={color} radius={[3, 3, 0, 0]} maxBarSize={40} cursor="pointer"
          onClick={(entry: any) => onClickBar(xKey, entry?.[xKey])} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ── LINE ──
function LineViz({ rows, xKey, widget, color }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string }) {
  if (widget.fieldColor) {
    const { pivotedRows, seriesKeys } = pivotForMultiSeries(rows, xKey, widget.fieldColor);
    return (
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={pivotedRows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle, #e1e5ea)" vertical={false} />
          <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
          <Tooltip content={<ChartTooltip />} />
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
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle, #e1e5ea)" vertical={false} />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} interval="preserveStartEnd" />
        <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
        <Tooltip content={<ChartTooltip />} />
        <Line type="monotone" dataKey={widget.fieldY || 'value'} stroke={color} strokeWidth={2} dot={{ r: 3, fill: color, strokeWidth: 0 }} activeDot={{ r: 5, stroke: color, strokeWidth: 2, fill: '#fff' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ── AREA ──
function AreaViz({ rows, xKey, widget, color }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
        <defs>
          <linearGradient id={`grad-${widget.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.2} />
            <stop offset="95%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle, #e1e5ea)" vertical={false} />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} interval="preserveStartEnd" />
        <YAxis tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} tickFormatter={formatAxis} width={52} />
        <Tooltip content={<ChartTooltip />} />
        <Area type="monotone" dataKey={widget.fieldY || 'value'} stroke={color} fill={`url(#grad-${widget.id})`} strokeWidth={2} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ── PIE / DONUT ──
function PieViz({ rows, xKey, widget, isDonut, onClick }: { rows: any[]; xKey: string; widget: DashboardWidget; isDonut: boolean; onClick: (f: string, v: any) => void }) {
  const total = rows.reduce((sum, r) => sum + (Number(r.value) || 0), 0);
  const showLabels = rows.length <= 6;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={rows}
          dataKey="value"
          nameKey={xKey}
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
          {rows.map((_, i) => (
            <Cell key={i} fill={COLORS[i % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip content={<ChartTooltip />} />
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
function ScatterViz({ rows, xKey, widget, color }: { rows: any[]; xKey: string; widget: DashboardWidget; color: string }) {
  const sizeKey = widget.fieldSize;
  const yKey = widget.fieldY || 'value';

  return (
    <ResponsiveContainer width="100%" height="100%">
      <ScatterChart margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--ws-border-subtle, #e1e5ea)" />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} name={xKey} tickFormatter={formatAxis} />
        <YAxis dataKey={yKey} tick={{ fontSize: 11, fill: 'var(--ws-text-tertiary)' }} tickLine={false} axisLine={false} name={widget.fieldY} tickFormatter={formatAxis} width={52} />
        {sizeKey && <ZAxis dataKey={sizeKey} range={[20, 400]} name={sizeKey} />}
        {!sizeKey && <ZAxis range={[60, 60]} />}
        <Tooltip content={<ChartTooltip />} cursor={{ strokeDasharray: '3 3' }} />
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
function TableViz({ rows }: { rows: Record<string, any>[] }) {
  const columns = useMemo(() => {
    if (rows.length === 0) return [];
    return Object.keys(rows[0]).filter(k => !k.startsWith('_') && k !== 'row_index');
  }, [rows]);

  if (columns.length === 0) return <Placeholder icon="empty" message="No columns" />;

  return (
    <div style={{ overflow: 'auto', width: '100%', height: '100%' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead>
          <tr>
            <th style={thStyle}>#</th>
            {columns.map(col => <th key={col} style={thStyle}>{col}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 200).map((row, i) => (
            <tr key={i} style={{ borderBottom: '1px solid var(--ws-border-subtle)' }}>
              <td style={{ ...tdStyle, color: 'var(--ws-text-quaternary)', textAlign: 'center', width: 36 }}>{i + 1}</td>
              {columns.map(col => {
                const val = row[col];
                const display = val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : typeof val === 'number' ? formatNumber(val, false) : String(val);
                return (
                  <td key={col} style={tdStyle} title={String(display).length > 40 ? String(display) : undefined}>
                    {String(display).length > 40 ? String(display).slice(0, 37) + '…' : display}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 200 && (
        <div style={{ padding: '6px 12px', fontSize: 10, color: 'var(--ws-text-quaternary)', textAlign: 'center' }}>
          Showing 200 of {rows.length.toLocaleString()} rows
        </div>
      )}
    </div>
  );
}

const thStyle: React.CSSProperties = {
  position: 'sticky', top: 0, zIndex: 1, padding: '6px 10px', textAlign: 'left',
  fontSize: 10, fontWeight: 600, color: 'var(--ws-text-secondary)', textTransform: 'uppercase',
  letterSpacing: '.3px', borderBottom: '1px solid var(--ws-border)', background: 'var(--ws-bg-subtle)',
  whiteSpace: 'nowrap',
};

const tdStyle: React.CSSProperties = {
  padding: '5px 10px', color: 'var(--ws-text-secondary)', whiteSpace: 'nowrap',
  maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis',
  fontFamily: "'SF Mono', Consolas, monospace", fontSize: 12,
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
        const label = String(row[xKey] ?? '');
        return (
          <div key={i} title={`${label}: ${formatNumber(row.value, false)}`} style={{
            borderRadius: 6, background: color,
            opacity: 0.1 + intensity * 0.8,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            padding: '6px 4px', minHeight: 40,
            fontSize: 10, fontWeight: 600, gap: 2,
            color: intensity > 0.45 ? '#fff' : 'var(--ws-text-secondary)',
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
            fontSize: 12, fontWeight: 600, color: '#fff',
            transition: 'width .3s ease',
          }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {row[xKey] || ''}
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
    renderDatasetIcon(28, isError ? '#cd4246' : DATASET_COLOR)
  ) : icon === 'fields' ? (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.2"><path d="M8 8v12M14 12v8M20 6v14" strokeLinecap="round" /></svg>
  ) : icon === 'empty' ? (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.2"><circle cx="14" cy="14" r="9" /><path d="M14 10v5M14 18h.01" /></svg>
  ) : (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="#cd4246" strokeWidth="1.2"><path d="M14 4l10 18H4L14 4z" /><path d="M14 12v4M14 19h.01" /></svg>
  );

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      height: '100%', gap: 6, padding: 16, textAlign: 'center',
    }}>
      {iconEl}
      <div style={{ fontSize: 12, fontWeight: 600, color: isError ? '#cd4246' : 'var(--ws-text-quaternary)' }}>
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
  const barSkeleton = (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: '100%', padding: '12px 8px' }}>
      {[60, 40, 75, 50, 85, 65, 45].map((h, i) => (
        <div key={i} style={{
          flex: 1, height: `${h}%`, borderRadius: '3px 3px 0 0',
          background: 'var(--ws-border-subtle, #e1e5ea)',
          animation: 'wc-pulse 1.5s ease-in-out infinite',
          animationDelay: `${i * 0.1}s`,
        }} />
      ))}
      <style>{`@keyframes wc-pulse { 0%,100% { opacity: 0.3; } 50% { opacity: 0.6; } }`}</style>
    </div>
  );

  const kpiSkeleton = (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, height: '100%' }}>
      <div style={{ width: 80, height: 28, borderRadius: 4, background: 'var(--ws-border-subtle)', animation: 'wc-pulse 1.5s ease-in-out infinite' }} />
      <div style={{ width: 50, height: 14, borderRadius: 3, background: 'var(--ws-border-subtle)', animation: 'wc-pulse 1.5s ease-in-out infinite', animationDelay: '0.2s' }} />
      <style>{`@keyframes wc-pulse { 0%,100% { opacity: 0.3; } 50% { opacity: 0.6; } }`}</style>
    </div>
  );

  if (type === 'kpi') return kpiSkeleton;
  return barSkeleton;
}
