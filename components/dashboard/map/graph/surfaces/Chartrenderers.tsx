// ============================================================================
// components/dashboard/map/surfaces/ChartRenderers.tsx
// ============================================================================
// Pure SVG chart renderers. Zero external deps. Each receives dataset + dims.
// ============================================================================

'use client';

import React, { useState } from 'react';
import type { ChartDataset, ChartDataPoint } from '@/hooks/useChartData';
import styles from './SurfaceChart.module.css';

const P = { top: 24, right: 16, bottom: 40, left: 48 };

// ═══ BAR ═══

export function BarChart({ dataset, width, height, onClick }: {
  dataset: ChartDataset; width: number; height: number;
  onClick: (p: ChartDataPoint) => void;
}) {
  const w = width - P.left - P.right, h = height - P.top - P.bottom;
  const s = dataset.series[0];
  if (!s?.data.length) return null;
  const d = s.data, max = Math.max(...d.map(x => x.value), 1);
  const bw = Math.min(32, (w / d.length) * 0.7);
  const gap = (w - bw * d.length) / (d.length + 1);
  const [hov, setHov] = useState<number | null>(null);

  return (
    <svg width={width} height={height} className={styles.chartSvg}>
      {[0, .25, .5, .75, 1].map(p => {
        const y = P.top + h * (1 - p);
        return <g key={p}><line x1={P.left} x2={width - P.right} y1={y} y2={y} stroke="rgba(255,255,255,0.04)" />
          <text x={P.left - 6} y={y + 3} textAnchor="end" className={styles.axisLabel}>{Math.round(max * p)}</text></g>;
      })}
      {d.map((pt, i) => {
        const x = P.left + gap + i * (bw + gap), bh = (pt.value / max) * h, y = P.top + h - bh;
        return (
          <g key={i} onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}
            onClick={() => onClick(pt)} style={{ cursor: 'pointer' }}>
            <rect x={x} y={y} width={bw} height={bh} rx={3} fill={pt.color || s.color}
              opacity={hov === i ? 1 : 0.8} className={styles.barRect} />
            <text x={x + bw / 2} y={height - P.bottom + 14} textAnchor="middle" className={styles.axisLabel}
              transform={d.length > 8 ? `rotate(-35, ${x + bw / 2}, ${height - P.bottom + 14})` : ''}>
              {pt.label.length > 12 ? pt.label.slice(0, 11) + '…' : pt.label}</text>
            {hov === i && <g><rect x={x + bw / 2 - 20} y={y - 22} width={40} height={18} rx={4} fill="rgba(0,0,0,0.8)" />
              <text x={x + bw / 2} y={y - 9} textAnchor="middle" className={styles.tooltipText}>{pt.value}</text></g>}
          </g>
        );
      })}
    </svg>
  );
}

// ═══ LINE ═══

export function LineChart({ dataset, width, height, onClick }: {
  dataset: ChartDataset; width: number; height: number;
  onClick: (p: ChartDataPoint) => void;
}) {
  const w = width - P.left - P.right, h = height - P.top - P.bottom;
  const allVals = dataset.series.flatMap(s => s.data.map(d => d.value));
  const max = Math.max(...allVals, 1);
  const labels = dataset.series[0]?.data.map(d => d.label) || [];
  const [hov, setHov] = useState<{ si: number; di: number } | null>(null);

  return (
    <svg width={width} height={height} className={styles.chartSvg}>
      {[0, .25, .5, .75, 1].map(p => {
        const y = P.top + h * (1 - p);
        return <g key={p}><line x1={P.left} x2={width - P.right} y1={y} y2={y} stroke="rgba(255,255,255,0.04)" />
          <text x={P.left - 6} y={y + 3} textAnchor="end" className={styles.axisLabel}>{Math.round(max * p)}</text></g>;
      })}
      {labels.map((l, i) => {
        if (labels.length > 20 && i % Math.ceil(labels.length / 10) !== 0) return null;
        const x = P.left + (i / Math.max(labels.length - 1, 1)) * w;
        return <text key={i} x={x} y={height - P.bottom + 14} textAnchor="middle" className={styles.axisLabel}>{l}</text>;
      })}
      {dataset.series.map((ser, si) => {
        const pts = ser.data.map((d, i) => ({
          x: P.left + (i / Math.max(ser.data.length - 1, 1)) * w,
          y: P.top + h * (1 - d.value / max), d, i,
        }));
        const pathD = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
        const areaD = pathD + ` L ${pts[pts.length - 1]?.x || 0} ${P.top + h} L ${pts[0]?.x || 0} ${P.top + h} Z`;
        return (
          <g key={ser.id}>
            <path d={areaD} fill={ser.color} opacity={0.05} />
            <path d={pathD} fill="none" stroke={ser.color} strokeWidth={2} opacity={0.8} className={styles.lineStroke} />
            {pts.map(pt => (
              <circle key={pt.i} cx={pt.x} cy={pt.y} r={hov?.si === si && hov?.di === pt.i ? 5 : 2.5}
                fill={ser.color} onMouseEnter={() => setHov({ si, di: pt.i })} onMouseLeave={() => setHov(null)}
                onClick={() => onClick(pt.d)} style={{ cursor: 'pointer' }} />
            ))}
          </g>
        );
      })}
      {hov && (() => {
        const s = dataset.series[hov.si]; const d = s?.data[hov.di];
        if (!s || !d) return null;
        const x = P.left + (hov.di / Math.max(s.data.length - 1, 1)) * w;
        const y = P.top + h * (1 - d.value / max);
        return <g><rect x={x - 32} y={y - 26} width={64} height={20} rx={4} fill="rgba(0,0,0,0.85)" />
          <text x={x} y={y - 12} textAnchor="middle" className={styles.tooltipText}>{s.label}: {d.value}</text></g>;
      })()}
      {dataset.series.length > 1 && <g>{dataset.series.map((s, i) => (
        <g key={s.id} transform={`translate(${P.left + i * 90}, ${P.top - 10})`}>
          <rect width={8} height={8} rx={2} fill={s.color} /><text x={12} y={8} className={styles.legendLabel}>{s.label}</text>
        </g>))}</g>}
    </svg>
  );
}

