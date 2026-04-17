// components/workspace/tabs/twin/folders/utils/ChartRenderer.tsx
// ═══════════════════════════════════════════════════════════════════
// Chart Visualization Renderer — v2.0
// ═══════════════════════════════════════════════════════════════════
//
// v2.0: Advanced chart types for Databricks-grade analytics.
//   NEW:  bubble, heatmap, histogram, dual_axis, waterfall, box
//   UPG:  stacked_area (multi-series), composed (dual-axis support)
//
// v1.0: bar, horizontal_bar, stacked_bar, grouped_bar, line, area,
//       scatter, pie, donut, radar, composed.
//
// Used by CiroChat (inline in messages) and TwinKnowledgeView
// (in knowledge sections). Accepts CSS module styles as a prop.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useMemo, useCallback } from 'react';
import {
  BarChart, Bar,
  LineChart, Line,
  AreaChart, Area,
  ScatterChart, Scatter, ZAxis,
  PieChart, Pie, Cell,
  RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  ComposedChart, ErrorBar, ReferenceLine,
} from 'recharts';

// ─── Chart Spec Types ────────────────────────────────────────────────

export type ChartType =
  // v1.0
  | 'bar' | 'horizontal_bar' | 'stacked_bar' | 'grouped_bar'
  | 'line' | 'area' | 'scatter'
  | 'pie' | 'donut'
  | 'radar' | 'composed'
  // v2.0
  | 'bubble'
  | 'heatmap'
  | 'histogram'
  | 'dual_axis'
  | 'waterfall'
  | 'box'
  | 'stacked_area';

export interface ChartSeries {
  key: string;
  label?: string;
  color?: string;
  type?: 'bar' | 'line' | 'area';
  /** For dual_axis: which Y axis this series binds to */
  yAxisId?: 'left' | 'right';
}

export interface ChartSpec {
  type: ChartType;
  title?: string;
  subtitle?: string;
  xAxis?: { key: string; label?: string };
  yAxis?: { key?: string; label?: string };
  series: ChartSeries[];
  data: Record<string, unknown>[];
  config?: {
    height?: number;
    stacked?: boolean;
    showGrid?: boolean;
    showLegend?: boolean;
    showTooltip?: boolean;
    colorScheme?: string | string[];
  };
  /** Bubble chart: Z-axis controls dot size */
  zAxis?: { key: string; label?: string; range?: [number, number] };
  /** Bubble/scatter: color gradient mapped to a data field */
  colorAxis?: { key: string; label?: string; gradient?: [string, string] };
  /** Heatmap: category labels for rows/cols + color range */
  heatmap?: {
    xCategories?: string[];
    yCategories?: string[];
    valueKey?: string;
    colorRange?: [string, string];
  };
  /** Histogram: binning config */
  histogram?: { binCount?: number; binWidth?: number };
  /** Dual axis: right Y-axis label */
  yAxisRight?: { label?: string };
  /** Waterfall: appearance config */
  waterfall?: {
    positiveColor?: string;
    negativeColor?: string;
    totalColor?: string;
    showTotal?: boolean;
  };
  /** Box plot: keys for statistical values */
  boxPlot?: {
    minKey?: string;
    q1Key?: string;
    medianKey?: string;
    q3Key?: string;
    maxKey?: string;
  };
}

// ─── CSS Module styles interface ─────────────────────────────────────

interface ChartStyles {
  chartBlock?: string;
  chartHeader?: string;
  chartTitle?: string;
  chartSubtitle?: string;
  chartCanvas?: string;
  chartTableWrap?: string;
  chartTableToggle?: string;
  chartTableScroll?: string;
  chartDataTable?: string;
  [key: string]: string | undefined;
}

// ─── Color Palettes ──────────────────────────────────────────────────

