// components/workspace/tabs/objectexplorer/chartTypes.ts
// ═══════════════════════════════════════════════════════════════════
// Chart-type engine for the Explore per-property charts (Foundry-style).
//
// The catalog is the union of every viz we can draw; the COMPAT_MATRIX is
// the SSOT that, per data-type compatGroup, declares WHICH chart types a
// property may use and which is the default. The Configure Chart modal's
// "chart type" dropdown is populated ONLY from the property's allowed set —
// that filtering is the whole point: a property never sees a viz that would
// lie about its data (a coordinate has no histogram; an opaque blob has no
// distribution; a high-cardinality string has no readable pie).
// ═══════════════════════════════════════════════════════════════════

import { getCompatGroup } from '@/lib/types/base-types';

export type ChartTypeId =
  | 'histogram' | 'grid_plot' | 'pie' | 'single_stat' | 'stats_table' | 'line' | 'point_map' | 'heatmap';

export interface ChartTypeDef {
  id: ChartTypeId;
  label: string;
  icon: string;        // Blueprint icon name (IconColorPicker BP map)
  dataKind: 'distribution' | 'kpi' | 'timeseries' | 'geo';
}

export const CHART_TYPES: Record<ChartTypeId, ChartTypeDef> = {
  histogram:   { id: 'histogram',   label: 'Histogram',   icon: 'horizontal-bar-chart', dataKind: 'distribution' },
  grid_plot:   { id: 'grid_plot',   label: 'Grid plot',   icon: 'heat-grid',            dataKind: 'distribution' },
  pie:         { id: 'pie',         label: 'Pie chart',   icon: 'pie-chart',            dataKind: 'distribution' },
  single_stat: { id: 'single_stat', label: 'Single stat', icon: 'numerical',            dataKind: 'kpi' },
  stats_table: { id: 'stats_table', label: 'Stats table', icon: 'th',                   dataKind: 'kpi' },
  line:        { id: 'line',        label: 'Line chart',  icon: 'timeline-line-chart',  dataKind: 'timeseries' },
  point_map:   { id: 'point_map',   label: 'Point map',   icon: 'map-marker',           dataKind: 'geo' },
  heatmap:     { id: 'heatmap',     label: 'Heat map',    icon: 'heatmap',              dataKind: 'geo' },
};

// Per compatGroup → which chart types are allowed (ordered, default first).
// Keys are the values getCompatGroup() can return.
interface GroupRule { allowed: ChartTypeId[]; default: ChartTypeId }

const COMPAT_MATRIX: Record<string, GroupRule> = {
  // Categorical, unknown cardinality → frequency histogram + dense grid +
  // pie (runtime-gated by distinct count) + the scalar fallback.
  string:    { allowed: ['histogram', 'grid_plot', 'single_stat', 'pie'], default: 'histogram' },
  // Continuous → binned distribution, a stats table (summary statistics), or
  // the scalar. No categories to bar/pie/grid.
  numeric:   { allowed: ['histogram', 'stats_table', 'single_stat'], default: 'histogram' },
  decimal:   { allowed: ['histogram', 'stats_table', 'single_stat'], default: 'histogram' },
  // Two categories (True/False) → readable as bars or a 2-slice pie.
  boolean:   { allowed: ['histogram', 'pie', 'single_stat'], default: 'histogram' },
  // Temporal, intrinsically ordered → time buckets as bars or a trend line.
  date:      { allowed: ['histogram', 'line', 'single_stat'], default: 'histogram' },
  timestamp: { allowed: ['histogram', 'line', 'single_stat'], default: 'histogram' },
  datetime:  { allowed: ['histogram', 'line', 'single_stat'], default: 'histogram' },
  // Coordinates → only spatial renderings; the type is locked to the map
  // family (a 1-D distribution / stat of lat-lng is meaningless).
  geo:       { allowed: ['point_map', 'heatmap'], default: 'point_map' },
  // Opaque blobs → nothing aggregatable without parsing; count only.
  json:      { allowed: ['single_stat'], default: 'single_stat' },
  array:     { allowed: ['single_stat'], default: 'single_stat' },
  binary:    { allowed: ['single_stat'], default: 'single_stat' },
  // Conservative fallback.
  unknown:   { allowed: ['histogram', 'single_stat'], default: 'histogram' },
};

