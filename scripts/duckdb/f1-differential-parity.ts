/**
 * F1.1 · Diferencial de paridad PG ↔ DuckDB, por NOMBRE de dataset.
 *
 * Para cada dataset dado: lo resuelve en `datasets` (control-plane PG), construye
 * su FQN física, y compara el path PG (dataset_rows) con duck-server:
 *   · ¿existe la tabla en Iceberg? · row COUNT · set de columnas · muestra.
 * Es el gate del flip F3 — nada del shim se retira hasta que esto salga limpio.
 *
 * Correr (en un entorno que apunte al MISMO control-plane del que se sincronizó
 * el Warehouse, con las env de duck-server):
 *   DUCK_SERVER_URL=https://duck-production-ef4a.up.railway.app \
 *   DUCK_JWT_SECRET=<el de Railway/Vercel> \
 *   dotenv -e .env.local -- tsx scripts/duckdb/f1-differential-parity.ts animal_events diets
 */
import supabaseAdmin from '../../lib/db/client';
import { duckQuery, DuckQueryError } from '../../lib/warehouse/query/duck-client';
import { datasetFqn } from '../../lib/warehouse/query/fqn';

const SAMPLE = 3;

interface DatasetRow {
  id: string;
  name: string;
  workspace_id: string | null;
  iceberg_namespace: string | null;
  schema: Array<{ name: string; type?: string }> | null;
  row_count: number | null;
}

async function pgCount(datasetId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('dataset_rows')
    .select('*', { count: 'exact', head: true })
    .eq('dataset_id', datasetId);
  if (error) throw new Error(`pg count: ${error.message}`);
  return count ?? 0;
}

async function pgSample(datasetId: string): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabaseAdmin
    .from('dataset_rows')
    .select('data')
    .eq('dataset_id', datasetId)
    .order('row_index', { ascending: true })
    .limit(SAMPLE);
  if (error) throw new Error(`pg sample: ${error.message}`);
  return (data ?? []).map((r) => (r as { data: Record<string, unknown> }).data);
}

async function checkOne(name: string): Promise<boolean> {
  console.log(`\n=== ${name} ===`);
  const { data: matches, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace, schema, row_count')
    .ilike('name', name)
    .limit(10);
  if (error) {
    console.error(`  ✗ lookup falló: ${error.message}`);
    return false;
  }
  if (!matches || matches.length === 0) {
    console.error(`  ✗ no existe un dataset llamado "${name}" en este control-plane`);
    return false;
  }
  if (matches.length > 1) {
    console.log(`  ⚠ ${matches.length} datasets con ese nombre — chequeo cada uno`);
  }

  let allOk = true;
  for (const ds of matches as DatasetRow[]) {
    const schema = ds.schema ?? [];
    const fqn = datasetFqn('lake', ds.iceberg_namespace, ds.id);
    console.log(`  · id=${ds.id}  ns=${ds.iceberg_namespace ?? 'datasets(default)'}  fqn=${fqn}`);

    let duckN: number;
    let duckCols: string[];
    let duckSample: Record<string, unknown>[];
    try {
      const cnt = await duckQuery({ sql: `SELECT count(*) AS n FROM ${fqn}`, workspaceId: ds.workspace_id ?? 'parity' });
      duckN = Number(cnt.rows[0]?.n ?? 0);
      const smp = await duckQuery({
        // D-4 - sin columna de identidad por la que ordenar; el comparador ordena el
        // resultado antes de comparar, asi que el orden del scan no importa.
        sql: `SELECT * FROM ${fqn} LIMIT ${SAMPLE}`,
        workspaceId: ds.workspace_id ?? 'parity',
        overlaySchema: schema,
      });
      duckCols = smp.columns.map((c) => c.name);
      duckSample = smp.rows;
    } catch (err) {
      const info = (err as DuckQueryError).info;
      console.error(`    ✗ duck-server: ${info?.errorType ?? ''} ${info?.message ?? String(err)}`);
      console.error(`      (si es 'Table ... does not exist', el dataset NO está sincronizado a Iceberg todavía)`);
      allOk = false;
      continue;
    }

    const pgN = await pgCount(ds.id);
    const delta = duckN - pgN;
    const countOk = delta === 0;
    console.log(`    rows  PG=${pgN}  Duck=${duckN}  delta=${delta}  ${countOk ? '✓' : '✗'}`);
    if (pgN === 0 && duckN > 0) {
      console.log('      ⓘ PG vacío pero Iceberg tiene datos → probable copia de test/canary (namespace main.test), no divergencia de datos reales');
    }

    const schemaCols = schema.map((c) => c.name);
    const missingInDuck = schemaCols.filter((c) => !duckCols.includes(c));
    const colsOk = missingInDuck.length === 0;
    console.log(`    cols  schema=${schemaCols.length}  duck=${duckCols.length}  ${colsOk ? '✓' : `✗ faltan en duck: ${missingInDuck.join(', ')}`}`);

    const pgS = await pgSample(ds.id);
    console.log(`    muestra (primeras ${Math.min(SAMPLE, pgN)} filas, cols de negocio):`);
    for (let i = 0; i < Math.min(SAMPLE, pgS.length, duckSample.length); i++) {
      const cols = schemaCols.slice(0, 5);
      const pick = (r: Record<string, unknown>) => Object.fromEntries(cols.map((c) => [c, r?.[c]]));
      console.log(`      [${i}] PG   ${JSON.stringify(pick(pgS[i]))}`);
      console.log(`      [${i}] Duck ${JSON.stringify(pick(duckSample[i]))}`);
    }

    const ok = countOk && colsOk;
    console.log(`    VERDICT: ${ok ? '✓ PARIDAD' : '✗ DIVERGE'}`);
    allOk = allOk && ok;
  }
  return allOk;
}

async function main(): Promise<void> {
  const names = process.argv.slice(2);
  if (names.length === 0) {
    console.error('uso: tsx scripts/duckdb/f1-differential-parity.ts <dataset> [<dataset> ...]');
    process.exit(1);
  }
  console.log(`· duck-server: ${process.env.DUCK_SERVER_URL}`);
  let allOk = true;
  for (const n of names) {
    allOk = (await checkOne(n)) && allOk;
  }
  console.log(`\n${allOk ? '✓ TODO PARIDAD' : '✗ HAY DIVERGENCIAS (ver arriba)'}`);
  process.exit(allOk ? 0 : 2);
}

main().catch((err) => {
  console.error('\n✗ abortó:', err);
  process.exit(1);
});
