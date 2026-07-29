/**
 * MATRIZ DE VERBOS — qué admite DuckDB sobre una tabla NATIVA de Carbon.
 *
 * Toda tabla nativa declara un SortOrder ASC sobre __row_index (writer.py:352),
 * y la extensión Iceberg de DuckDB REHÚSA escribir en tablas ordenadas. Medido
 * el 2026-07-29 (D·0):
 *
 *   INSERT → "INSERT into a sorted iceberg table is not supported yet"
 *   UPDATE → "Update on a sorted iceberg table is not supported yet"
 *   DELETE → ✓        MERGE (sin inserción) → ✓
 *
 * ⚠️ POR ESO ESTE HARNESS ES PERMANENTE: esa protección es ACCIDENTAL. No la
 * puso Carbon — la pone una limitación de la extensión, y desaparecerá cuando la
 * implementen. El día que INSERT deje de fallar, un usuario podrá suministrar
 * identidad duplicada o no monótona y NADA lo policía (docs/architecture/
 * duckdb-conformance.md, H1). Re-correr esto tras cada upgrade de DuckDB.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/verb-conformance.ts [datasetId]
 */
import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const DS = process.argv[2] ?? '38b26211-ad93-416d-a1ea-f66aa519b3c5';

(async () => {
  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('id, name, created_by').eq('id', DS).maybeSingle()) as any;
  const T = ds.name;
  const userId = ds.created_by;

  const casos: Array<[string, string]> = [
    ['INSERT', `INSERT INTO ${T} (id) VALUES (999999)`],
    ['UPDATE (0 filas)', `UPDATE ${T} SET observations = observations WHERE 1 = 0`],
    ['DELETE (0 filas)', `DELETE FROM ${T} WHERE 1 = 0`],
    ['MERGE (0 filas)', `MERGE INTO ${T} USING (SELECT 1 AS k) s ON 1 = 0 WHEN MATCHED THEN DO NOTHING`],
  ];

  console.log(`verbos sobre ${T} (tabla nativa, con SortOrder declarado):\n`);
  for (const [nombre, sql] of casos) {
    try {
      const w = await runQuery(sql, { userId }, { writeTarget: T });
      console.log(`  ✓ ${nombre.padEnd(18)} ACEPTADO · rowsAffected=${w.totalRows}`);
    } catch (e: any) {
      const tipo = e instanceof QueryRejectedError ? `RECHAZO-PUERTA(${e.reason})` : 'ERROR-MOTOR';
      console.log(`  ✗ ${nombre.padEnd(18)} ${tipo}: ${String(e.message).replace(/\s+/g, ' ').slice(0, 150)}`);
    }
  }
})();
