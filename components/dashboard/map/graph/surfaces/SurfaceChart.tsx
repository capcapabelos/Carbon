// ============================================================================
// components/dashboard/map/surfaces/SurfaceChart.tsx — Chart Surface
// ============================================================================

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  useChartData,
  type ChartConfig,
  type ChartType,
  type AggregateBy,
  type TimeBucket,
  type ChartDataPoint,
} from '@/hooks/useChartData';
import { useSurfaceEvents } from '@/hooks/useSurfaceEvents';
import styles from './SurfaceChart.module.css';

// ── Inline chart placeholders (replace with real implementations) ──

function BarChart({ dataset, width, height, onClick }: any) {
  return <div style={{ width, height, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}>Bar Chart ({dataset?.data?.length || 0} points)</div>;
}
function LineChart({ dataset, width, height, onClick }: any) {
  return <div style={{ width, height, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}>Line Chart ({dataset?.data?.length || 0} points)</div>;
}
function DonutChart({ dataset, width, height, onClick }: any) {
  return <div style={{ width, height, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}>Donut Chart ({dataset?.data?.length || 0} points)</div>;
}
function ScatterChart({ dataset, width, height, onClickPoint }: any) {
  return <div style={{ width, height, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}>Scatter Chart ({dataset?.data?.length || 0} points)</div>;
}
function HeatmapChart({ dataset, width, height, onClickCell }: any) {
  return <div style={{ width, height, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}>Heatmap Chart ({dataset?.data?.length || 0} points)</div>;
}

// ── Props ──

interface SurfaceChartProps {
  objects: Array<{
    id: string; name: string; type_id: string; confidence: number;
    created_at: string; updated_at: string; properties: Record<string, any>;
    tags: string[];
  }>;
  links: Array<{
    source_object_id: string; target_object_id: string;
    relationship: string; strength: number;
  }>;
  ontologyTypes: Array<{ id: string; display_name: string; color: string | null }>;
  initialConfig?: Partial<ChartConfig>;
  height?: number;
  surfaceId?: string;
}

// ── Options ──

const TYPE_OPTS: Array<{ v: ChartType; l: string; i: string }> = [
  { v: 'bar', l: 'Bar', i: '▮' },
  { v: 'line', l: 'Line', i: '⟋' },
  { v: 'donut', l: 'Donut', i: '◎' },
  { v: 'scatter', l: 'Scatter', i: '⁘' },
  { v: 'heatmap', l: 'Heatmap', i: '▦' },
];

const AGG_OPTS: Array<{ v: AggregateBy; l: string }> = [
  { v: 'type', l: 'By Type' },
  { v: 'tag', l: 'By Tag' },
  { v: 'confidence_range', l: 'By Confidence' },
  { v: 'time', l: 'Over Time' },
];

const BUCKET_OPTS: Array<{ v: TimeBucket; l: string }> = [
  { v: 'day', l: 'Daily' },
  { v: 'week', l: 'Weekly' },
  { v: 'month', l: 'Monthly' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export function SurfaceChart({
  objects, links, ontologyTypes, initialConfig = {}, height = 280, surfaceId = 'chart',
}: SurfaceChartProps) {
  const events = useSurfaceEvents(surfaceId);

  const [config, setConfig] = useState<ChartConfig>({
    chartType: undefined,
    aggregateBy: undefined,
    timeBucket: 'week',
    ...initialConfig,
  });

  useEffect(() => {
    const u1 = events.on('FILTER_BY_TYPE', (e) => {
      setConfig(p => ({ ...p, typeFilter: (e.payload.typeId as string) || null }));
    });
    const u2 = events.on('CLEAR_FILTERS', () => {
      setConfig(p => ({ ...p, typeFilter: null, objectIds: undefined }));
    });
    return () => { u1(); u2(); };
  }, [events]);

  const dataset = useChartData({ objects, links, ontologyTypes, config });

  const containerRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ width: 400, height });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      const e = entries[0];
      if (e) setDims({ width: e.contentRect.width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  const handleClickSegment = useCallback((point: ChartDataPoint) => {
    if (point.objectIds?.length) events.highlightObjects(point.objectIds, 8000);
    if (point.id) events.filterByType(point.id);
  }, [events]);

  const handleClickScatter = useCallback((objectId: string) => {
    events.selectObject(objectId);
  }, [events]);

  const handleClickHeatmap = useCallback((objectIds: string[]) => {
    events.highlightObjects(objectIds, 8000);
  }, [events]);

  const activeType = dataset?.type || config.chartType || 'bar';

  return (
    <div className={styles.chartContainer}>
      <div className={styles.chartToolbar}>
        <div className={styles.chartTitle}>
          {dataset?.title || 'Chart'}
          <span className={styles.chartCount}>{dataset?.totalObjects || 0}</span>
        </div>

        <div className={styles.chartControls}>
          <div className={styles.btnGroup}>
            {TYPE_OPTS.map(o => (
              <button key={o.v}
                className={`${styles.btnGroupItem} ${activeType === o.v ? styles.btnGroupActive : ''}`}
                onClick={() => setConfig(p => ({
                  ...p, chartType: o.v,
                  aggregateBy: o.v === 'line' ? 'time' : p.aggregateBy,
                }))}
                title={o.l}>{o.i}</button>
            ))}
          </div>

          {(activeType === 'bar' || activeType === 'donut' || activeType === 'line') && (
            <select className={styles.selectControl} value={config.aggregateBy || 'type'}
              onChange={e => setConfig(p => ({ ...p, aggregateBy: e.target.value as AggregateBy }))}>
              {AGG_OPTS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
            </select>
          )}

          {activeType === 'line' && (
            <select className={styles.selectControl} value={config.timeBucket || 'week'}
              onChange={e => setConfig(p => ({ ...p, timeBucket: e.target.value as TimeBucket }))}>
              {BUCKET_OPTS.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
            </select>
          )}

          {config.typeFilter && (
            <button className={styles.filterClear}
              onClick={() => { setConfig(p => ({ ...p, typeFilter: null })); events.emit('CLEAR_FILTERS'); }}>
              {config.typeFilter} ×
            </button>
          )}
        </div>
      </div>

      <div ref={containerRef} className={styles.chartArea} style={{ height }}>
        {!dataset ? (
          <div className={styles.emptyChart}><span>No data to chart</span></div>
        ) : (
          <>
            {dataset.type === 'bar' && <BarChart dataset={dataset} width={dims.width} height={dims.height} onClick={handleClickSegment} />}
            {dataset.type === 'line' && <LineChart dataset={dataset} width={dims.width} height={dims.height} onClick={handleClickSegment} />}
            {dataset.type === 'donut' && <DonutChart dataset={dataset} width={dims.width} height={dims.height} onClick={handleClickSegment} />}
            {dataset.type === 'scatter' && <ScatterChart dataset={dataset} width={dims.width} height={dims.height} onClickPoint={handleClickScatter} />}
            {dataset.type === 'heatmap' && <HeatmapChart dataset={dataset} width={dims.width} height={dims.height} onClickCell={handleClickHeatmap} />}
          </>
        )}
      </div>
    </div>
  );
}