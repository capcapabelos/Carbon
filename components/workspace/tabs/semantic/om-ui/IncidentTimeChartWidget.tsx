'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: ChartWidgets/IncidentTimeChartWidget
// Las otras DOS piezas de «Métricas de Incidentes»: «Tiempo de Respuesta»
// (timeToResponse) y «Tiempo de resolución» (timeToResolution).
//
// Dos cosas que separan a este widget de los otros dos, y las dos vienen del
// original:
//   1. La cifra grande NO es el último día: es la MEDIA de los días con dato
//      (`total / chartData.length`). Un tiempo medio de respuesta «de ayer» no
//      significaría nada.
//   2. Las filas con `metrics.value` NULO se DESCARTAN antes de promediar —
//      no se cuentan como cero. Un día sin incidentes no es un día con
//      respuesta instantánea; contarlo como 0 hundiría la media.
//
// Índice `testCaseResolutionStatus`; el filtro por métrica es `nested` porque
// `metrics` es un array anidado. Cuando no hay dato: `--`, no `0s`.
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useMemo } from 'react';
import CustomAreaChart, { type CustomAreaChartData } from './CustomAreaChart';
import { convertMillisecondsToHumanReadableFormat } from './constants';
import type { Series } from './TestCaseStatusAreaChartWidget';

const VALUE_FIELD = 'metrics.value';

export default function IncidentTimeChartWidget({
  series, loading, title, name,
}: { series: Series | null; loading: boolean; title: string; name: string }) {
  const data = useMemo<CustomAreaChartData[]>(
    () => (series?.rows ?? []).reduce<CustomAreaChartData[]>((acc, r) => {
      const raw = r[VALUE_FIELD];
      if (raw === null || raw === undefined || raw === '') return acc;
      acc.push({ timestamp: +r.timestamp, count: +raw });
      return acc;
    }, []).filter(d => Number.isFinite(d.timestamp) && Number.isFinite(d.count)),
    [series],
  );

  const avg = useMemo(() => {
    if (!data.length) return '--';
    const total = data.reduce((a, c) => a + c.count, 0);
    return convertMillisecondsToHumanReadableFormat(total / data.length);
  }, [data]);

  return (
    <Card loading={loading} data-testid={`incident-${name}-time-chart-widget`}>
      <p style={S.title}>{title}</p>
      <p style={S.value}>{avg}</p>
      {series?.error
        ? <p style={S.error}>No disponible — {series.error}</p>
        : <CustomAreaChart
            data={data}
            name={name}
            valueFormatter={convertMillisecondsToHumanReadableFormat}
          />}
    </Card>
  );
}

const S: Record<string, React.CSSProperties> = {
  title: { margin: 0, fontSize: 13, fontWeight: 600 },
  value: { margin: '2px 0 0', fontSize: 24, fontWeight: 600, lineHeight: 1.2 },
  error: { margin: '8px 0 0', fontSize: 11.5, color: '#F24822' },
};
