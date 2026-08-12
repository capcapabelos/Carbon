// lib/governance/schema-reconcile.ts
// ============================================================================
// ⭐⭐⭐ P·5 · RECONCILIAR EL ESQUEMA DE INDEX TRAS UN DDL.
// ============================================================================
//
// ── Por qué existe ──────────────────────────────────────────────────────────
//
// Index guarda **su propia copia** del esquema de cada tabla (`datasets.schema`,
// `column_count`, `dataset_schema_versions`), y de ella comen los pickers de datos, el
// linaje, la UI del Warehouse y la ontología. Medido el 2026-08-12: esa copia sólo se
// escribe **cuando la tabla nace** (`table-materialise.ts`) o desde los caminos de
// **ingesta** (`dataset-writer`, `/api/datasets/ingest`, `fileBackedDatasetUpload`).
// **Ninguno es el editor SQL.**
//
// ⇒ Sin esto, un `ALTER TABLE … ADD COLUMN` desde el editor dejaría **Iceberg con 8
// columnas e Index diciendo 7**, y todo el producto enseñaría un esquema rancio **sin
// que nada falle**. Un verbo sin su reconciliación no es un verbo nuevo: es una
// mentira nueva.
//
// ── ⚠️⚠️ POR QUÉ SE FUSIONA Y NO SE SOBRESCRIBE ────────────────────────────
//
// La tentación es leer el esquema del motor y machacar `datasets.schema`. **Destruye
// información**, y está medido: la copia de Index lleva `isPrimaryKey`, que el motor
// no conoce, y además **los tipos vienen en dos vocabularios distintos** según cómo
// nació la tabla — `CHARACTER VARYING` (ingesta por PG) frente a `String` (nativa).
// Machacar convertiría un `ALTER` inocente en una reescritura silenciosa del esquema
// entero de la tabla.
//
// ⇒ Se FUSIONA por nombre de columna: las que ya estaban conservan su fila tal cual;
// las nuevas se añaden; las que el motor ya no reporta se quitan. El orden lo manda el
// motor, que es quien tiene la verdad.

import supabaseAdmin from '@/lib/db/client';

export interface ColumnaIndex {
  name: string;
  type: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
  [k: string]: unknown;
}

/** Una columna tal y como la reporta el motor (`DESCRIBE`). */
export interface ColumnaDelMotor { name: string; type: string }

export interface ResultadoReconciliacion {
  cambiado: boolean;
  antes: number;
  despues: number;
  anadidas: string[];
  quitadas: string[];
}

/**
 * Fusiona el esquema del motor sobre la copia de Index.
 *
 * Función **pura**: se prueba sin red y es donde vive la regla. El acceso a la base
 * queda fuera, en `reconciliarEsquemaDeDataset`.
 */
export function fusionarEsquema(
  actual: ColumnaIndex[],
  delMotor: ColumnaDelMotor[],
): { schema: ColumnaIndex[]; anadidas: string[]; quitadas: string[] } {
  const porNombre = new Map(actual.map((c) => [String(c.name).toLowerCase(), c]));
  const vistas = new Set<string>();
  const schema: ColumnaIndex[] = [];
  const anadidas: string[] = [];

  for (const m of delMotor) {
    const clave = String(m.name).toLowerCase();
    vistas.add(clave);
    const previa = porNombre.get(clave);
    if (previa) {
      // ⭐ Se conserva la fila ENTERA de Index — incluido `isPrimaryKey` y su
      // vocabulario de tipos. El motor no sabe de claves primarias, y su vocabulario
      // no es «más correcto»: es otro. Cambiarlo aquí sería una migración encubierta.
      schema.push(previa);
    } else {
      schema.push({ name: m.name, type: m.type, nullable: true });
      anadidas.push(m.name);
    }
  }

  const quitadas = actual
    .map((c) => String(c.name))
    .filter((n) => !vistas.has(n.toLowerCase()));

  return { schema, anadidas, quitadas };
}

/**
 * Reconcilia la copia de Index de un dataset con el esquema que reporta el motor.
 *
 * ⚠️ **No lanza.** La escritura en Iceberg YA se commiteó cuando esto corre: hacer
 * fallar la petición aquí le diría al usuario que su `ALTER` no funcionó cuando sí
 * funcionó. Se registra el fallo y se devuelve `cambiado: false` — que es información,
 * no silencio.
 */
export async function reconciliarEsquemaDeDataset(
  datasetId: string,
  delMotor: ColumnaDelMotor[],
): Promise<ResultadoReconciliacion> {
  const vacio: ResultadoReconciliacion = { cambiado: false, antes: 0, despues: 0, anadidas: [], quitadas: [] };
  if (!datasetId || delMotor.length === 0) return vacio;

  const { data, error } = await supabaseAdmin
    .from('datasets').select('id, schema, column_count').eq('id', datasetId).maybeSingle();
  if (error || !data) {
    console.log(`[schema-reconcile] no se pudo leer el dataset ${datasetId}: ${error?.message ?? 'no existe'}`);
    return vacio;
  }

  const actual: ColumnaIndex[] = Array.isArray((data as any).schema) ? (data as any).schema : [];
  const { schema, anadidas, quitadas } = fusionarEsquema(actual, delMotor);
  if (anadidas.length === 0 && quitadas.length === 0 && schema.length === actual.length) {
    return { ...vacio, antes: actual.length, despues: actual.length };
  }

  const { error: errU } = await supabaseAdmin
    .from('datasets')
    .update({ schema: schema as never, column_count: schema.length })
    .eq('id', datasetId);
  if (errU) {
    console.log(`[schema-reconcile] no se pudo actualizar ${datasetId}: ${errU.message}`);
    return { ...vacio, antes: actual.length, despues: actual.length };
  }

  console.log(
    `[schema-reconcile] ${datasetId}: ${actual.length} → ${schema.length} columnas` +
    `${anadidas.length ? ` · +[${anadidas.join(', ')}]` : ''}${quitadas.length ? ` · -[${quitadas.join(', ')}]` : ''}`,
  );
  return { cambiado: true, antes: actual.length, despues: schema.length, anadidas, quitadas };
}