const PALETTES: Record<string, string[]> = {
  default:  ['#4B83F0', '#34D399', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#06B6D4', '#F97316'],
  cool:     ['#3B82F6', '#6366F1', '#8B5CF6', '#A78BFA', '#C4B5FD', '#818CF8', '#60A5FA', '#93C5FD'],
  warm:     ['#F59E0B', '#F97316', '#EF4444', '#EC4899', '#F43F5E', '#E11D48', '#FB923C', '#FBBF24'],
  mono:     ['#4B83F0', '#6B9CF0', '#8BB5F5', '#ABCEFA', '#CBE2FF', '#3B6FD4', '#2B5BB8', '#1B479C'],
  teal:     ['#0D9488', '#14B8A6', '#2DD4BF', '#5EEAD4', '#99F6E4', '#0F766E', '#115E59', '#134E4A'],
  spectrum: ['#3B82F6', '#22D3EE', '#34D399', '#A3E635', '#FACC15', '#FB923C', '#F87171', '#E879F9'],
};

function getColors(spec: ChartSpec): string[] {
  if (spec.config?.colorScheme) {
    if (typeof spec.config.colorScheme === 'string') {
      const p = PALETTES[spec.config.colorScheme];
      if (p) return p;
    }
    if (Array.isArray(spec.config.colorScheme)) return spec.config.colorScheme;
  }
  const sc = spec.series.map(s => s.color).filter(Boolean) as string[];
  if (sc.length === spec.series.length) return sc;
  return PALETTES.default;
}

// ─── Color interpolation for heatmap/bubble ──────────────────────────

function interpolateColor(t: number, from: string, to: string): string {
  const f = hexToRgb(from), tt = hexToRgb(to);
  if (!f || !tt) return from;
  const r = Math.round(f.r + (tt.r - f.r) * t);
  const g = Math.round(f.g + (tt.g - f.g) * t);
  const b = Math.round(f.b + (tt.b - f.b) * t);
  return `rgb(${r},${g},${b})`;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = hex.replace('#', '').match(/.{2}/g);
  if (!m || m.length < 3) return null;
  return { r: parseInt(m[0], 16), g: parseInt(m[1], 16), b: parseInt(m[2], 16) };
}

function normalizeValue(val: number, min: number, max: number): number {
  if (max === min) return 0.5;
  return Math.max(0, Math.min(1, (val - min) / (max - min)));
}

// ─── Shared Recharts Style Tokens ────────────────────────────────────

const tooltipContentStyle: React.CSSProperties = {
  backgroundColor: 'var(--ws-bg-elevated, #1e2028)',
  border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.1))',
  borderRadius: '8px',
  color: 'var(--ws-text, #e2e8f0)',
  fontSize: '12px',
  boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
  padding: '8px 12px',
};
const tooltipLabelStyle: React.CSSProperties = { color: 'var(--ws-text, #f1f5f9)', fontWeight: 600, marginBottom: '4px', fontSize: '12px' };
const tooltipItemStyle: React.CSSProperties = { color: 'var(--ws-text-secondary, #94a3b8)', fontSize: '11.5px', padding: '1px 0' };
const axisTickStyle = { fill: 'var(--ws-text-tertiary, #64748b)', fontSize: 11 };
const axisLineStyle = { stroke: 'var(--ws-border, rgba(255,255,255,0.08))' };
const gridStyle = { strokeDasharray: '3 3', stroke: 'var(--ws-border, rgba(255,255,255,0.06))' };

function axisLabel(text?: string, axis: 'x' | 'y' = 'x') {
  if (!text) return undefined;
  return axis === 'y'
    ? { value: text, angle: -90, position: 'insideLeft' as const, fill: 'var(--ws-text-tertiary, #64748b)', fontSize: 11, dx: -4 }
    : { value: text, position: 'insideBottom' as const, fill: 'var(--ws-text-tertiary, #64748b)', fontSize: 11, offset: -4 };
}

const TOOLTIP_PROPS = { contentStyle: tooltipContentStyle, labelStyle: tooltipLabelStyle, itemStyle: tooltipItemStyle };
const LEGEND_STYLE = { color: 'var(--ws-text-secondary)', fontSize: 12, paddingTop: 8 };
const MARGINS = { top: 8, right: 24, left: 8, bottom: 20 };

function showTooltip(spec: ChartSpec) { return spec.config?.showTooltip !== false; }
function showLegend(spec: ChartSpec, minSeries = 1) { return spec.config?.showLegend !== false && spec.series.length > minSeries; }
function showGrid(spec: ChartSpec) { return spec.config?.showGrid !== false; }
function chartH(spec: ChartSpec) { return spec.config?.height || 320; }

// ═══════════════════════════════════════════════════════════════════
// RENDERERS — v1.0 (bar, line, area, scatter, pie, radar, composed)
// ═══════════════════════════════════════════════════════════════════

