'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: components/Visualisations/Chart/CustomAreaChart.component.tsx
//
// El gráfico de área de las series temporales. Es lo que hay debajo de las dos
// tarjetas nuevas del Resumen — «Estado de Casos de Prueba» y «Métricas de
// Incidentes» —, siete instancias del mismo componente.
//
// SUSTITUCIONES MECÁNICAS (lo único que cambia respecto al original):
//   · './chart.less'   → estilos inline (Next no compila su Less)
//   · formatDate       → nuestro helper de constants.ts (mismo formato)
//   · gradiente a blanco → a transparente: su lienzo es blanco, el nuestro no
// La estructura —el `<defs>` con el `linearGradient` de id derivado del
// `name`, el `<Area type="monotone" connectNulls>`, el tooltip con valor y
// fecha— es literal. Ver docs/architecture/semantic-context-graph.md §3.1
// ═══════════════════════════════════════════════════════════════════
import React, { useMemo } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, type TooltipProps } from 'recharts';
import { BLUE_2, PRIMARY_COLOR, formatDate, type AreaChartColorScheme } from './constants';

export interface CustomAreaChartData {
  timestamp: number;
  count: number;
}

interface Props {
  data: CustomAreaChartData[];
  name: string;
  height?: number;
  colorScheme?: AreaChartColorScheme;
  valueFormatter?: (v: number) => string;
}

export default function CustomAreaChart({ data, name, height, colorScheme, valueFormatter }: Props) {
  // El id del degradado se deriva del `name` porque hay siete gráficos en la
  // misma página: un id fijo haría que todos heredaran el color del primero
  // —los `<defs>` de SVG son globales al documento—.
  const gradientId = `${name}-splitColor`;

  const gradientArea = useMemo(() => (
    <defs>
      <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stopColor={colorScheme?.gradientStartColor ?? BLUE_2} stopOpacity="0.7" />
        <stop offset="100%" stopColor={colorScheme?.gradientEndColor ?? 'transparent'} stopOpacity="0.2" />
      </linearGradient>
    </defs>
  ), [colorScheme, gradientId]);

  const CustomTooltip = (props: TooltipProps<string, number | string>) => {
    const { active, payload = [] } = props;
    if (!active || !payload?.length) return null;
    const p = payload[0].payload as CustomAreaChartData;
    return (
      <div style={S.tooltip}>
        <span style={{ fontWeight: 500 }}>{valueFormatter ? valueFormatter(p.count) : p.count}</span>
        <span style={S.sep} />
        <span style={{ fontSize: 11, opacity: 0.75 }}>{formatDate(p.timestamp)}</span>
      </div>
    );
  };

  return (
    <ResponsiveContainer height={height ?? 150} id={`${name}-area-chart`} width="100%">
      <AreaChart data={data} margin={{ top: 5, right: 0, left: 0, bottom: 5 }}>
        <Tooltip content={<CustomTooltip />} />
        {gradientArea}
        <Area
          connectNulls
          dataKey="count"
          dot={false}
          fill={`url(#${gradientId})`}
          isAnimationActive={false}
          stroke={colorScheme?.strokeColor ?? PRIMARY_COLOR}
          strokeWidth={2}
          type="monotone"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

const S: Record<string, React.CSSProperties> = {
  tooltip: {
    display: 'flex', alignItems: 'center', gap: 8, fontSize: 12,
    padding: '5px 10px', borderRadius: 6,
    background: 'var(--ws-chrome, #252d38)',
    border: '1px solid var(--ws-border, rgba(255,255,255,0.12))',
    color: 'var(--ws-text, #f5f5f7)',
  },
  sep: { width: 1, height: 12, background: 'var(--ws-border, rgba(255,255,255,0.18))' },
};
