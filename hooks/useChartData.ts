// ============================================================================
// hooks/useChartData.ts — Chart Data Pipeline Hook
// ============================================================================
// Transforms raw object data into chart-ready datasets.
//
// Supports:
//   - Bar: aggregate by type, property value, tag
//   - Line: time series by created_at bucketed (day/week/month)
//   - Scatter: property X vs property Y with type coloring
//   - Heatmap: type × relationship frequency matrix
//   - Donut: type distribution or confidence distribution
//
// Auto-detect: analyzes data shape → recommends best chart type
// ============================================================================

'use client';

import { useMemo } from 'react';

// ── Chart types ──

export type ChartType = 'bar' | 'line' | 'scatter' | 'heatmap' | 'donut';

export interface ChartDataPoint {
  label: string;
  value: number;
  color?: string;
  id?: string;
  objectIds?: string[];
  meta?: Record<string, unknown>;
}

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  data: ChartDataPoint[];
}

export interface ScatterPoint {
  x: number;
  y: number;
  label: string;
  objectId: string;
  color: string;
  size: number;
}

export interface HeatmapCell {
  row: string;
  col: string;
  value: number;
  objectIds: string[];
}

export interface ChartDataset {
  type: ChartType;
  title: string;
  series: ChartSeries[];
  scatterData?: ScatterPoint[];
  heatmapData?: {
    rows: string[];
    cols: string[];
    cells: HeatmapCell[];
    maxValue: number;
  };
  xLabel?: string;
  yLabel?: string;
  totalObjects: number;
}

// ── Input types ──

interface ChartObject {
  id: string;
  name: string;
  type_id: string;
  confidence: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: string[];
}

interface ChartLink {
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
}

interface OntologyType {
  id: string;
  display_name: string;
  color: string | null;
}

export type AggregateBy = 'type' | 'tag' | 'confidence_range' | 'time' | 'property';
export type TimeBucket = 'day' | 'week' | 'month';

export interface ChartConfig {
  chartType?: ChartType;
  aggregateBy?: AggregateBy;
  propertyKey?: string;
  propertyX?: string;
  propertyY?: string;
  timeBucket?: TimeBucket;
  maxBuckets?: number;
  objectIds?: string[];
  typeFilter?: string | null;
}

interface UseChartDataOptions {
  objects: ChartObject[];
  links: ChartLink[];
  ontologyTypes: OntologyType[];
  config: ChartConfig;
}

// ── Color palette ──

const CHART_PALETTE = [
  '#4FC3F7', '#66BB6A', '#FFA726', '#AB47BC', '#EC407A',
  '#26A69A', '#5C6BC0', '#FF7043', '#78909C', '#8D6E63',
  '#7E57C2', '#42A5F5', '#9CCC65', '#FFCA28', '#EF5350',
];

function tColor(typeId: string, types: OntologyType[]): string {
  const t = types.find(x => x.id === typeId);
  if (t?.color) return t.color;
  let hash = 0;
  for (let i = 0; i < typeId.length; i++) hash = ((hash << 5) - hash) + typeId.charCodeAt(i);
  return CHART_PALETTE[Math.abs(hash) % CHART_PALETTE.length];
}

function tName(typeId: string, types: OntologyType[]): string {
  return types.find(x => x.id === typeId)?.display_name || typeId || 'untyped';
}

// ============================================================================
// AGGREGATION FUNCTIONS
// ============================================================================

function aggregateByType(objects: ChartObject[], types: OntologyType[]): ChartSeries[] {
  const counts = new Map<string, { count: number; ids: string[] }>();
  for (const obj of objects) {
    const t = obj.type_id || 'untyped';
    const e = counts.get(t) || { count: 0, ids: [] };
    e.count++; e.ids.push(obj.id);
    counts.set(t, e);
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1].count - a[1].count);
  return [{
    id: 'type-distribution', label: 'By Type', color: '#6366f1',
    data: sorted.map(([typeId, { count, ids }]) => ({
      label: tName(typeId, types), value: count,
      color: tColor(typeId, types), id: typeId, objectIds: ids,
    })),
  }];
}

function aggregateByTag(objects: ChartObject[]): ChartSeries[] {
  const counts = new Map<string, { count: number; ids: string[] }>();
  for (const obj of objects) {
    const tags = obj.tags?.length ? obj.tags : ['untagged'];
    for (const tag of tags) {
      const e = counts.get(tag) || { count: 0, ids: [] };
      e.count++; e.ids.push(obj.id);
      counts.set(tag, e);
    }
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 20);
  return [{
    id: 'tag-distribution', label: 'By Tag', color: '#bf5af2',
    data: sorted.map(([tag, { count, ids }], i) => ({
      label: tag, value: count, color: CHART_PALETTE[i % CHART_PALETTE.length],
      id: tag, objectIds: ids,
    })),
  }];
}

