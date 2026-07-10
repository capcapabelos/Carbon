/**
 * Diagnóstico de colisión de nombres: lista TODOS los datasets con un nombre
 * dado + su conteo real en `dataset_rows` (lo que lee el shim del SQL Editor) vs
 * `datasets.row_count`. Explica por qué el editor puede devolver 0 filas para
 * una tabla que "tiene datos" (el shim lee dataset_rows, que puede estar vacío
 * porque los datos migraron a Iceberg, o porque resuelve a otra copia del nombre).
 *
 *   dotenv -e .env.local -- npx tsx scripts/duckdb/diag-dataset-name.ts animal_events
 */
import supabaseAdmin from '../../lib/db/client';

async function main(): Promise<void> {
  const name = process.argv[2] ?? 'animal_events';
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, created_by, workspace_id, iceberg_namespace, updated_at, row_count')
    .ilike('name', name)
    .order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  console.log(`Datasets llamados "${name}" (más reciente primero — el editor elige el 1º por created_by):\n`);
  for (const ds of data ?? []) {
    const { count } = await supabaseAdmin
      .from('dataset_rows')
      .select('*', { count: 'exact', head: true })
      .eq('dataset_id', ds.id);
    console.log(
      `  updated=${ds.updated_at}\n    id=${ds.id}  ns=${ds.iceberg_namespace ?? 'datasets(default)'}\n    created_by=${ds.created_by}  ws=${ds.workspace_id}\n    datasets.row_count=${ds.row_count}   dataset_rows(shim lee esto)=${count}\n`,
    );
  }
}

main().catch((err) => {
  console.error('✗', err);
  process.exit(1);
});
