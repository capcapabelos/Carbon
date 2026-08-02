'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: ChartWidgets/TestCaseStatusAreaChartWidget
// Una de las TRES series de la tarjeta «Estado de Casos de Prueba»
// (Éxito · Abortado · Fallido).
//
// El dato es literal del suyo, incluido el detalle que no se adivina:
//   índice `testCaseResult` (ejecuciones, no pruebas)
//   agg    byDay:date_histogram + newIncidents:cardinality:testCase.fullyQualifiedName
//   ⇒ el recuento viaja en un campo llamado `testCase.fullyQualifiedName`,
//     no en `newIncidents`. Mismo patrón que `originEntityFQN` en la cobertura:
//     las filas se indexan por el CAMPO agregado, no por el `bucketName`.
//
// La cifra grande es `last(chartData).count` — el ÚLTIMO día del rango, no la
// suma. Es su decisión de producto y se respeta: la tarjeta responde «cuántos
// hay hoy», y el área de debajo cuenta cómo se ha llegado.
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useMemo } from 'react';
import CustomAreaChart, { type CustomAreaChartData } from './CustomAreaChart';
import type { AreaChartColorScheme } from './constants';

export interface Series { rows: Array<Record<string, string>>; error: string | null }

/** El campo del recuento en la respuesta de la agregación. */
const COUNT_FIELD = 'testCase.fullyQualifiedName';

export default function TestCaseStatusAreaChartWidget({
  series, loading, title, name, colorScheme,
}: {
  series: Series | null;
  loading: boolean;
  title: string;
  name: string;
  colorScheme: AreaChartColorScheme;
}) {
  const data = useMemo<CustomAreaChartData[]>(
    () => (series?.rows ?? []).map(r => ({
      timestamp: +r.timestamp,
      count: +r[COUNT_FIELD],
    })).filter(d => Number.isFinite(d.timestamp)),
    [series],
  );

  const latest = data.length ? data[data.length - 1].count : 0;

  return (
    <Card loading={loading} data-testid={`test-case-${name}-area-chart-widget`}>
      <p style={S.title}>{title}</p>
      <p style={S.value}>{Number.isFinite(latest) ? latest : 0}</p>
      {series?.error
        ? <p style={S.error}>No disponible — {series.error}</p>
        : <CustomAreaChart colorScheme={colorScheme} data={data} name={name} />}
    </Card>
  );
}

const S: Record<string, React.CSSProperties> = {
  title: { margin: 0, fontSize: 13, fontWeight: 600 },
  value: { margin: '2px 0 0', fontSize: 24, fontWeight: 600, lineHeight: 1.2 },
  error: { margin: '8px 0 0', fontSize: 11.5, color: '#F24822' },
};
