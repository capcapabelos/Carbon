// lib/warehouse/query/fqn.ts
//
// Resolución del nombre lógico de un dataset → coordenada FÍSICA en el catálogo
// DuckDB/Iceberg (`<catalog>.<namespace>.ds_<id>`). Node PRE-CUALIFICA los FROM
// del SQL Editor antes de mandarlos a duck-server (decisión 2026-07-09: datasets
// = SSOT de nombres; duck-server no resuelve nombres lógicos).
//
// La fórmula del nombre de tabla DEBE espejar `native_table_identifier` en
// services/ml-runner/app/lakehouse/writer.py:419 —
//   f"{namespace}.ds_{dataset_id.replace('-', '')}"
// — que es la única fórmula con la que las tablas nativas nacen. No divergir.

/** Namespace en el que nació toda tabla nativa pre-D3 (LEGACY_NATIVE_NAMESPACE en
 *  writer.py), cuando NO hay env. Es el suelo, no la resolución — usa
 *  `defaultIcebergNamespace()`. */
export const LEGACY_NATIVE_NAMESPACE = 'datasets';

/**
 * EL default de namespace del Warehouse — UNA sola resolución para TODO motor.
 *
 * ⚠️ Esto existe porque en F3 (2026-07-28) se verificó una DIVERGENCIA VIVA de la
 * cintura: este fichero (el path **DuckDB**) hardcodeaba `'datasets'` **sin leer el
 * env**, mientras 11 sitios del resto del stack derivan el default de
 * `LAKEHOUSE_NAMESPACE` (`lib/compute/junction.ts:89`, `read-client.ts:89,227`,
 * `ingest-client.ts:59`, `iceberg-native-write.ts:105`, `checksum-client.ts:49`,
 * `fanout-client.ts:92,118,161`, `lakehouse-landing.ts:18`, `sync-worker.ts:27`; y
 * en Python `routers/lakehouse.py:479,653`). Con el env puesto a cualquier cosa que
 * no fuera `datasets`, **DuckDB y ml-runner resolvían tablas físicas DISTINTAS para
 * el mismo dataset — en silencio**. Estaba latente sólo porque el env vale hoy
 * `datasets`; pero es un knob soportado que 11 sitios respetan y uno ignoraba.
 *
 * La cintura estrecha exige UNA definición. Blindado por
 * `fqn-conformance.test.ts` (§D del execution-map · junction-f3-equivalence.md §4).
 *
 * NB: se lee en cada llamada (no se cachea en un `const` de módulo) para que un
 * test que ajuste el entorno vea el cambio — cachearlo fue justo la forma que tomó
 * la divergencia original.
 */
export function defaultIcebergNamespace(): string {
  const fromEnv = process.env.LAKEHOUSE_NAMESPACE;
  return fromEnv && fromEnv.trim() ? fromEnv.trim() : LEGACY_NATIVE_NAMESPACE;
}

/** @deprecated Usa `defaultIcebergNamespace()` — esta constante ignora el env y fue
 *  el origen de la divergencia cross-engine. Se conserva sólo como el suelo literal. */
export const DEFAULT_ICEBERG_NAMESPACE = LEGACY_NATIVE_NAMESPACE;

/** Nombre físico de la tabla Iceberg de un dataset — `ds_<id sin guiones>`. */
export function datasetTableName(datasetId: string): string {
  return `ds_${datasetId.replace(/-/g, '')}`;
}

/**
 * FQN física para DuckDB: `<catalogAlias>."<namespace>"."ds_<id>"`.
 * `catalogAlias` = cómo se llama el catálogo adjunto en duck-server (default 'lake').
 *
 * El namespace VA CITADO: los namespaces Iceberg reales son MULTI-NIVEL (p.ej.
 * `main.default`), y DuckDB los expone como UN schema cuyo nombre contiene el
 * punto — sin citar, `lake.main.default.ds_x` son 4 partes y el parser lanza
 * `NameListToString NOT IMPLEMENTED`. Citado (`lake."main.default".ds_x`)
 * resuelve. Verificado contra el Warehouse de prod (2026-07-09).
 */
export function datasetFqn(
  catalogAlias: string,
  namespace: string | null | undefined,
  datasetId: string,
): string {
  const ns = namespace && namespace.trim() ? namespace : defaultIcebergNamespace();
  return `${catalogAlias}."${ns}"."${datasetTableName(datasetId)}"`;
}