function renderBarChart(spec: ChartSpec, colors: string[]) {
  const isHorizontal = spec.type === 'horizontal_bar';
  const isStacked = spec.type === 'stacked_bar' || spec.config?.stacked;

  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <BarChart data={spec.data} layout={isHorizontal ? 'vertical' : 'horizontal'} margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        {isHorizontal ? (
          <>
            <YAxis dataKey={spec.xAxis?.key} type="category" tick={axisTickStyle} axisLine={axisLineStyle} width={100} label={axisLabel(spec.xAxis?.label, 'y')} />
            <XAxis type="number" tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'x')} />
          </>
        ) : (
          <>
            <XAxis dataKey={spec.xAxis?.key} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
            <YAxis tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
          </>
        )}
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} cursor={{ fill: 'var(--ws-bg-elevated, rgba(75,131,240,0.06))' }} />}
        {showLegend(spec) && <Legend wrapperStyle={LEGEND_STYLE} />}
        {spec.series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label || s.key} fill={colors[i % colors.length]}
            stackId={isStacked ? 'stack' : undefined} radius={isStacked ? undefined : [4, 4, 0, 0]} maxBarSize={48} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

function renderLineChart(spec: ChartSpec, colors: string[]) {
  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <LineChart data={spec.data} margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={spec.xAxis?.key} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} />}
        {showLegend(spec) && <Legend wrapperStyle={LEGEND_STYLE} />}
        {spec.series.map((s, i) => (
          <Line key={s.key} dataKey={s.key} name={s.label || s.key} stroke={colors[i % colors.length]}
            strokeWidth={2} dot={{ r: 3, fill: colors[i % colors.length], strokeWidth: 0 }} activeDot={{ r: 5, strokeWidth: 0 }} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

function renderAreaChart(spec: ChartSpec, colors: string[]) {
  const isStacked = spec.type === 'stacked_area' || spec.config?.stacked;
  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <AreaChart data={spec.data} margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={spec.xAxis?.key} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} />}
        {showLegend(spec) && <Legend wrapperStyle={LEGEND_STYLE} />}
        {spec.series.map((s, i) => (
          <Area key={s.key} dataKey={s.key} name={s.label || s.key} stroke={colors[i % colors.length]}
            fill={colors[i % colors.length]} fillOpacity={isStacked ? 0.7 : 0.12} strokeWidth={2}
            stackId={isStacked ? 'stack' : undefined} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

function renderScatterChart(spec: ChartSpec, colors: string[]) {
  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <ScatterChart margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={spec.xAxis?.key} name={spec.xAxis?.label || spec.xAxis?.key} tick={axisTickStyle}
          axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis dataKey={spec.series[0]?.key} name={spec.series[0]?.label || spec.series[0]?.key}
          tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} cursor={{ strokeDasharray: '3 3', stroke: 'var(--ws-text-tertiary)' }} />}
        <Scatter name={spec.series[0]?.label || 'Data'} data={spec.data} fill={colors[0]} fillOpacity={0.55} />
      </ScatterChart>
    </ResponsiveContainer>
  );
}

function renderPieChart(spec: ChartSpec, colors: string[]) {
  const isDonut = spec.type === 'donut';
  const nameKey = spec.xAxis?.key || 'name';
  const valueKey = spec.series[0]?.key || 'value';
  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <PieChart>
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} />}
        {spec.config?.showLegend !== false && <Legend wrapperStyle={{ color: 'var(--ws-text-secondary)', fontSize: 12 }} />}
        <Pie data={spec.data} nameKey={nameKey} dataKey={valueKey} cx="50%" cy="50%"
          innerRadius={isDonut ? '50%' : 0} outerRadius="75%" paddingAngle={2}
          stroke="rgba(0,0,0,0.15)" strokeWidth={1}
          label={({ name, percent }: { name: string; percent: number }) => `${name}: ${(percent * 100).toFixed(0)}%`}
          labelLine={{ stroke: 'var(--ws-text-tertiary, #64748b)' }}>
          {spec.data.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} />)}
        </Pie>
      </PieChart>
    </ResponsiveContainer>
  );
}

function renderRadarChart(spec: ChartSpec, colors: string[]) {
  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <RadarChart data={spec.data} cx="50%" cy="50%" outerRadius="70%">
        <PolarGrid stroke="var(--ws-border, rgba(255,255,255,0.08))" />
        <PolarAngleAxis dataKey={spec.xAxis?.key || 'subject'} tick={{ fill: 'var(--ws-text-secondary, #94a3b8)', fontSize: 11 }} />
        <PolarRadiusAxis tick={{ fill: 'var(--ws-text-tertiary, #64748b)', fontSize: 10 }} />
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} />}
        {spec.series.map((s, i) => (
          <Radar key={s.key} dataKey={s.key} name={s.label || s.key} stroke={colors[i % colors.length]}
            fill={colors[i % colors.length]} fillOpacity={0.15} strokeWidth={2} />
        ))}
        {showLegend(spec) && <Legend wrapperStyle={{ color: 'var(--ws-text-secondary)', fontSize: 12 }} />}
      </RadarChart>
    </ResponsiveContainer>
  );
}