function aggregateByConfidence(objects: ChartObject[]): ChartSeries[] {
  const ranges = [
    { label: '0–20%', min: 0, max: 0.2, color: '#EF5350' },
    { label: '20–40%', min: 0.2, max: 0.4, color: '#FFA726' },
    { label: '40–60%', min: 0.4, max: 0.6, color: '#FFCA28' },
    { label: '60–80%', min: 0.6, max: 0.8, color: '#66BB6A' },
    { label: '80–100%', min: 0.8, max: 1.01, color: '#4FC3F7' },
  ];
  return [{
    id: 'confidence-distribution', label: 'By Confidence', color: '#6366f1',
    data: ranges.map(r => {
      const matching = objects.filter(o => o.confidence >= r.min && o.confidence < r.max);
      return { label: r.label, value: matching.length, color: r.color, objectIds: matching.map(o => o.id) };
    }),
  }];
}

function aggregateByTime(objects: ChartObject[], bucket: TimeBucket, types: OntologyType[]): ChartSeries[] {
  const typeIds = [...new Set(objects.map(o => o.type_id || 'untyped'))];
  const sorted = [...objects].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  if (sorted.length === 0) return [];

  const start = new Date(sorted[0].created_at);
  const end = new Date(sorted[sorted.length - 1].created_at);

  function bucketKey(d: Date): string {
    if (bucket === 'day') return d.toISOString().slice(0, 10);
    if (bucket === 'week') {
      const copy = new Date(d);
      copy.setDate(copy.getDate() - copy.getDay());
      return copy.toISOString().slice(0, 10);
    }
    return d.toISOString().slice(0, 7);
  }

  function bucketLabel(key: string): string {
    if (bucket === 'month') {
      const [y, m] = key.split('-');
      return new Date(parseInt(y), parseInt(m) - 1).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
    }
    return new Date(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  const allBuckets: string[] = [];
  const seen = new Set<string>();
  const current = new Date(start);
  while (current <= end) {
    const bk = bucketKey(current);
    if (!seen.has(bk)) { seen.add(bk); allBuckets.push(bk); }
    if (bucket === 'day') current.setDate(current.getDate() + 1);
    else if (bucket === 'week') current.setDate(current.getDate() + 7);
    else current.setMonth(current.getMonth() + 1);
  }

  const limitedBuckets = allBuckets.slice(-60);

  return typeIds.slice(0, 8).map(typeId => {
    const typeObjs = objects.filter(o => (o.type_id || 'untyped') === typeId);
    const bucketCounts = new Map<string, { count: number; ids: string[] }>();
    for (const bk of limitedBuckets) bucketCounts.set(bk, { count: 0, ids: [] });
    for (const obj of typeObjs) {
      const bk = bucketKey(new Date(obj.created_at));
      if (bucketCounts.has(bk)) {
        const e = bucketCounts.get(bk)!;
        e.count++; e.ids.push(obj.id);
      }
    }
    return {
      id: `time-${typeId}`, label: tName(typeId, types), color: tColor(typeId, types),
      data: limitedBuckets.map(bk => ({
        label: bucketLabel(bk), value: bucketCounts.get(bk)?.count || 0,
        objectIds: bucketCounts.get(bk)?.ids || [],
      })),
    };
  });
}

function aggregateByProperty(objects: ChartObject[], propertyKey: string): ChartSeries[] {
  const counts = new Map<string, { count: number; ids: string[] }>();
  for (const obj of objects) {
    const val = obj.properties?.[propertyKey];
    if (val === undefined || val === null) continue;
    const strVal = String(val).slice(0, 50);
    const e = counts.get(strVal) || { count: 0, ids: [] };
    e.count++; e.ids.push(obj.id);
    counts.set(strVal, e);
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 20);
  return [{
    id: `prop-${propertyKey}`, label: propertyKey.replace(/_/g, ' '), color: '#6366f1',
    data: sorted.map(([val, { count, ids }], i) => ({
      label: val, value: count, color: CHART_PALETTE[i % CHART_PALETTE.length],
      id: val, objectIds: ids,
    })),
  }];
}

function buildScatterData(objects: ChartObject[], propX: string, propY: string, types: OntologyType[]): ScatterPoint[] {
  return objects
    .filter(o => o.properties?.[propX] !== undefined && o.properties?.[propY] !== undefined)
    .map(o => {
      const x = parseFloat(o.properties[propX]);
      const y = parseFloat(o.properties[propY]);
      if (isNaN(x) || isNaN(y)) return null;
      return { x, y, label: o.name, objectId: o.id, color: tColor(o.type_id || 'untyped', types), size: 4 + o.confidence * 8 };
    })
    .filter(Boolean) as ScatterPoint[];
}

function buildHeatmap(objects: ChartObject[], links: ChartLink[], types: OntologyType[]) {
  const objTypes = new Map<string, string>();
  for (const o of objects) objTypes.set(o.id, tName(o.type_id || 'untyped', types));

  const matrix = new Map<string, { count: number; ids: string[] }>();
  const rowSet = new Set<string>();
  const colSet = new Set<string>();

  for (const link of links) {
    const sType = objTypes.get(link.source_object_id);
    const tType = objTypes.get(link.target_object_id);
    if (!sType || !tType) continue;
    rowSet.add(sType); colSet.add(tType);
    const key = `${sType}|${tType}`;
    const e = matrix.get(key) || { count: 0, ids: [] };
    e.count++; e.ids.push(link.source_object_id, link.target_object_id);
    matrix.set(key, e);
  }

  const rows = Array.from(rowSet).sort();
  const cols = Array.from(colSet).sort();
  let maxValue = 0;
  const cells: HeatmapCell[] = [];
  for (const row of rows) {
    for (const col of cols) {
      const e = matrix.get(`${row}|${col}`);
      const value = e?.count || 0;
      if (value > maxValue) maxValue = value;
      cells.push({ row, col, value, objectIds: e?.ids || [] });
    }
  }
  return { rows, cols, cells, maxValue };
}

// ── Auto-detect ──

function autoDetectChart(objects: ChartObject[], links: ChartLink[]): { type: ChartType; aggregateBy: AggregateBy } {
  const typeCount = new Set(objects.map(o => o.type_id)).size;
  const hasLinks = links.length > 0;

  if (hasLinks && typeCount >= 3) return { type: 'heatmap', aggregateBy: 'type' };
  if (objects.length > 20) return { type: 'line', aggregateBy: 'time' };
  if (typeCount >= 2) return { type: 'bar', aggregateBy: 'type' };
  return { type: 'donut', aggregateBy: 'type' };
}

// ============================================================================
// HOOK
// ============================================================================

export function useChartData({ objects, links, ontologyTypes, config }: UseChartDataOptions): ChartDataset | null {
  const filtered = useMemo(() => {
    let result = objects;
    if (config.objectIds?.length) {
      const set = new Set(config.objectIds);
      result = result.filter(o => set.has(o.id));
    }
    if (config.typeFilter) result = result.filter(o => o.type_id === config.typeFilter);
    return result;
  }, [objects, config.objectIds, config.typeFilter]);

  const filteredLinks = useMemo(() => {
    const ids = new Set(filtered.map(o => o.id));
    return links.filter(l => ids.has(l.source_object_id) && ids.has(l.target_object_id));
  }, [links, filtered]);

  const detected = useMemo(() => autoDetectChart(filtered, filteredLinks), [filtered, filteredLinks]);
  const chartType = config.chartType || detected.type;
  const aggregateBy = config.aggregateBy || detected.aggregateBy;

  return useMemo<ChartDataset | null>(() => {
    if (filtered.length === 0) return null;

    let series: ChartSeries[] = [];
    let scatterData: ScatterPoint[] | undefined;
    let heatmapData: ChartDataset['heatmapData'] | undefined;
    let title = '';
    let xLabel: string | undefined;
    let yLabel: string | undefined;

    switch (chartType) {
      case 'bar':
      case 'donut':
        switch (aggregateBy) {
          case 'type': series = aggregateByType(filtered, ontologyTypes); title = 'Entity Distribution'; break;
          case 'tag': series = aggregateByTag(filtered); title = 'Tag Distribution'; break;
          case 'confidence_range': series = aggregateByConfidence(filtered); title = 'Confidence Distribution'; break;
          case 'property': series = aggregateByProperty(filtered, config.propertyKey || 'status'); title = `By ${config.propertyKey || 'property'}`; break;
          default: series = aggregateByType(filtered, ontologyTypes); title = 'Entity Distribution';
        }
        break;
      case 'line':
        series = aggregateByTime(filtered, config.timeBucket || 'week', ontologyTypes);
        title = 'Entity Timeline'; xLabel = 'Date'; yLabel = 'Count';
        break;
      case 'scatter':
        scatterData = buildScatterData(filtered, config.propertyX || 'x', config.propertyY || 'y', ontologyTypes);
        title = `${config.propertyX || 'X'} vs ${config.propertyY || 'Y'}`;
        xLabel = config.propertyX; yLabel = config.propertyY;
        break;
      case 'heatmap':
        heatmapData = buildHeatmap(filtered, filteredLinks, ontologyTypes);
        title = 'Relationship Heatmap';
        break;
    }

    return { type: chartType, title, series, scatterData, heatmapData, xLabel, yLabel, totalObjects: filtered.length };
  }, [filtered, filteredLinks, ontologyTypes, chartType, aggregateBy, config]);
}
