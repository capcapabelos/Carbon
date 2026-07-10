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

/** Namespace en el que nació toda tabla nativa pre-D3 (LEGACY_NATIVE_NAMESPACE
 *  en writer.py). `datasets.iceberg_namespace` NULL ⇒ este default. */
export const DEFAULT_ICEBERG_NAMESPACE = 'datasets';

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
  const ns = namespace && namespace.trim() ? namespace : DEFAULT_ICEBERG_NAMESPACE;
  return `${catalogAlias}."${ns}"."${datasetTableName(datasetId)}"`;
}
