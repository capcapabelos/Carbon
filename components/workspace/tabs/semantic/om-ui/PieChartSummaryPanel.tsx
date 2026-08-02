'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: SummaryPannel/PieChartSummaryPanel.component.tsx
//       + SummaryPannel/SummaryPieChartCard/SummaryPieChartCard.component.tsx
//       (el nombre del directorio lleva la errata «Pannel» en su repo)
//
// La banda de tres tarjetas que encabeza LAS DOS pestañas nuevas —«Casos de
// Prueba» y «Suites de Pruebas»—: Total de Pruebas · Activos de Datos
// Saludables · Cobertura de activos de datos.
//
// ── De dónde salen los números ───────────────────────────────────────
// De las MISMAS agregaciones que ya sirve `/api/semantic/dq-report` para el
// Resumen (su `DataQualityProvider` hace exactamente eso: monta el panel con
// fetchTestCaseSummary + fetchEntityCoveredWithDQ ×2 + fetchTotalEntityCount).
// No hay endpoint nuevo, y no debe haberlo: si estas tres tarjetas y los
// donuts del Resumen se alimentaran de sitios distintos, acabarían diciendo
// cosas distintas de lo mismo.
//
// Una corrección suya que se conserva: si los activos cubiertos superan el
// total de tablas, el total se sube al de cubiertos. Pasa cuando hay pruebas
// sobre entidades que no son tablas — y sin ese ajuste la cobertura saldría
// por encima del 100%.
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useMemo } from 'react';
import { Cell, Pie, PieChart, Tooltip } from 'recharts';
import { BLUE_2, GREEN_3, GREY_200, RED_3, YELLOW_2, formatNumberWithComma } from './constants';
import { COUNT_FIELD, STATUS_FIELD, pickCount, termsToMap } from './widgetShared';

/** utils/NumberUtils.ts → calculatePercentage(n, d, 2, true). */
function percentage(numerator: number, denominator: number): string {
  if (denominator === 0) return '0%';
  return `${parseFloat(((numerator / denominator) * 100).toFixed(2))}%`;
}

type Rows = { rows: Array<Record<string, string>> } | null;
export interface DqReport {
  coverage: { covered: any[]; total: any[]; error: string | null } | null;
  health: { unhealthy: any[]; covered: any[]; error: string | null } | null;
  status: { rows: any[]; error: string | null } | null;
}

interface Datum { name: string; value: number; color: string }

export default function PieChartSummaryPanel({ report, loading }: { report: DqReport | null; loading: boolean }) {
  const m = useMemo(() => {
    const byStatus = termsToMap((report?.status as Rows)?.rows);
    const success = byStatus.Success ?? 0;
    const failed = byStatus.Failed ?? 0;
    const aborted = byStatus.Aborted ?? 0;

    // Los dos recuentos de `cardinality` llegan en campos con nombre engañoso
    // — es lo mismo que hacen sus widgets de cobertura y salud.
    const totalDQEntities = pickCount(report?.coverage?.covered, 'originEntityFQN');
    const unhealthy = pickCount(report?.health?.unhealthy, 'originEntityFQN');
    let totalEntityCount = pickCount(report?.coverage?.total, 'fullyQualifiedName');
    if (totalDQEntities > totalEntityCount) totalEntityCount = totalDQEntities;

    return {
      totalTests: success + failed + aborted,
      success, failed, aborted,
      totalDQEntities,
      healthy: Math.max(totalDQEntities - unhealthy, 0),
      totalEntityCount,
    };
  }, [report]);

  const testData: Datum[] = [
    { name: 'Éxito', value: m.success, color: GREEN_3 },
    { name: 'Abortado', value: m.aborted, color: YELLOW_2 },
    { name: 'Fallido', value: m.failed, color: RED_3 },
  ];
  const healthyData: Datum[] = [
    { name: 'Saludables', value: m.healthy, color: GREEN_3 },
    { name: 'No saludables', value: Math.max(m.totalDQEntities - m.healthy, 0), color: GREY_200 },
  ];
  const coverageData: Datum[] = [
    { name: 'Cubiertos', value: m.totalDQEntities, color: BLUE_2 },
    { name: 'Sin cubrir', value: Math.max(m.totalEntityCount - m.totalDQEntities, 0), color: GREY_200 },
  ];

  return (
    <div style={S.grid}>
      <SummaryPieChartCard showLegends chartData={testData} isLoading={loading} paddingAngle={2}
        percentage={percentage(m.success, m.totalTests)} title="Total de Pruebas" value={m.totalTests} />
      <SummaryPieChartCard chartData={healthyData} isLoading={loading}
        percentage={percentage(m.healthy, m.totalDQEntities)} title="Activos de Datos Saludables" value={m.healthy} />
      <SummaryPieChartCard chartData={coverageData} isLoading={loading}
        percentage={percentage(m.totalDQEntities, m.totalEntityCount)} title="Cobertura de activos de datos" value={m.totalDQEntities} />
    </div>
  );
}

function SummaryPieChartCard({
  title, value, percentage: pct, chartData, isLoading, showLegends, paddingAngle = 0,
}: {
  title: string; value: number; percentage: string; chartData: Datum[];
  isLoading: boolean; showLegends?: boolean; paddingAngle?: number;
}) {
  return (
    <Card loading={isLoading} style={{ height: '100%' }}>
      <div style={S.cardRow}>
        <div>
          <p style={S.cardTitle}>{title}</p>
          <p style={S.cardValue}>{formatNumberWithComma(value)}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {showLegends && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {chartData.map(item => (
                <span key={item.name} style={S.legend}>
                  <span style={{ ...S.dot, background: item.color }} />
                  {item.name} <b>{formatNumberWithComma(item.value)}</b>
                </span>
              ))}
            </div>
          )}
          <PieChart height={120} width={120}>
            {/* Anillo de fondo: sin él, un panel a cero no pinta nada. */}
            <Pie cx="50%" cy="50%" data={[{ value: 1 }]} dataKey="value" endAngle={-270}
                 innerRadius={45} outerRadius={60} paddingAngle={paddingAngle}
                 pointerEvents="none" startAngle={90} isAnimationActive={false}>
              <Cell fill={GREY_200} />
            </Pie>
            <Pie cx="50%" cy="50%" data={chartData} dataKey="value" endAngle={-270}
                 innerRadius={45} outerRadius={60} paddingAngle={paddingAngle} startAngle={90}>
              {chartData.map(entry => <Cell fill={entry.color} key={entry.name} />)}
            </Pie>
            <Tooltip />
            <text dominantBaseline="middle" textAnchor="middle" x="50%" y="50%"
                  fill="currentColor" fontSize={14} fontWeight={600}>
              {pct}
            </text>
          </PieChart>
        </div>
      </div>
    </Card>
  );
}

// `COUNT_FIELD` y `STATUS_FIELD` se re-exportan porque las pestañas nuevas los
// usan para leer las mismas filas crudas sin re-derivar los nombres de campo.
export { COUNT_FIELD, STATUS_FIELD };

const S: Record<string, React.CSSProperties> = {
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 },
  cardRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  cardTitle: { margin: 0, fontSize: 12.5, fontWeight: 500, color: 'var(--ws-text-tertiary, #8b949e)' },
  cardValue: { margin: '4px 0 0', fontSize: 26, fontWeight: 600, lineHeight: 1.15 },
  legend: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, whiteSpace: 'nowrap' },
  dot: { width: 8, height: 8, borderRadius: 8, display: 'inline-block', flexShrink: 0 },
};
