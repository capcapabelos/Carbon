/**
 * GATE en vivo de F4b — un DML por la puerta, ejecutado por DuckDB.
 *
 * Lo que afirma, y que ninguna prueba de "¿se ejecutó?" cubriría:
 *   1. el DML se acepta solo si el destino está DECLARADO y su puerto flipeado;
 *   2. deja UNA txn de ledger, con el verbo correcto y `attributable:false`
 *      (DuckDB no puede estampar la marca de operación en el snapshot);
 *   3. deja la fila de `iceberg_sync_log` sin la que el oráculo de frescura
 *      nunca reporta caught_up;
 *   4. ⭐ `datasets.row_count` guarda el TOTAL, no el delta del DML. Aquí es
 *      donde una implementación ingenua corrompe: un DELETE que afecta a 0
 *      filas escribiría row_count=0 sobre una tabla con datos.
 *
 * El DML es deliberadamente INOCUO (`WHERE 1 = 0`): commitea de verdad en el
 * catálogo sin cambiar una sola fila de negocio.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/dml-gate.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const DS = process.argv[2] ?? '38b26211-ad93-416d-a1ea-f66aa519b3c5';

(async () => {
  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('id, name, created_by, row_count, workspace_id')
    .eq('id', DS).maybeSingle()) as any;
  const userId = ds.created_by;
  console.log(`dataset ${ds.name} · row_count=${ds.row_count} · user=${String(userId).slice(0, 8)}`);

  const antes = (await supabaseAdmin.from('dataset_transactions')
    .select('id', { count: 'exact', head: true }).eq('dataset_id', DS)) as any;

  // 1 · lectura por la puerta (baseline)
  const r0 = await runQuery(`SELECT count(*) AS n FROM ${ds.name}`, { userId });
  console.log('baseline count:', JSON.stringify(r0.rows));

  // 2 · un DML INOCUO: borra lo que no existe. Escribe de verdad (abre commit en
  //     el catálogo) pero no cambia una sola fila de negocio.
  console.log('\n▶ DELETE inocuo por la puerta');
  try {
    const w = await runQuery(
      `DELETE FROM ${ds.name} WHERE 1 = 0`,
      { userId },
      { writeTarget: ds.name },
    );
    console.log('  ✓ aceptado · rowsAffected =', w.totalRows, '· txn =', w.commit?.transactionId?.slice(0, 8));
  } catch (e: any) {
    console.log(`  ✗ ${e instanceof QueryRejectedError ? `RECHAZO(${e.reason})` : 'ERROR'}: ${e.message}`);
    process.exit(1);
  }

  const despues = (await supabaseAdmin.from('dataset_transactions')
    .select('id', { count: 'exact', head: true }).eq('dataset_id', DS)) as any;
  console.log(`\n  ledger: ${antes.count} → ${despues.count}`);

  const { data: txn } = (await supabaseAdmin.from('dataset_transactions')
    .select('id, type, status, row_count, metadata').eq('dataset_id', DS)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()) as any;
  console.log('  última txn:', JSON.stringify({ type: txn?.type, status: txn?.status, rows: txn?.row_count, attributable: txn?.metadata?.attributable, engine: txn?.metadata?.engine }));

  const { data: log } = (await supabaseAdmin.from('iceberg_sync_log')
    .select('pg_transaction_id, status, rows, iceberg_snapshot_id')
    .eq('pg_transaction_id', txn?.id).maybeSingle()) as any;
  console.log('  sync_log:', JSON.stringify(log));

  const { data: ds2 } = (await supabaseAdmin.from('datasets').select('row_count').eq('id', DS).maybeSingle()) as any;
  console.log('  datasets.row_count:', ds2?.row_count);

  const r1 = await runQuery(`SELECT count(*) AS n FROM ${ds.name}`, { userId });
  console.log('\n  count final:', JSON.stringify(r1.rows));
})();
