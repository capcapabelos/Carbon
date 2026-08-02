'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: ChartWidgets/IncidentTypeAreaChartWidget
// Dos de las CUATRO piezas de «Métricas de Incidentes»:
// «Incidentes Abiertos» (resolución = New) y «Incidentes Resueltos» (Resolved).
//
// Índice `testCaseResolutionStatus`, agregación
//   byDay:date_histogram + newIncidents:cardinality:field=stateId
// ⇒ el recuento viaja en `stateId`. `stateId` es el identificador del ciclo de
// vida de UN incidente: contar sus valores distintos por día es contar
// incidentes, no transiciones — por eso `cardinality` y no `value_count`.
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useMemo } from 'react';
import CustomAreaChart, { type CustomAreaChartData } from './CustomAreaChart';
import type { Series } from './TestCaseStatusAreaChartWidget';

export default function IncidentTypeAreaChartWidget({
  series, loading, title, name,
}: { series: Series | null; loading: boolean; title: string; name: string }) {
  const data = useMemo<CustomAreaChartData[]>(
    () => (series?.rows ?? [])
      .map(r => ({ timestamp: +r.timestamp, count: +r.stateId }))
      .filter(d => Number.isFinite(d.timestamp)),
    [series],
  );

  const latest = data.length ? data[data.length - 1].count : 0;

  return (
    <Card loading={loading} data-testid={`incident-${name}-type-area-chart-widget-container`}>
      <p style={S.title}>{title}</p>
      <p style={S.value}>{Number.isFinite(latest) ? latest : 0}</p>
      {series?.error
        ? <p style={S.error}>No disponible — {series.error}</p>
        : <CustomAreaChart data={data} name={name} />}
    </Card>
  );
}

const S: Record<string, React.CSSProperties> = {
  title: { margin: 0, fontSize: 13, fontWeight: 600 },
  value: { margin: '2px 0 0', fontSize: 24, fontWeight: 600, lineHeight: 1.2 },
  error: { margin: '8px 0 0', fontSize: 11.5, color: '#F24822' },
};
