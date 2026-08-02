'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: components/Visualisations/Chart/CustomPieChart.component.tsx
//
// SUSTITUCIONES MECÁNICAS (lo único que cambia respecto al original):
//   · lodash isString/isUndefined → comprobaciones nativas
//   · './chart.less'              → estilos inline (Next no compila su Less)
// El resto —antd, recharts, la estructura de los dos <Pie> superpuestos—
// es literal. Ver docs/architecture/semantic-context-graph.md §3.1
// ═══════════════════════════════════════════════════════════════════
import { Space, Typography } from 'antd';
import React, { useMemo } from 'react';
import { Cell, Pie, PieChart, Tooltip } from 'recharts';
import { CHART_SMALL_SIZE, GREY_200, TEXT_GREY_MUTED, formatNumberWithComma } from './constants';

export type CustomPieChartData = { name: string; value: number; color: string };

interface Props {
  data: CustomPieChartData[];
  label?: React.ReactNode;
  name: string;
  showLegends?: boolean;
  onSegmentClick?: (segment: CustomPieChartData, index: number) => void;
}

export default function CustomPieChart({ data, label, name, showLegends, onSegmentClick }: Props) {
  // El original usa `isUndefined`: si TODOS los valores son 0, recharts no
  // pinta nada, así que hay un <Pie> de fondo gris que garantiza el anillo.
  const isEmpty = useMemo(() => data.every(d => !d.value), [data]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ position: 'relative' }}>
        <PieChart width={CHART_SMALL_SIZE.width} height={CHART_SMALL_SIZE.height}>
          {/* anillo de fondo — el original hace exactamente esto */}
          <Pie data={[{ value: 1 }]} dataKey="value" cx="50%" cy="50%"
               innerRadius={40} outerRadius={55} fill={GREY_200} isAnimationActive={false}>
            <Cell fill={GREY_200} />
          </Pie>
          {!isEmpty && (
            <Pie data={data} dataKey="value" cx="50%" cy="50%" innerRadius={40} outerRadius={55}
                 onClick={(_: unknown, index: number) => onSegmentClick?.(data[index], index)}>
              {data.map(entry => <Cell fill={entry.color} key={`cell-${entry.name}`} />)}
            </Pie>
          )}
          <Tooltip />
        </PieChart>
        {label && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
                        alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
            {label}
          </div>
        )}
      </div>
      {showLegends && (
        <Space wrap size={16} style={{ marginTop: 8 }}>
          {data.map(item => (
            <Space key={item.name} size={8}>
              <span style={{ width: 8, height: 8, borderRadius: 8, background: item.color, display: 'inline-block' }} />
              <Typography.Paragraph style={{ color: TEXT_GREY_MUTED, marginBottom: 0, fontSize: 12 }}>
                {item.name} {formatNumberWithComma(item.value)}
              </Typography.Paragraph>
            </Space>
          ))}
        </Space>
      )}
    </div>
  );
}
