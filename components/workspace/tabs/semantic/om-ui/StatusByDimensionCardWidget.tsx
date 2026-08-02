'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: ChartWidgets/StatusByDimensionCardWidget + StatusCardWidget
// «Dimensiones de Datos»: una tarjeta por dimensión con Éxito/Fallido/Abortado.
// Agregación literal (dos niveles):
//   bucketName=dimension:aggType=terms:field=dataQualityDimension,
//   bucketName=status:aggType=terms:field=testCaseResult.testCaseStatus
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useMemo } from 'react';
import { GREEN_3, RED_3, YELLOW_2 } from './constants';
import { COUNT_FIELD, DIMENSION_FIELD, STATUS_FIELD, WidgetHeader } from './widgetShared';

/** Las dimensiones que OM define — las OCHO de `DataQualityDimensions`, no
 *  cuatro. Con cuatro, las pruebas etiquetadas como Unicidad, Validez, SQL o
 *  «Sin dimensión» desaparecían de esta tarjeta sin decir nada: exactamente el
 *  cero silencioso que este port intenta evitar.
 *  `NoDimension` va al final, como en su `moveItemsToEnd(DIMENSIONS_DATA)`.
 *  Se listan SIEMPRE, aunque no haya datos: una dimensión ausente significa
 *  «cero pruebas», no «no existe».
 *  ⚠️ Su locale es-ES traduce «Completeness» e «Integrity» las DOS como
 *  «Integridad». Es una colisión suya; se conserva la etiqueta literal y se
 *  desambigua con el `title`, porque inventar una traducción rompería la
 *  correspondencia con su pantalla — que es lo que hace comparable el port. */
const DIMENSIONS: Array<{ key: string; label: string }> = [
  { key: 'Accuracy',     label: 'Precisión' },
  { key: 'Completeness', label: 'Integridad' },
  { key: 'Consistency',  label: 'Consistencia' },
  { key: 'Integrity',    label: 'Integridad' },
  { key: 'SQL',          label: 'SQL' },
  { key: 'Uniqueness',   label: 'Unicidad' },
  { key: 'Validity',     label: 'Validez' },
  { key: 'NoDimension',  label: 'Sin dimensión' },
];

export default function StatusByDimensionCardWidget(
  { rows, loading }: { rows: { rows: any[]; error: string | null } | null; loading: boolean },
) {
  const byDimension = useMemo(() => {
    const acc: Record<string, { Success: number; Failed: number; Aborted: number }> = {};
    for (const d of DIMENSIONS) acc[d.key] = { Success: 0, Failed: 0, Aborted: 0 };
    for (const r of rows?.rows ?? []) {
      // Nombres de campo VERIFICADOS contra la respuesta real, no supuestos.
      const dim = String(r?.[DIMENSION_FIELD] ?? '');
      const st = String(r?.[STATUS_FIELD] ?? '') as 'Success' | 'Failed' | 'Aborted';
      if (!acc[dim] || !(st in acc[dim])) continue;
      acc[dim][st] = parseInt(String(r?.[COUNT_FIELD] ?? 0), 10) || 0;
    }
    return acc;
  }, [rows]);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
      {DIMENSIONS.map(d => {
        const s = byDimension[d.key];
        const total = s.Success + s.Failed + s.Aborted;
        return (
          <Card key={d.key} loading={loading} size="small">
            <span title={d.key}>
              <WidgetHeader color="#2E9CFF" label={d.label} glyph="target" />
            </span>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
              <span style={{ fontSize: 24, fontWeight: 600 }}>{total}</span>
              <span style={{ display: 'flex', gap: 5 }}>
                <Pill n={s.Success} color={GREEN_3} />
                <Pill n={s.Failed} color={RED_3} />
                <Pill n={s.Aborted} color={YELLOW_2} />
              </span>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

const Pill = ({ n, color }: { n: number; color: string }) => (
  <span style={{ fontSize: 11, fontWeight: 600, color, background: `${color}22`,
                 borderRadius: 4, padding: '1px 7px', minWidth: 22, textAlign: 'center' }}>{n}</span>
);