// ═══ DONUT ═══

export function DonutChart({ dataset, width, height, onClick }: {
  dataset: ChartDataset; width: number; height: number;
  onClick: (p: ChartDataPoint) => void;
}) {
  const ser = dataset.series[0];
  if (!ser) return null;
  const cx = width / 2, cy = height / 2;
  const oR = Math.min(cx, cy) - 24, iR = oR * 0.55;
  const total = ser.data.reduce((s, d) => s + d.value, 0);
  const [hov, setHov] = useState<number | null>(null);
  let cum = -Math.PI / 2;

  const arcs = ser.data.map((d, i) => {
    const angle = (d.value / total) * Math.PI * 2;
    const sa = cum; cum += angle; const ea = cum; const ma = sa + angle / 2;
    const la = angle > Math.PI ? 1 : 0;
    const pathD = `M ${cx + Math.cos(sa) * oR} ${cy + Math.sin(sa) * oR} A ${oR} ${oR} 0 ${la} 1 ${cx + Math.cos(ea) * oR} ${cy + Math.sin(ea) * oR} L ${cx + Math.cos(ea) * iR} ${cy + Math.sin(ea) * iR} A ${iR} ${iR} 0 ${la} 0 ${cx + Math.cos(sa) * iR} ${cy + Math.sin(sa) * iR} Z`;
    const lr = oR + 14;
    return { pathD, d, i, lx: cx + Math.cos(ma) * lr, ly: cy + Math.sin(ma) * lr, ma, pct: ((d.value / total) * 100).toFixed(0) };
  });

  return (
    <svg width={width} height={height} className={styles.chartSvg}>
      {arcs.map(a => (
        <g key={a.i} onMouseEnter={() => setHov(a.i)} onMouseLeave={() => setHov(null)}
          onClick={() => onClick(a.d)} style={{ cursor: 'pointer' }}>
          <path d={a.pathD} fill={a.d.color || '#607D8B'} opacity={hov === a.i ? 1 : 0.8}
            stroke="rgba(12,12,14,0.8)" strokeWidth={1.5} className={styles.donutArc} />
          {parseFloat(a.pct) >= 5 && (
            <text x={a.lx} y={a.ly} textAnchor={a.ma > Math.PI / 2 && a.ma < Math.PI * 1.5 ? 'end' : 'start'}
              className={styles.donutLabel}>{a.d.label} ({a.pct}%)</text>
          )}
        </g>
      ))}
      <text x={cx} y={cy - 4} textAnchor="middle" className={styles.donutTotal}>{total}</text>
      <text x={cx} y={cy + 12} textAnchor="middle" className={styles.donutTotalLabel}>total</text>
    </svg>
  );
}

// ═══ SCATTER ═══

