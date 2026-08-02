'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: ChartWidgets/EntityHealthStatusPieChartWidget
// Donut «Activos de Datos Saludables».
// Su lógica literal: unhealthy = fetchEntityCoveredWithDQ(unhealthy=TRUE),
// total = fetchEntityCoveredWithDQ(unhealthy=false), healthy = total-unhealthy.
// `unhealthy` en el filtro ES es terms testCaseStatus.keyword ∈ [Failed,Aborted].
// ═══════════════════════════════════════════════════════════════════
import { Card, Typography } from 'antd';
import React, { useMemo } from 'react';
import CustomPieChart from './CustomPieChart';
import { GREEN_3, RED_3, formatNumberWithComma } from './constants';
import { WidgetHeader, pickCount } from './widgetShared';

export default function EntityHealthStatusPieChartWidget(
  { rows, loading }: { rows: { unhealthy: any[]; covered: any[]; error: string | null } | null; loading: boolean },
) {
  const { unhealthy, healthy, total } = useMemo(() => {
    const u = pickCount(rows?.unhealthy, 'originEntityFQN');
    const t = pickCount(rows?.covered, 'originEntityFQN');
    return { unhealthy: u, healthy: Math.max(t - u, 0), total: t };
  }, [rows]);

  return (
    <Card loading={loading}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <WidgetHeader color={GREEN_3} label="Activos de Datos Saludables" glyph="heart" />
        <CustomPieChart
          showLegends
          name="entity-health"
          data={[
            { name: 'Saludable', value: healthy, color: GREEN_3 },
            { name: 'No Saludable', value: unhealthy, color: RED_3 },
          ]}
          label={
            <>
              <Typography.Text style={{ fontSize: 11, opacity: 0.7 }}>Entidades</Typography.Text>
              <Typography.Text style={{ fontSize: 20, fontWeight: 600 }}>{formatNumberWithComma(total)}</Typography.Text>
            </>
          }
        />
      </div>
    </Card>
  );
}