function renderComposedChart(spec: ChartSpec, colors: string[]) {
  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <ComposedChart data={spec.data} margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={spec.xAxis?.key} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} />}
        {showLegend(spec, 0) && <Legend wrapperStyle={LEGEND_STYLE} />}
        {spec.series.map((s, i) => {
          const color = colors[i % colors.length];
          switch (s.type) {
            case 'line':  return <Line key={s.key} dataKey={s.key} name={s.label || s.key} stroke={color} strokeWidth={2} dot={{ r: 3, strokeWidth: 0 }} />;
            case 'area':  return <Area key={s.key} dataKey={s.key} name={s.label || s.key} stroke={color} fill={color} fillOpacity={0.12} />;
            case 'bar': default: return <Bar key={s.key} dataKey={s.key} name={s.label || s.key} fill={color} radius={[4, 4, 0, 0]} maxBarSize={48} />;
          }
        })}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// ═══════════════════════════════════════════════════════════════════
// RENDERERS — v2.0 (bubble, heatmap, histogram, dual_axis, waterfall, box)
// ═══════════════════════════════════════════════════════════════════

// ─── BUBBLE CHART ────────────────────────────────────────────────
// ScatterChart with ZAxis for size + optional color gradient per point.
// Like Databricks' bubble visualization: x, y, size, and color dimensions.

function renderBubbleChart(spec: ChartSpec, colors: string[]) {
  const xKey = spec.xAxis?.key || 'x';
  const yKey = spec.series[0]?.key || 'y';
  const zKey = spec.zAxis?.key || 'z';
  const colorKey = spec.colorAxis?.key;
  const zRange = spec.zAxis?.range || [40, 400];
  const gradientFrom = spec.colorAxis?.gradient?.[0] || '#EF4444';
  const gradientTo = spec.colorAxis?.gradient?.[1] || '#3B82F6';

  // Compute color normalization range
  let colorMin = 0, colorMax = 1;
  if (colorKey) {
    const vals = spec.data.map(d => Number(d[colorKey]) || 0);
    colorMin = Math.min(...vals);
    colorMax = Math.max(...vals);
  }

  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <ScatterChart margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={xKey} name={spec.xAxis?.label || xKey} tick={axisTickStyle} axisLine={axisLineStyle}
          label={axisLabel(spec.xAxis?.label, 'x')} type="number" />
        <YAxis dataKey={yKey} name={spec.series[0]?.label || yKey} tick={axisTickStyle} axisLine={axisLineStyle}
          label={axisLabel(spec.yAxis?.label, 'y')} type="number" />
        <ZAxis dataKey={zKey} range={zRange} name={spec.zAxis?.label || zKey} />
        {showTooltip(spec) && (
          <Tooltip {...TOOLTIP_PROPS}
            cursor={{ strokeDasharray: '3 3', stroke: 'var(--ws-text-tertiary)' }}
            content={({ payload }) => {
              if (!payload?.length) return null;
              const d = payload[0]?.payload;
              if (!d) return null;
              return (
                <div style={tooltipContentStyle}>
                  {spec.xAxis?.label && <div style={tooltipLabelStyle}>{String(d[xKey])}</div>}
                  <div style={tooltipItemStyle}>{spec.series[0]?.label || yKey}: {String(d[yKey])}</div>
                  <div style={tooltipItemStyle}>{spec.zAxis?.label || zKey}: {String(d[zKey])}</div>
                  {colorKey && <div style={tooltipItemStyle}>{spec.colorAxis?.label || colorKey}: {String(d[colorKey])}</div>}
                </div>
              );
            }}
          />
        )}
        {showLegend(spec, 0) && colorKey && (
          <Legend wrapperStyle={LEGEND_STYLE} content={() => (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'center', paddingTop: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)' }}>{spec.colorAxis?.label || colorKey}</span>
              <span style={{ fontSize: 10, color: gradientFrom }}>{colorMin.toLocaleString()}</span>
              <div style={{ width: 60, height: 8, borderRadius: 4, background: `linear-gradient(to right, ${gradientFrom}, ${gradientTo})` }} />
              <span style={{ fontSize: 10, color: gradientTo }}>{colorMax.toLocaleString()}</span>
            </div>
          )} />
        )}
        <Scatter name={spec.series[0]?.label || 'Data'} data={spec.data} fillOpacity={0.75}>
          {spec.data.map((d, i) => {
            let fill = colors[0];
            if (colorKey) {
              const t = normalizeValue(Number(d[colorKey]) || 0, colorMin, colorMax);
              fill = interpolateColor(t, gradientFrom, gradientTo);
            }
            return <Cell key={i} fill={fill} />;
          })}
        </Scatter>
      </ScatterChart>
    </ResponsiveContainer>
  );
}

