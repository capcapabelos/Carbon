'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: ChartWidgets/DataAssetsCoveragePieChartWidget (140 líneas)
// Donut «Cobertura de activos de datos».
//
// DESVIACIÓN DELIBERADA respecto al original: allí cada widget hace su propia
// petición; aquí los datos llegan por props porque la vista los pide UNA vez.
// Cuatro widgets × 2 llamadas cada uno serían 8 idas al servidor para pintar
// una sola pantalla.
//
// La lógica de cálculo SÍ es literal, incluidas sus dos rarezas — que no se
// habrían adivinado leyendo sólo la API:
//   · el recuento viaja en campos llamados `originEntityFQN` / `fullyQualifiedName`
//   · si covered > total, el original PISA el total con covered (defensa contra
//     que las dos agregaciones se midan en instantes distintos)
// ═══════════════════════════════════════════════════════════════════
import { Card, Typography } from 'antd';
import React, { useMemo } from 'react';
import CustomPieChart from './CustomPieChart';
import { GREEN_3, RED_3, formatNumberWithComma } from './constants';
import { WidgetHeader, pickCount } from './widgetShared';
// Hoja de antd SIN su reset global (scripts/semantic/scope-antd-css.mjs).
// Se importa aquí y no en el layout raíz para que viaje en el chunk de esta
// pestaña: quien no abra Observabilidad no se descarga 541 KB de CSS.
import './antd-scoped.css';

interface Props {
  rows: { covered: unknown[]; total: unknown[]; error: string | null } | null;
  loading: boolean;
}

export default function DataAssetsCoveragePieChartWidget({ rows, loading }: Props) {
  const { covered, notCovered, total } = useMemo(() => {
    const c = pickCount(rows?.covered, 'originEntityFQN');
    let t = pickCount(rows?.total, 'fullyQualifiedName');
    if (c > t) t = c;                                   // literal del original
    return { covered: c, notCovered: Math.max(t - c, 0), total: t };
  }, [rows]);

  return (
    <Card loading={loading}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <WidgetHeader color="#2E9CFF" label="Cobertura de activos de datos" glyph="db" />
        <CustomPieChart
          showLegends
          name="data-assets-coverage"
          data={[
            { name: 'Cubierto', value: covered, color: GREEN_3 },
            { name: 'No cubierto', value: notCovered, color: RED_3 },
          ]}
          label={
            <>
              <Typography.Text style={{ fontSize: 11, opacity: 0.7 }}>Tablas</Typography.Text>
              <Typography.Text style={{ fontSize: 20, fontWeight: 600 }}>
                {formatNumberWithComma(total)}
              </Typography.Text>
            </>
          }
        />
      </div>
    </Card>
  );
}
