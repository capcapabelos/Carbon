'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: ChartWidgets/TestCaseStatusPieChartWidget
// Donut «Resultados del caso de prueba».
// Agregación literal: bucketName=status:aggType=terms:field=testCaseResult.testCaseStatus
// ═══════════════════════════════════════════════════════════════════
import { Card, Typography } from 'antd';
import React, { useMemo } from 'react';
import CustomPieChart from './CustomPieChart';
import { GREEN_3, RED_3, YELLOW_2, formatNumberWithComma } from './constants';
import { WidgetHeader, termsToMap } from './widgetShared';

export default function TestCaseStatusPieChartWidget(
  { rows, loading }: { rows: { rows: any[]; error: string | null } | null; loading: boolean },
) {
  const { data, total } = useMemo(() => {
    const m = termsToMap(rows?.rows);
    const success = m.Success ?? 0, failed = m.Failed ?? 0, aborted = m.Aborted ?? 0;
    return {
      data: [
        { name: 'Éxito', value: success, color: GREEN_3 },
        { name: 'Fallido', value: failed, color: RED_3 },
        { name: 'Abortado', value: aborted, color: YELLOW_2 },
      ],
      total: success + failed + aborted,
    };
  }, [rows]);

  return (
    <Card loading={loading}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <WidgetHeader color="#7147E8" label="Resultados del caso de prueba" glyph="list" />
        <CustomPieChart
          showLegends
          name="test-case-status"
          data={data}
          label={
            <>
              <Typography.Text style={{ fontSize: 11, opacity: 0.7 }}>Pruebas</Typography.Text>
              <Typography.Text style={{ fontSize: 20, fontWeight: 600 }}>{formatNumberWithComma(total)}</Typography.Text>
            </>
          }
        />
      </div>
    </Card>
  );
}