// ─── HEATMAP ─────────────────────────────────────────────────────
// CSS grid with color-interpolated cells. Not a Recharts chart —
// custom rendering for cohort tables, correlation matrices, etc.

function renderHeatmap(spec: ChartSpec) {
  const hm = spec.heatmap;
  const valueKey = hm?.valueKey || spec.series[0]?.key || 'value';
  const colorFrom = hm?.colorRange?.[0] || '#1e293b';
  const colorTo = hm?.colorRange?.[1] || '#3B82F6';

  // Infer categories from data if not explicit
  const xCats = hm?.xCategories || [...new Set(spec.data.map(d => String(d[spec.xAxis?.key || 'x'])))];
  const yCats = hm?.yCategories || [...new Set(spec.data.map(d => String(d[spec.series[0]?.key === valueKey ? 'y' : (spec.yAxis?.key || 'y')])))];

  // Build lookup
  const lookup = new Map<string, number>();
  let vMin = Infinity, vMax = -Infinity;
  for (const d of spec.data) {
    const x = String(d[spec.xAxis?.key || 'x']);
    const yField = spec.series[0]?.key === valueKey ? 'y' : (spec.yAxis?.key || 'y');
    const y = String(d[yField]);
    const v = Number(d[valueKey]) || 0;
    lookup.set(`${y}::${x}`, v);
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  if (vMin === Infinity) { vMin = 0; vMax = 1; }

  const cellSize = Math.max(36, Math.min(64, 400 / Math.max(xCats.length, 1)));

  return (
    <div style={{ overflowX: 'auto', padding: '4px 0' }}>
      {/* Column headers */}
      <div style={{ display: 'grid', gridTemplateColumns: `100px repeat(${xCats.length}, ${cellSize}px)`, gap: 1 }}>
        <div style={{ fontSize: 10, color: 'var(--ws-text-tertiary)', padding: '4px 8px', fontWeight: 600 }}>
          {spec.yAxis?.label || ''}
        </div>
        {xCats.map(x => (
          <div key={x} style={{ fontSize: 10, color: 'var(--ws-text-tertiary)', textAlign: 'center', padding: '4px 2px', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {x}
          </div>
        ))}
      </div>
      {/* Rows */}
      {yCats.map(y => (
        <div key={y} style={{ display: 'grid', gridTemplateColumns: `100px repeat(${xCats.length}, ${cellSize}px)`, gap: 1 }}>
          <div style={{ fontSize: 11, color: 'var(--ws-text-secondary)', padding: '6px 8px', display: 'flex', alignItems: 'center', fontWeight: 500 }}>
            {y}
          </div>
          {xCats.map(x => {
            const v = lookup.get(`${y}::${x}`);
            const hasValue = v !== undefined;
            const t = hasValue ? normalizeValue(v, vMin, vMax) : 0;
            const bg = hasValue ? interpolateColor(t, colorFrom, colorTo) : 'var(--ws-bg-subtle, #1a1d23)';
            const textColor = hasValue && t > 0.5 ? '#fff' : 'var(--ws-text-secondary)';
            return (
              <div key={x} title={hasValue ? `${y}, ${x}: ${v}` : ''} style={{
                backgroundColor: bg, color: textColor,
                padding: '6px 4px', textAlign: 'center', fontSize: 11.5,
                borderRadius: 3, fontVariantNumeric: 'tabular-nums',
                minHeight: cellSize * 0.7,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                opacity: hasValue ? 1 : 0.2,
                transition: 'background-color 0.15s',
              }}>
                {hasValue ? (v! % 1 === 0 ? v!.toLocaleString() : v!.toFixed(2)) : ''}
              </div>
            );
          })}
        </div>
      ))}
      {/* Color legend */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, paddingLeft: 100 }}>
        <span style={{ fontSize: 10, color: 'var(--ws-text-tertiary)' }}>{vMin % 1 === 0 ? vMin : vMin.toFixed(2)}</span>
        <div style={{ width: 80, height: 8, borderRadius: 4, background: `linear-gradient(to right, ${colorFrom}, ${colorTo})` }} />
        <span style={{ fontSize: 10, color: 'var(--ws-text-tertiary)' }}>{vMax % 1 === 0 ? vMax : vMax.toFixed(2)}</span>
        {spec.series[0]?.label && <span style={{ fontSize: 10, color: 'var(--ws-text-tertiary)', marginLeft: 4 }}>{spec.series[0].label}</span>}
      </div>
    </div>
  );
}

// ─── HISTOGRAM ───────────────────────────────────────────────────
// BarChart with zero gap between bars. Data can be pre-binned or
// auto-binned from raw values.

function renderHistogram(spec: ChartSpec, colors: string[]) {
  const valueKey = spec.series[0]?.key || 'count';
  const binKey = spec.xAxis?.key || 'bin';
  let data = spec.data;

  // Auto-bin if data doesn't look pre-binned (has raw values instead of counts)
  if (spec.histogram?.binCount && data.length > 0 && data[0][valueKey] === undefined) {
    const rawKey = spec.xAxis?.key || Object.keys(data[0])[0];
    const vals = data.map(d => Number(d[rawKey]) || 0).sort((a, b) => a - b);
    const bins = spec.histogram.binCount || 10;
    const min = vals[0], max = vals[vals.length - 1];
    const width = spec.histogram.binWidth || (max - min) / bins;
    const binned: Record<string, unknown>[] = [];
    for (let i = 0; i < bins; i++) {
      const lo = min + i * width;
      const hi = lo + width;
      const count = vals.filter(v => v >= lo && (i === bins - 1 ? v <= hi : v < hi)).length;
      binned.push({ [binKey]: i === bins - 1 ? `${lo.toFixed(0)}–${hi.toFixed(0)}` : `${lo.toFixed(0)}–${hi.toFixed(0)}`, [valueKey]: count });
    }
    data = binned;
  }

  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <BarChart data={data} margin={MARGINS} barCategoryGap={0} barGap={0}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={binKey} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label || 'Count', 'y')} />
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} />}
        <Bar dataKey={valueKey} name={spec.series[0]?.label || 'Count'} fill={colors[0]} radius={[2, 2, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ─── DUAL-AXIS COMBO CHART ───────────────────────────────────────
// ComposedChart with two independent Y-axes. Series specify yAxisId.

function renderDualAxisChart(spec: ChartSpec, colors: string[]) {
  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <ComposedChart data={spec.data} margin={{ ...MARGINS, right: 40 }}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={spec.xAxis?.key} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis yAxisId="left" tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
        <YAxis yAxisId="right" orientation="right" tick={axisTickStyle} axisLine={axisLineStyle}
          label={spec.yAxisRight?.label ? { value: spec.yAxisRight.label, angle: 90, position: 'insideRight' as const, fill: 'var(--ws-text-tertiary, #64748b)', fontSize: 11, dx: 12 } : undefined} />
        {showTooltip(spec) && <Tooltip {...TOOLTIP_PROPS} />}
        <Legend wrapperStyle={LEGEND_STYLE} />
        {spec.series.map((s, i) => {
          const color = colors[i % colors.length];
          const yId = s.yAxisId || (i === 0 ? 'left' : 'right');
          switch (s.type) {
            case 'line':
              return <Line key={s.key} yAxisId={yId} dataKey={s.key} name={s.label || s.key} stroke={color}
                strokeWidth={2.5} dot={{ r: 3, strokeWidth: 0, fill: color }} activeDot={{ r: 5 }} />;
            case 'area':
              return <Area key={s.key} yAxisId={yId} dataKey={s.key} name={s.label || s.key} stroke={color}
                fill={color} fillOpacity={0.1} strokeWidth={2} />;
            case 'bar': default:
              return <Bar key={s.key} yAxisId={yId} dataKey={s.key} name={s.label || s.key} fill={color}
                radius={[4, 4, 0, 0]} maxBarSize={48} fillOpacity={0.85} />;
          }
        })}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// ─── WATERFALL CHART ─────────────────────────────────────────────
// Stacked BarChart where each bar has an invisible base + visible delta.
// Used for cascade impact, budget breakdowns, step-by-step changes.

function renderWaterfallChart(spec: ChartSpec, colors: string[]) {
  const valueKey = spec.series[0]?.key || 'value';
  const catKey = spec.xAxis?.key || 'category';
  const posColor = spec.waterfall?.positiveColor || '#34D399';
  const negColor = spec.waterfall?.negativeColor || '#EF4444';
  const totColor = spec.waterfall?.totalColor || '#4B83F0';

  // Compute waterfall data: _base (invisible) + _delta (visible)
  const waterfallData = useMemo(() => {
    let cumulative = 0;
    const items = spec.data.map((d, i) => {
      const val = Number(d[valueKey]) || 0;
      const isTotal = d._isTotal === true || (spec.waterfall?.showTotal && i === spec.data.length - 1);
      const base = isTotal ? 0 : Math.min(cumulative, cumulative + val);
      const delta = isTotal ? cumulative + val : Math.abs(val);
      const color = isTotal ? totColor : val >= 0 ? posColor : negColor;
      if (!isTotal) cumulative += val;
      return { ...d, _base: base, _delta: delta, _color: color, _val: val };
    });
    return items;
  }, [spec.data, valueKey, posColor, negColor, totColor, spec.waterfall?.showTotal]);

  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <BarChart data={waterfallData} margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={catKey} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
        {showTooltip(spec) && (
          <Tooltip {...TOOLTIP_PROPS} content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload;
            if (!d) return null;
            return (
              <div style={tooltipContentStyle}>
                <div style={tooltipLabelStyle}>{String(d[catKey])}</div>
                <div style={{ ...tooltipItemStyle, color: d._color }}>{d._val >= 0 ? '+' : ''}{Number(d._val).toLocaleString()}</div>
              </div>
            );
          }} />
        )}
        <ReferenceLine y={0} stroke="var(--ws-border, rgba(255,255,255,0.1))" />
        {/* Invisible base */}
        <Bar dataKey="_base" stackId="waterfall" fill="transparent" maxBarSize={48} />
        {/* Visible delta */}
        <Bar dataKey="_delta" stackId="waterfall" maxBarSize={48} radius={[3, 3, 0, 0]}>
          {waterfallData.map((d, i) => <Cell key={i} fill={d._color as string} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// ─── BOX PLOT ────────────────────────────────────────────────────
// Custom rendering via ComposedChart: bars for IQR + error bars for whiskers + dots for median.

function renderBoxChart(spec: ChartSpec, colors: string[]) {
  const bp = spec.boxPlot || {};
  const catKey = spec.xAxis?.key || 'category';
  const minK = bp.minKey || 'min';
  const q1K = bp.q1Key || 'q1';
  const medK = bp.medianKey || 'median';
  const q3K = bp.q3Key || 'q3';
  const maxK = bp.maxKey || 'max';

  // Build box data: each row becomes a bar from q1 to q3 with error bars
  const boxData = useMemo(() => {
    return spec.data.map(d => ({
      ...d,
      _iqrBase: Number(d[q1K]) || 0,
      _iqrHeight: (Number(d[q3K]) || 0) - (Number(d[q1K]) || 0),
      _median: Number(d[medK]) || 0,
      _whiskerLow: (Number(d[q1K]) || 0) - (Number(d[minK]) || 0),
      _whiskerHigh: (Number(d[maxK]) || 0) - (Number(d[q3K]) || 0),
    }));
  }, [spec.data, minK, q1K, medK, q3K, maxK]);

  return (
    <ResponsiveContainer width="100%" height={chartH(spec)}>
      <ComposedChart data={boxData} margin={MARGINS}>
        {showGrid(spec) && <CartesianGrid {...gridStyle} />}
        <XAxis dataKey={catKey} tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.xAxis?.label, 'x')} />
        <YAxis tick={axisTickStyle} axisLine={axisLineStyle} label={axisLabel(spec.yAxis?.label, 'y')} />
        {showTooltip(spec) && (
          <Tooltip {...TOOLTIP_PROPS} content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload;
            if (!d) return null;
            return (
              <div style={tooltipContentStyle}>
                <div style={tooltipLabelStyle}>{String(d[catKey])}</div>
                <div style={tooltipItemStyle}>Max: {Number(d[maxK]).toLocaleString()}</div>
                <div style={tooltipItemStyle}>Q3: {Number(d[q3K]).toLocaleString()}</div>
                <div style={{ ...tooltipItemStyle, fontWeight: 600 }}>Median: {Number(d[medK]).toLocaleString()}</div>
                <div style={tooltipItemStyle}>Q1: {Number(d[q1K]).toLocaleString()}</div>
                <div style={tooltipItemStyle}>Min: {Number(d[minK]).toLocaleString()}</div>
              </div>
            );
          }} />
        )}
        {/* Invisible base up to Q1 */}
        <Bar dataKey="_iqrBase" stackId="box" fill="transparent" maxBarSize={40} />
        {/* IQR box from Q1 to Q3 */}
        <Bar dataKey="_iqrHeight" stackId="box" fill={colors[0]} fillOpacity={0.6}
          stroke={colors[0]} strokeWidth={1} maxBarSize={40} radius={[2, 2, 2, 2]}>
          {/* Whiskers as error bars on the IQR */}
          <ErrorBar dataKey="_whiskerHigh" direction="y" width={12} stroke={colors[0]} strokeWidth={1.5} />
        </Bar>
        {/* Median line as scatter dots */}
        <Line dataKey="_median" stroke={colors[0]} strokeWidth={0} dot={{ r: 4, fill: '#fff', stroke: colors[0], strokeWidth: 2 }} name="Median" />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// ═══════════════════════════════════════════════════════════════════
// DATA TABLE (collapsible, under chart)
// ═══════════════════════════════════════════════════════════════════

function DataTable({ spec, s }: { spec: ChartSpec; s: ChartStyles }) {
  const columns = useMemo(() => {
    const cols: { key: string; label: string }[] = [];
    if (spec.xAxis?.key) cols.push({ key: spec.xAxis.key, label: spec.xAxis.label || spec.xAxis.key });
    spec.series.forEach(sr => cols.push({ key: sr.key, label: sr.label || sr.key }));
    if (spec.zAxis?.key) cols.push({ key: spec.zAxis.key, label: spec.zAxis.label || spec.zAxis.key });
    if (spec.colorAxis?.key) cols.push({ key: spec.colorAxis.key, label: spec.colorAxis.label || spec.colorAxis.key });
    return cols;
  }, [spec]);

  if (!spec.data?.length) return null;

  return (
    <div className={s.chartTableWrap || ''}>
      <details>
        <summary className={s.chartTableToggle || ''}>{spec.data.length} rows · Show data</summary>
        <div className={s.chartTableScroll || ''}>
          <table className={s.chartDataTable || ''}>
            <thead><tr><th>#</th>{columns.map(col => <th key={col.key}>{col.label}</th>)}</tr></thead>
            <tbody>
              {spec.data.slice(0, 100).map((row, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  {columns.map(col => (
                    <td key={col.key}>
                      {typeof row[col.key] === 'number' ? (row[col.key] as number).toLocaleString() : String(row[col.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════

interface ChartRendererProps {
  spec: ChartSpec;
  showTable?: boolean;
  styles?: ChartStyles;
}

export default function ChartRenderer({ spec, showTable = true, styles = {} }: ChartRendererProps) {
  const s = styles;
  const colors = useMemo(() => getColors(spec), [spec]);

  const chartElement = useMemo(() => {
    switch (spec.type) {
      // v1.0
      case 'bar':
      case 'horizontal_bar':
      case 'stacked_bar':
      case 'grouped_bar':
        return renderBarChart(spec, colors);
      case 'line':
        return renderLineChart(spec, colors);
      case 'area':
        return renderAreaChart(spec, colors);
      case 'stacked_area':
        return renderAreaChart(spec, colors);
      case 'scatter':
        return renderScatterChart(spec, colors);
      case 'pie':
      case 'donut':
        return renderPieChart(spec, colors);
      case 'radar':
        return renderRadarChart(spec, colors);
      case 'composed':
        return renderComposedChart(spec, colors);
      // v2.0
      case 'bubble':
        return renderBubbleChart(spec, colors);
      case 'heatmap':
        return renderHeatmap(spec);
      case 'histogram':
        return renderHistogram(spec, colors);
      case 'dual_axis':
        return renderDualAxisChart(spec, colors);
      case 'waterfall':
        return renderWaterfallChart(spec, colors);
      case 'box':
        return renderBoxChart(spec, colors);
      default:
        return (
          <div style={{ padding: 20, color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
            Unsupported chart type: <code>{spec.type}</code>
          </div>
        );
    }
  }, [spec, colors]);

  return (
    <div className={s.chartBlock || ''}>
      {(spec.title || spec.subtitle) && (
        <div className={s.chartHeader || ''}>
          {spec.title && <h4 className={s.chartTitle || ''}>{spec.title}</h4>}
          {spec.subtitle && <p className={s.chartSubtitle || ''}>{spec.subtitle}</p>}
        </div>
      )}

      <div className={s.chartCanvas || ''}>
        {chartElement}
      </div>

      {showTable && spec.type !== 'heatmap' && spec.data?.length > 0 && (
        <DataTable spec={spec} s={s} />
      )}
    </div>
  );
}

// ─── Utility: parse chart JSON from code block ───────────────────

export function parseChartSpec(raw: string): ChartSpec | null {
  try {
    const parsed = JSON.parse(raw.trim());
    if (!parsed.type || !parsed.data || !Array.isArray(parsed.data)) return null;
    if (!parsed.series || !Array.isArray(parsed.series)) return null;
    return parsed as ChartSpec;
  } catch {
    return null;
  }
}
