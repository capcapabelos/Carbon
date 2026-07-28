/**
 * Exposición al MIRROR DESTRUCTIVO — diagnóstico de la cadena de pérdida de datos.
 *
 * El poller PG→Iceberg publica haciendo un OVERWRITE de la tabla Iceberg con lo que
 * haya en `dataset_rows`. Un dataset con sink `iceberg_native` deja `dataset_rows`
 * VACÍO a propósito. Si una transacción suya llega al mirror sin el sello de sink
 * —lo que ocurría con toda txn nacida en `pipeline_build_transactions`, tabla que ni
 * siquiera tiene columna `metadata`— se publica un overwrite de CERO filas y el
 * snapshot de R2 se pierde.
 *
 * Este script NO escribe nada. Responde tres preguntas:
 *   1. ¿Qué datasets están EXPUESTOS ahora mismo (dataset_rows vacío + row_count>0)?
 *   2. ¿Los habría dejado pasar el `is_native` VIEJO (por-txn) y los para el NUEVO
 *      (por-dataset)?
 *   3. ¿Hay EVIDENCIA de daño ya ocurrido — publicaciones de 0 filas registradas?
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/iceberg-mirror-exposure.ts
 */
import supabaseAdmin from '../../lib/db/client';

interface Row { [k: string]: any }

async function main(): Promise<void> {
  console.log('═══ Exposición al mirror destructivo (PG→Iceberg) ═══\n');

  // ── 1 · Datasets que escriben NATIVO (sus filas viven en R2, no en PG) ──
  const { data: nativeTxns } = await supabaseAdmin
    .from('dataset_transactions')
    .select('dataset_id, metadata')
    .limit(5000);
  const nativeDatasets = new Set<string>();
  for (const t of (nativeTxns ?? []) as Row[]) {
    if (t.metadata?.sink === 'iceberg_native') nativeDatasets.add(t.dataset_id);
  }
  console.log(`Datasets con ≥1 escritura iceberg_native: ${nativeDatasets.size}`);

  if (nativeDatasets.size === 0) {
    console.log('\n✅ Ningún dataset ha escrito nativo todavía: exposición nula.');
    return;
  }

  // ── 2 · De esos, ¿cuáles tienen dataset_rows VACÍO pero declaran filas? ──
  //    Ése es exactamente el estado que un overwrite destruiría.
  const expuestos: Array<{ id: string; name: string; declared: number; pgRows: number }> = [];
  for (const id of nativeDatasets) {
    const { data: ds } = await supabaseAdmin
      .from('datasets').select('name, row_count').eq('id', id).maybeSingle();
    if (!ds) continue;
    const { count } = await supabaseAdmin
      .from('dataset_rows').select('*', { count: 'exact', head: true }).eq('dataset_id', id);
    const pgRows = count ?? 0;
    const declared = Number((ds as Row).row_count ?? 0);
    if (pgRows === 0 && declared > 0) {
      expuestos.push({ id, name: (ds as Row).name, declared, pgRows });
    }
  }

  console.log(`Datasets EXPUESTOS (dataset_rows vacío + row_count>0): ${expuestos.length}`);
  for (const e of expuestos) {
    console.log(`  · ${e.name}  (declara ${e.declared} filas, PG tiene ${e.pgRows})  id=${e.id}`);
  }

  // ── 3 · ¿Cuáles tenían una txn que el is_native VIEJO habría dejado pasar? ──
  //    El viejo miraba el sello de LA PROPIA txn; una fila de
  //    pipeline_build_transactions nunca lo lleva → publishable.
  const { data: pbt } = await supabaseAdmin
    .from('pipeline_build_transactions')
    .select('id, dataset_id, committed_at, row_count')
    .eq('status', 'committed');
  const enPeligro = (pbt ?? []).filter((t: Row) => nativeDatasets.has(t.dataset_id));

  console.log(`\nTxns en pipeline_build_transactions sobre datasets NATIVOS: ${enPeligro.length}`);
  console.log('  (cada una era publishable con el is_native VIEJO ⇒ overwrite de 0 filas)');
  for (const t of enPeligro as Row[]) {
    const name = expuestos.find((e) => e.id === t.dataset_id)?.name ?? t.dataset_id;
    console.log(`  · ${name}  txn=${t.id}  committed=${t.committed_at}`);
  }

  // ── 4 · EVIDENCIA de daño ya ocurrido: publicaciones registradas con 0 filas ──
  const { data: zeroPublishes } = await supabaseAdmin
    .from('iceberg_sync_log')
    .select('dataset_id, rows, finished_at, status, iceberg_snapshot_id')
    .eq('status', 'succeeded')
    .eq('rows', 0)
    .order('finished_at', { ascending: false })
    .limit(50);

  const dañoReal = (zeroPublishes ?? []).filter((r: Row) => nativeDatasets.has(r.dataset_id));
  console.log(`\n${dañoReal.length > 0 ? '🛑' : '✅'} Publicaciones de 0 filas sobre datasets NATIVOS: ${dañoReal.length}`);
  for (const r of dañoReal as Row[]) {
    console.log(`  · dataset=${r.dataset_id}  snapshot=${r.iceberg_snapshot_id}  ${r.finished_at}`);
  }
  if (dañoReal.length > 0) {
    console.log('  ⚠️ Cada una de estas sobrescribió una tabla Iceberg con CERO filas.');
    console.log('     Recuperable por time-travel de Iceberg si el snapshot previo no ha expirado.');
  }

  // ── Veredicto ──
  console.log('\n═══ VEREDICTO ═══');
  if (dañoReal.length > 0) {
    console.log('🛑 DAÑO YA OCURRIDO. Revisar los snapshots anteriores en el catálogo.');
  } else if (expuestos.length > 0) {
    console.log('⚠️ SIN daño registrado, pero HAY exposición: el arreglo llega a tiempo.');
  } else {
    console.log('✅ Sin daño y sin exposición actual.');
  }
  console.log(`   Con el arreglo, los ${expuestos.length} datasets expuestos quedan protegidos por`);
  console.log('   DOS barreras: is_native por-dataset (no se encolan) + el guard anti-destrucción');
  console.log('   del worker (rechaza el overwrite aunque se encolaran).');
}

main().catch((err) => { console.error('✗', err); process.exit(1); });
