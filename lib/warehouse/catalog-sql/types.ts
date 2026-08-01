// lib/warehouse/catalog-sql/types.ts
//
// M5 · N1 · EL VOCABULARIO DE TIPOS DE CARBON SQL — nombres Databricks, y la
// precisión DERIVADA en vez de preguntada.
//
// ⚠️ POR QUÉ ESTO NO ES UNA TABLA NUEVA. El censo de M5 (§2.3 del approach) midió
// que había TRES vocabularios a la vez para la misma columna:
//
//   Index dice          →  el lago tiene            →  Databricks publicaría
//   STRING / TEXT /        VARCHAR                     STRING
//   CHARACTER VARYING
//   LONG                   BIGINT                      BIGINT
//   TIMESTAMP              TIMESTAMP WITH TIME ZONE    TIMESTAMP
//   NUMERIC / DECIMAL      DECIMAL(38,9)               DECIMAL
//
// 50 tipos discrepantes en 15 tablas, con los NOMBRES de columna coincidiendo al
// 100 %. O sea: no es que la copia de Index derivara — **es que nunca hubo un
// vocabulario decidido**, y `information_schema` publicaba el tipo del sistema
// ORIGEN, que es un eco del adaptador que sincronizó, no un contrato.
//
// ⭐ Y la traducción NO se inventa aquí: se DERIVA de la misma función que creó el
// tipo físico. `resolveIcebergType` (lib/types/iceberg-types.ts) es el mapeo que el
// worker aplica antes de mandarle el esquema a ml-runner; el token Iceberg que
// devuelve es LITERALMENTE el que tiene la tabla en el lago. Luego:
//
//        raw de Index ──resolveIcebergType──▶ token Iceberg ──aquí──▶ tipo Carbon
//                       (la MISMA función                    (una tabla exacta,
//                        que escribió el lago)                 sin ambigüedad)
//
// Publicar el resultado no es una aproximación: es reproducir la derivación que ya
// ocurrió. Es lo que permite cortar la llamada al motor sin perder un solo dato.
//
// La precisión sigue la regla que Databricks documenta en INFORMATION_SCHEMA.COLUMNS:
//   · NUMERIC_PRECISION — «For base-2 integral numeric types, FLOAT, and DOUBLE, the
//     number of supported bits. For DECIMAL the number of digits, NULL otherwise.»
//   · NUMERIC_SCALE — «For integral numeric types 0, for DECIMAL the number of digits
//     to the right of the decimal point, NULL otherwise.»
//   · CHARACTER_MAXIMUM_LENGTH — «Always NULL, reserved for future use.» ← el campo
//     por el que pagábamos 65,7 s de lock del motor, y que el motor devolvía `null`
//     en las 830 columnas medidas.

import { resolveIcebergType } from '@/lib/types/iceberg-types';

/** Un tipo de Carbon SQL: el nombre publicado + lo que de él se deriva. */
export interface TipoCanonico {
  /** El nombre del vocabulario Carbon (= Databricks). Ej. `STRING`, `BIGINT`. */
  tipo: string;
  /** Bits para los integrales/flotantes, dígitos para DECIMAL, `null` el resto. */
  precision: number | null;
  /** 0 para los integrales, la escala para DECIMAL, `null` el resto. */
  escala: number | null;
}

/**
 * Token Iceberg → tipo de Carbon SQL. Exhaustiva sobre la imagen de
 * `BASE_TYPE_TO_ICEBERG`; `types.test.ts` lo fija recorriendo el mapeo entero, así
 * que un token nuevo no puede aparecer sin que el test lo cace.
 *
 * `decimal(P,S)` no está aquí porque lleva sus parámetros dentro: se parsea.
 */
const ICEBERG_A_CARBON: Record<string, TipoCanonico> = {
  string:      { tipo: 'STRING',        precision: null, escala: null },
  boolean:     { tipo: 'BOOLEAN',       precision: null, escala: null },
  int:         { tipo: 'INT',           precision: 32,   escala: 0 },
  long:        { tipo: 'BIGINT',        precision: 64,   escala: 0 },
  float:       { tipo: 'FLOAT',         precision: 24,   escala: null },
  double:      { tipo: 'DOUBLE',        precision: 53,   escala: null },
  date:        { tipo: 'DATE',          precision: null, escala: null },
  time:        { tipo: 'TIME',          precision: null, escala: null },
  // Iceberg `timestamp` = SIN zona; `timestamptz` = CON. En el vocabulario de
  // Databricks es al revés de como suena: TIMESTAMP lleva zona y TIMESTAMP_NTZ no.
  timestamp:   { tipo: 'TIMESTAMP_NTZ', precision: null, escala: null },
  timestamptz: { tipo: 'TIMESTAMP',     precision: null, escala: null },
  binary:      { tipo: 'BINARY',        precision: null, escala: null },
};

const DECIMAL_RE = /^decimal\(\s*(\d+)\s*,\s*(\d+)\s*\)$/;

/**
 * El tipo canónico de una columna, a partir de lo que Index guarde en
 * `datasets.schema[].type` — sea un BASE_TYPE (`String`, `Long`) o un tipo SQL crudo
 * que se coló del origen (`character varying`, `timestamp without time zone`).
 *
 * Un `type` ausente se trata como `String`, que es lo que ya hacía
 * `resolveIcebergSchema` al escribir: la misma suposición en los dos lados o el
 * publicado no describiría lo escrito.
 *
 * **Degrada VISIBLE, no en silencio.** Un token Iceberg sin fila en la tabla se
 * publica en mayúsculas tal cual —para que se vea en la salida y en el harness— en
 * vez de caer a STRING, que sería mentir sobre el tipo. Que eso no ocurra lo
 * garantiza el test, no la esperanza.
 */
export function tipoCanonico(raw: string | null | undefined): TipoCanonico {
  const token = resolveIcebergType((raw ?? '').trim() || 'String');

  const m = DECIMAL_RE.exec(token);
  if (m) return { tipo: 'DECIMAL', precision: Number(m[1]), escala: Number(m[2]) };

  const conocido = ICEBERG_A_CARBON[token];
  if (conocido) return conocido;

  return { tipo: token.toUpperCase(), precision: null, escala: null };
}

/** Sólo el nombre — para `DESCRIBE` y `SHOW COLUMNS`, que publican el tipo sin
 *  precisión (igual que el `DATA_TYPE` de Databricks, que da el nombre simple y
 *  deja el detalle a `NUMERIC_PRECISION`/`NUMERIC_SCALE`). */
export function nombreTipoCanonico(raw: string | null | undefined): string {
  return tipoCanonico(raw).tipo;
}