// Above this distinct count a pie becomes unreadable (slice explosion), so we
// drop pie/donut from a string property's options and lean on grid + bar.
export const PIE_MAX_DISTINCT = 8;

export function groupOf(dataType: string): string {
  const g = getCompatGroup(dataType);
  return g in COMPAT_MATRIX ? g : 'unknown';
}

export function chartTypesForType(dataType: string): GroupRule {
  return COMPAT_MATRIX[groupOf(dataType)] ?? COMPAT_MATRIX.unknown;
}

// Live refinement: the data type alone can't tell a low- from a high-cardinality
// string, so the pie option is gated by the actual distinct count of the sample.
export function allowedChartTypes(dataType: string, distinct?: number): ChartTypeId[] {
  const { allowed } = chartTypesForType(dataType);
  if (typeof distinct === 'number' && distinct > PIE_MAX_DISTINCT) {
    return allowed.filter(id => id !== 'pie');
  }
  return allowed;
}

// ── Measures ("Display as") ───────────────────────────────────────────
export type DisplayAs = 'COUNT' | 'COUNT_DISTINCT' | 'SUM' | 'AVG' | 'MIN' | 'MAX';

export const DISPLAY_AS_LABEL: Record<DisplayAs, string> = {
  COUNT: 'Count', COUNT_DISTINCT: 'Count distinct',
  SUM: 'Sum', AVG: 'Average', MIN: 'Min', MAX: 'Max',
};

export function displayAsOptions(chartType: ChartTypeId, dataType: string): DisplayAs[] {
  const group = groupOf(dataType);
  if (chartType === 'single_stat') {
    if (group === 'numeric' || group === 'decimal') return ['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'];
    if (group === 'date' || group === 'timestamp' || group === 'datetime') return ['COUNT', 'COUNT_DISTINCT', 'MIN', 'MAX'];
    return ['COUNT', 'COUNT_DISTINCT'];
  }
  // distribution (histogram / grid / pie) · line · geo → bars/cells are
  // frequencies, so the only measure is Count.
  return ['COUNT'];
}

// ── Sorting ───────────────────────────────────────────────────────────
export interface SortConfig { field: 'count' | 'label'; direction: 'ASC' | 'DESC' }

// Sort only makes sense for unordered categorical distributions. Numeric bins
// are range-ordered, temporal buckets are chronological, and stats/maps have
// no bars to sort — so the control is hidden for those.
export function sortApplies(chartType: ChartTypeId, dataType: string): boolean {
  if (chartType === 'single_stat' || chartType === 'point_map' || chartType === 'heatmap' || chartType === 'line') return false;
  const group = groupOf(dataType);
  if (group === 'numeric' || group === 'decimal') return false;
  if (group === 'date' || group === 'timestamp' || group === 'datetime') return false;
  return true; // string, boolean, unknown
}

// ── Binning / granularity (numeric Distribution + date Timeline) ──────
export type IntervalMode = 'optimal' | 'granular' | 'custom';
export type DateGrain = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface ChartConfig {
  chartType: ChartTypeId;
  displayAs: DisplayAs;
  sortBy: SortConfig;
  // grid_plot only — a grid plot is a 2-D cross-tab (X property × Y property),
  // so it carries a second "group by" property plus axis limits and a color
  // scale. Ignored by every other chart type.
  yProperty?: string;
  xLimit?: number;
  yLimit?: number;
  colorScale?: string;
  showValueLabels?: boolean;
  // Numeric Distribution + date Timeline binning. interval picks the strategy;
  // binCount (numeric custom) / bucket (date custom) are the manual overrides.
  interval?: IntervalMode;
  binCount?: number;
  bucket?: DateGrain;
  // Card-level range filter — restricts the charted values before aggregation.
  rangeMin?: number;
  rangeMax?: number;
  dateStart?: string;
  dateEnd?: string;
}