export function ScatterChart({ dataset, width, height, onClickPoint }: {
  dataset: ChartDataset; width: number; height: number;
  onClickPoint: (objectId: string) => void;
}) {
  const pts = dataset.scatterData || [];
  if (!pts.length) return null;
  const w = width - P.left - P.right, h = height - P.top - P.bottom;
  const xMin = Math.min(...pts.map(p => p.x)), xMax = Math.max(...pts.map(p => p.x));
  const yMin = Math.min(...pts.map(p => p.y)), yMax = Math.max(...pts.map(p => p.y));
  const xR = xMax - xMin || 1, yR = yMax - yMin || 1;
  const [hov, setHov] = useState<number | null>(null);

  return (
    <svg width={width} height={height} className={styles.chartSvg}>
      {[0, .25, .5, .75, 1].map(p => (
        <g key={p}><line x1={P.left} x2={width - P.right} y1={P.top + h * (1 - p)} y2={P.top + h * (1 - p)} stroke="rgba(255,255,255,0.04)" />
          <text x={P.left - 6} y={P.top + h * (1 - p) + 3} textAnchor="end" className={styles.axisLabel}>{(yMin + yR * p).toFixed(1)}</text></g>
      ))}
      {pts.map((pt, i) => {
        const x = P.left + ((pt.x - xMin) / xR) * w, y = P.top + h * (1 - (pt.y - yMin) / yR);
        return <circle key={i} cx={x} cy={y} r={hov === i ? pt.size + 2 : pt.size} fill={pt.color}
          opacity={hov === i ? 1 : 0.7} onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}
          onClick={() => onClickPoint(pt.objectId)} style={{ cursor: 'pointer' }} />;
      })}
      {hov !== null && pts[hov] && (() => {
        const pt = pts[hov]; const x = P.left + ((pt.x - xMin) / xR) * w; const y = P.top + h * (1 - (pt.y - yMin) / yR);
        return <g><rect x={x - 40} y={y - 26} width={80} height={20} rx={4} fill="rgba(0,0,0,0.85)" />
          <text x={x} y={y - 12} textAnchor="middle" className={styles.tooltipText}>{pt.label}</text></g>;
      })()}
      {dataset.xLabel && <text x={P.left + w / 2} y={height - 4} textAnchor="middle" className={styles.axisTitle}>{dataset.xLabel}</text>}
      {dataset.yLabel && <text x={12} y={P.top + h / 2} textAnchor="middle" className={styles.axisTitle}
        transform={`rotate(-90, 12, ${P.top + h / 2})`}>{dataset.yLabel}</text>}
    </svg>
  );
}

// ═══ HEATMAP ═══

export function HeatmapChart({ dataset, width, height, onClickCell }: {
  dataset: ChartDataset; width: number; height: number;
  onClickCell: (objectIds: string[]) => void;
}) {
  const hm = dataset.heatmapData;
  if (!hm?.rows.length) return null;
  const p = { top: 40, right: 16, bottom: 16, left: 80 };
  const w = width - p.left - p.right, h = height - p.top - p.bottom;
  const cW = w / hm.cols.length, cH = h / hm.rows.length;
  const [hov, setHov] = useState<string | null>(null);

  return (
    <svg width={width} height={height} className={styles.chartSvg}>
      {hm.cols.map((col, i) => (
        <text key={col} x={p.left + i * cW + cW / 2} y={p.top - 8} textAnchor="middle" className={styles.axisLabel}
          transform={hm.cols.length > 5 ? `rotate(-35, ${p.left + i * cW + cW / 2}, ${p.top - 8})` : ''}>
          {col.length > 10 ? col.slice(0, 9) + '…' : col}</text>
      ))}
      {hm.rows.map((row, i) => (
        <text key={row} x={p.left - 6} y={p.top + i * cH + cH / 2 + 3} textAnchor="end" className={styles.axisLabel}>
          {row.length > 10 ? row.slice(0, 9) + '…' : row}</text>
      ))}
      {hm.cells.map(cell => {
        const ri = hm.rows.indexOf(cell.row), ci = hm.cols.indexOf(cell.col);
        const intensity = hm.maxValue > 0 ? cell.value / hm.maxValue : 0;
        const key = `${cell.row}|${cell.col}`;
        return (
          <g key={key} onMouseEnter={() => setHov(key)} onMouseLeave={() => setHov(null)}
            onClick={() => cell.objectIds.length > 0 && onClickCell(cell.objectIds)}
            style={{ cursor: cell.value > 0 ? 'pointer' : 'default' }}>
            <rect x={p.left + ci * cW + 1} y={p.top + ri * cH + 1} width={cW - 2} height={cH - 2} rx={3}
              fill={intensity > 0 ? `rgba(99, 102, 241, ${0.1 + intensity * 0.8})` : 'rgba(255,255,255,0.02)'}
              stroke={hov === key ? 'rgba(99,102,241,0.5)' : 'transparent'} strokeWidth={1} />
            {cell.value > 0 && cW > 24 && cH > 18 && (
              <text x={p.left + ci * cW + cW / 2} y={p.top + ri * cH + cH / 2 + 4}
                textAnchor="middle" className={styles.heatmapValue} opacity={intensity > 0.5 ? 1 : 0.5}>{cell.value}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}