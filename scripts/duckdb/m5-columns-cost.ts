/**
 * M5 · ¿QUÉ CUESTA HOY `information_schema.columns`?
 *
 * `buildInfoSchemaRows` enriquece la relación preguntándole al MOTOR
 * (`duckColumns` → `/columns` → `DuckEngine.columns_for`). Y `columns_for` hace un
 * `SELECT * FROM <tabla> LIMIT 0` **por tabla** —el catálogo Iceberg REST es lazy—
 * sobre la ÚNICA conexión serializada del motor.
 *
 * O sea: una consulta a `information_schema.columns` en el SQL Editor carga TODAS
 * las tablas del usuario en el motor y **retiene su lock** mientras dura. Este
 * script lo MIDE en lotes crecientes contra el duck-server real, para que el corte
 * de `duckColumns` en M5 se justifique con un número y no con un principio.
 *
 * SÓLO LECTURA (`LIMIT 0`). Es exactamente lo que el producto ya hace hoy.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/m5-columns-cost.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { duckColumns } from './duck-columns-probe';
import { datasetFqn } from '../../lib/warehouse/query/fqn';

async function main(): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace, workspace_id, view_definition, schema')
    .is('view_definition', null)
    .order('updated_at', { ascending: false })
    .limit(5000);
  if (error) { console.error(error.message); process.exit(1); }

  const tablas = (data ?? []).filter((d: any) => d.iceberg_namespace);
  const ws = tablas.find((t: any) => t.workspace_id)?.workspace_id as string;
  const fqns = tablas.map((t: any) => datasetFqn('lake', t.iceberg_namespace, t.id));

  console.log('═'.repeat(72));
  console.log('M5 · COSTE DEL ENRIQUECIMIENTO POR EL MOTOR');
  console.log('═'.repeat(72));
  console.log(`tablas con namespace : ${fqns.length}`);
  console.log(`workspace del token  : ${ws?.slice(0, 12)}\n`);

  const lotes = [1, 5, 20, fqns.length].filter((n, i, a) => n > 0 && a.indexOf(n) === i);
  for (const n of lotes) {
    const t0 = Date.now();
    try {
      const cols = await duckColumns(fqns.slice(0, n), ws);
      const ms = Date.now() - t0;
      const conPrec = cols.filter((c) => c.numeric_precision != null || c.numeric_scale != null).length;
      const conLen = cols.filter((c) => c.character_maximum_length != null).length;
      console.log(
        `lote ${String(n).padStart(4)} tablas → ${String(ms).padStart(6)} ms · ` +
        `${String(cols.length).padStart(4)} columnas · ` +
        `precisión≠null: ${conPrec} · length≠null: ${conLen}`,
      );
      if (n === fqns.length && cols.length) {
        const tipos = new Map<string, number>();
        for (const c of cols) tipos.set(c.data_type, (tipos.get(c.data_type) ?? 0) + 1);
        console.log('\ntipos que devuelve EL MOTOR (los reales del Parquet/Iceberg):');
        for (const [t, k] of [...tipos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
          console.log(`  ${t.padEnd(28)} ${String(k).padStart(5)}`);
        }
        const muestra = cols.filter((c) => c.numeric_precision != null).slice(0, 5);
        if (muestra.length) {
          console.log('\nmuestra de columnas CON precisión (lo único que el motor añade):');
          for (const c of muestra) {
            console.log(`  ${c.table_name}.${c.column_name} → ${c.data_type} p=${c.numeric_precision} s=${c.numeric_scale}`);
          }
        } else {
          console.log('\n⚠️  NINGUNA columna trae precisión ⇒ el enriquecimiento no añade NADA hoy.');
        }
      }
    } catch (e: any) {
      console.log(`lote ${String(n).padStart(4)} tablas → ERROR tras ${Date.now() - t0} ms: ${e.message}`);
    }
  }
  console.log(`\n${'═'.repeat(72)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