// Sequential color ramps for the grid plot (light → dark), light end first.
export const COLOR_SCALES: Record<string, string[]> = {
  sunset: ['#fde9c8', '#fbcf96', '#f4a95f', '#e87d3a', '#cf5325', '#a5301b'],
  ocean:  ['#d8f0ee', '#a7dad7', '#5fb6bf', '#2f8fc4', '#2d5fc0', '#26389c'],
  forest: ['#e8f4df', '#c2e0a8', '#8fc66a', '#54a64a', '#2f8137', '#1c5c2a'],
  violet: ['#ece8f7', '#cabfee', '#a48fe6', '#8366d6', '#6843b8', '#492a8c'],
  amber:  ['#ffeec0', '#ffd479', '#f7b13f', '#e98a26', '#cf6516', '#a3470c'],
  spring: ['#dff3df', '#bfe6c4', '#fbe7a8', '#f4b35e', '#e07b3c', '#c23b2a'],
  ember:  ['#b5301c', '#dd6a37', '#f4b35e', '#fbe7a8', '#bfe0b2', '#73b96f'],
};
export const DEFAULT_COLOR_SCALE = 'sunset';

export function colorForIntensity(scale: string, intensity: number): string {
  const ramp = COLOR_SCALES[scale] || COLOR_SCALES[DEFAULT_COLOR_SCALE];
  const i = Math.min(ramp.length - 1, Math.max(0, Math.round(intensity * (ramp.length - 1))));
  return ramp[i];
}

export function defaultChartConfig(dataType: string): ChartConfig {
  return {
    chartType: chartTypesForType(dataType).default,
    displayAs: 'COUNT',
    sortBy: { field: 'count', direction: 'DESC' },
    xLimit: 10,
    yLimit: 10,
    colorScale: DEFAULT_COLOR_SCALE,
    showValueLabels: true,
    interval: 'optimal',
  };
}

// ── Contextual naming — the SAME distribution renderer reads as a different
// chart "type" depending on the base type: a numeric distribution, a date
// timeline, or a categorical histogram (industry-standard naming). ─────────
export function isDateGroup(dataType: string): boolean {
  const g = groupOf(dataType);
  return g === 'date' || g === 'timestamp' || g === 'datetime';
}
export function isNumericGroup(dataType: string): boolean {
  const g = groupOf(dataType);
  return g === 'numeric' || g === 'decimal';
}

export function chartTypeLabel(id: ChartTypeId, dataType: string): string {
  if (id === 'histogram') {
    if (isNumericGroup(dataType)) return 'Distribution';
    if (isDateGroup(dataType)) return 'Timeline';
    return 'Histogram';
  }
  return CHART_TYPES[id].label;
}
export function chartTypeIcon(id: ChartTypeId, dataType: string): string {
  if (id === 'histogram' && isDateGroup(dataType)) return 'timeline-bar-chart';
  return CHART_TYPES[id].icon;
}

// The interval/granularity control only applies to a CONTINUOUS distribution —
// a numeric histogram (bin width) or a date timeline (time grain).
export function intervalApplies(chartType: ChartTypeId, dataType: string): boolean {
  return chartType === 'histogram' && (isNumericGroup(dataType) || isDateGroup(dataType));
}

// A stats table shows ALL summary statistics, so it has no single measure.
export function measureApplies(chartType: ChartTypeId): boolean {
  return chartType !== 'stats_table';
}

// A histogram can be broken out (stacked) by a second "group by" property.
export function groupApplies(chartType: ChartTypeId): boolean {
  return chartType === 'histogram';
}

// Keep a config valid after the charted property changes: snap the chart type
// to the new property's default when it's no longer allowed, and the measure
// to Count when it falls outside the new options. Grid-plot extras are kept.
export function reconcileConfig(prev: ChartConfig, dataType: string, distinct?: number): ChartConfig {
  const allowed = allowedChartTypes(dataType, distinct);
  const chartType = allowed.includes(prev.chartType) ? prev.chartType : chartTypesForType(dataType).default;
  const measures = displayAsOptions(chartType, dataType);
  const displayAs = measures.includes(prev.displayAs) ? prev.displayAs : 'COUNT';
  return { ...prev, chartType, displayAs };
}
