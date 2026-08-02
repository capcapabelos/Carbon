'use client';
// Helpers comunes a los widgets portados de OpenMetadata.
// ⚠️ La forma exacta de las filas de una agregación `terms` NO se ha podido
// verificar todavía: la instancia no tiene datos y devuelve `[]`. Estas
// funciones son defensivas a propósito y llevan la clave del bucket como
// parámetro, para que ajustarlas cuando lleguen datos sea una línea.
import React from 'react';

/** Agregación `cardinality`: una fila, el recuento en un campo con nombre
 *  engañoso (`originEntityFQN`, `fullyQualifiedName`). Literal del original. */
export function pickCount(rows: any[] | undefined, field: string): number {
  if (!rows?.length) return 0;
  const raw = rows[0]?.[field];
  const n = parseInt(String(raw ?? '0'), 10);
  return Number.isFinite(n) ? n : 0;
}

/** Agregación `terms`. VERIFICADO contra la instancia viva: las filas NO se
 *  indexan por el `bucketName` de la spec, sino por el **nombre del campo**
 *  agregado, y el recuento viene en `document_count`. La `metadata` de la
 *  respuesta lo dice:
 *    keys: ["sterms#status"], dimensions: ["testCaseResult.testCaseStatus"],
 *    metrics: ["document_count"]
 *  ⇒ fila = { "testCaseResult.testCaseStatus": "Success", "document_count": "5" }
 *  Suponer que la clave era `status` habría dado ceros silenciosos en cuanto
 *  hubiera datos — el peor fallo posible en una pantalla de salud. */
export const STATUS_FIELD = 'testCaseResult.testCaseStatus';
export const DIMENSION_FIELD = 'dataQualityDimension';
export const COUNT_FIELD = 'document_count';

export function termsToMap(rows: any[] | undefined, field = STATUS_FIELD): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows ?? []) {
    const key = r?.[field];
    if (key == null) continue;
    out[String(key)] = parseInt(String(r?.[COUNT_FIELD] ?? 0), 10) || 0;
  }
  return out;
}

export function WidgetHeader({ color, label, glyph }: { color: string; label: string; glyph: 'db' | 'heart' | 'list' | 'target' }) {
  const paths: Record<string, React.ReactNode> = {
    db: <><path d="M2 4.5C2 3.1 4.7 2 8 2s6 1.1 6 2.5S11.3 7 8 7 2 5.9 2 4.5Z" /><path d="M2 4.5v7C2 12.9 4.7 14 8 14s6-1.1 6-2.5v-7" /></>,
    heart: <path d="M8 13.5S2.5 10.2 2.5 6.4A3 3 0 0 1 8 4.8a3 3 0 0 1 5.5 1.6c0 3.8-5.5 7.1-5.5 7.1Z" />,
    list: <><path d="M6 4h8M6 8h8M6 12h8" /><path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" /></>,
    target: <><circle cx="8" cy="8" r="5.5" /><circle cx="8" cy="8" r="2" /></>,
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
      <span style={{ display: 'inline-flex', width: 26, height: 26, borderRadius: 7, background: `${color}22`,
                     alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.5"
             strokeLinecap="round" strokeLinejoin="round">{paths[glyph]}</svg>
      </span>
      <span style={{ fontWeight: 500, fontSize: 14 }}>{label}</span>
    </div>
  );
}
