/**
 * Censo de ESTADOS IMPOSIBLES del control-plane nativo (pre-reparación B1/B2).
 *
 * Se corre ANTES del arreglo, a propósito: el arreglo impide crear estados nuevos,
 * pero CONGELA los que ya existan. Hay que saber cuántos son y sobre qué datasets
 * antes de que dejen de producirse y se vuelvan invisibles.
 *
 * Qué busca — cada uno es un modo de fallo concreto, no una métrica genérica:
 *
 *  ① B2 · txn `aborted` CON snapshot vivo
 *     Una fila `iceberg_sync_log` en 'succeeded' colgando de una txn 'aborted'.
 *     El `catch` de withNativeControlPlane marca aborted sea cual sea el punto de
 *     fallo, así que un throw posterior al commit (p.ej. recordSchemaVersion)
 *     produce esto. Efecto: las filas están escritas pero la ventana incremental
 *     —que filtra status='committed'— NO LAS VE.
 *
 *  ② B1 · txn nativa `committed` SIN sync_log
 *     El paso 4 falló en silencio (supabase-js no lanza y no se comprobaba el
 *     error). El snapshot está en R2 pero `iceberg_freshness` no puede reportar
 *     caught_up NUNCA → los lectores STRICT quedan clavados en PG, que para un
 *     dataset nativo está vacío.
 *
 *  ③ txns `open` huérfanas
 *     Tras el arreglo, `open` pasa a significar "no lo sé" — así que conviene
 *     saber cuántas hay YA por otras causas, o la señal nueva nacerá con ruido.
 *
 *  ④ sync_log 'succeeded' apuntando a una txn inexistente
 *
 * NO ESCRIBE NADA. Solo lee.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/control-plane-consistency.ts
 */
import supabaseAdmin from '../../lib/db/client';

interface Row { [k: string]: any }

const OPEN_STALE_MINUTES = 30;

async function main(): Promise<void> {
  console.log('═══ Estados imposibles del control-plane nativo (pre-B1/B2) ═══\n');

  // Ledger completo (861 filas hoy — cabe entero, no hace falta paginar).
  const { data: txnsRaw, error: txnErr } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, status, row_count, metadata, created_at, committed_at')
    .limit(10000);
  if (txnErr) throw new Error(`ledger: ${txnErr.message}`);
  const txns = (txnsRaw ?? []) as Row[];

  const { data: logsRaw, error: logErr } = await supabaseAdmin
    .from('iceberg_sync_log')
    .select('dataset_id, pg_transaction_id, status, rows, iceberg_snapshot_id, finished_at')
    .limit(10000);
  if (logErr) throw new Error(`sync_log: ${logErr.message}`);
  const logs = (logsRaw ?? []) as Row[];

  console.log(`ledger: ${txns.length} txns · sync_log: ${logs.length} filas\n`);

  const txnById = new Map(txns.map((t) => [t.id, t]));
  const succeededByTxn = new Map<string, Row>();
  for (const l of logs) {
    if (l.status === 'succeeded' && l.pg_transaction_id) succeededByTxn.set(l.pg_transaction_id, l);
  }

  const nameOf = new Map<string, string>();
  const datasetIds = [...new Set(txns.map((t) => t.dataset_id))];
  for (let i = 0; i < datasetIds.length; i += 100) {
    const { data } = await supabaseAdmin
      .from('datasets').select('id, name').in('id', datasetIds.slice(i, i + 100));
    for (const d of (data ?? []) as Row[]) nameOf.set(d.id, d.name);
  }
  const nm = (id: string) => nameOf.get(id) ?? id.slice(0, 8);

  // ── ① B2 · aborted CON snapshot vivo ──────────────────────────────────────
  const b2 = txns.filter((t) => t.status === 'aborted' && succeededByTxn.has(t.id));
  console.log(`① B2 · txns 'aborted' con sync_log 'succeeded': ${b2.length}`);
  for (const t of b2) {
    const l = succeededByTxn.get(t.id)!;
    console.log(`   🛑 ${nm(t.dataset_id)} · txn=${t.id.slice(0, 8)} type=${t.type} · snapshot=${l.iceberg_snapshot_id} rows=${l.rows}`);
    console.log(`      → filas ESCRITAS pero invisibles a la ventana delta (filtra status='committed')`);
  }

  // ── ② B1 · txn nativa committed SIN sync_log ──────────────────────────────
  const nativas = txns.filter((t) => t.metadata?.sink === 'iceberg_native');
  const b1 = nativas.filter((t) => t.status === 'committed' && !succeededByTxn.has(t.id));
  console.log(`\n② B1 · txns nativas 'committed' SIN sync_log 'succeeded': ${b1.length}  (de ${nativas.length} nativas)`);
  // Solo importa la ÚLTIMA committed por dataset: es la que el oráculo compara.
  const ultimaPorDataset = new Map<string, Row>();
  for (const t of txns) {
    if (t.status !== 'committed' || !t.committed_at) continue;
    const prev = ultimaPorDataset.get(t.dataset_id);
    if (!prev || t.committed_at > prev.committed_at) ultimaPorDataset.set(t.dataset_id, t);
  }
  const frescuraRota = [...ultimaPorDataset.values()].filter(
    (t) => t.metadata?.sink === 'iceberg_native' && !succeededByTxn.has(t.id),
  );
  for (const t of b1.slice(0, 20)) {
    const esUltima = ultimaPorDataset.get(t.dataset_id)?.id === t.id;
    console.log(`   ${esUltima ? '🛑' : '·'} ${nm(t.dataset_id)} · txn=${t.id.slice(0, 8)} ${t.committed_at}${esUltima ? '  ← ES LA ÚLTIMA: frescura rota' : ''}`);
  }
  if (b1.length > 20) console.log(`   … y ${b1.length - 20} más`);
  console.log(`   ⇒ datasets con la ÚLTIMA txn nativa sin sync_log (caught_up jamás true): ${frescuraRota.length}`);

  // ── ③ txns open huérfanas ─────────────────────────────────────────────────
  const corte = new Date(Date.now() - OPEN_STALE_MINUTES * 60_000).toISOString();
  const abiertas = txns.filter((t) => t.status === 'open');
  const rancias = abiertas.filter((t) => t.created_at && t.created_at < corte);
  console.log(`\n③ txns 'open': ${abiertas.length} (rancias >${OPEN_STALE_MINUTES}min: ${rancias.length})`);
  for (const t of rancias.slice(0, 10)) {
    console.log(`   · ${nm(t.dataset_id)} · txn=${t.id.slice(0, 8)} abierta desde ${t.created_at}`);
  }
  console.log(`   (tras B1/B2, 'open' pasará a significar "no lo sé" → este es el RUIDO DE BASE)`);

  // ── ④ sync_log succeeded apuntando a txn inexistente ──────────────────────
  const huerfanos = logs.filter(
    (l) => l.status === 'succeeded' && l.pg_transaction_id && !txnById.has(l.pg_transaction_id),
  );
  console.log(`\n④ sync_log 'succeeded' con txn inexistente en dataset_transactions: ${huerfanos.length}`);
  console.log(`   (esperable: el mirror PG→Iceberg registra txns de las OTRAS dos tablas de ledger)`);

  // ── Veredicto ─────────────────────────────────────────────────────────────
  console.log('\n═══ VEREDICTO ═══');
  const criticos = b2.length + frescuraRota.length;
  if (criticos === 0) {
    console.log('✅ CERO estados imposibles críticos. El arreglo B1/B2 no congela nada:');
    console.log('   solo impide que se produzcan.');
  } else {
    console.log(`🛑 ${criticos} estado(s) imposible(s) crítico(s) YA EXISTEN:`);
    if (b2.length) console.log(`   · ${b2.length} txn(s) aborted con datos escritos (B2)`);
    if (frescuraRota.length) console.log(`   · ${frescuraRota.length} dataset(s) con la frescura rota (B1)`);
    console.log('   El arreglo los CONGELA — hay que remediarlos a mano tras desplegarlo.');
  }
  console.log(`\nRuido de base de 'open' rancias: ${rancias.length} → umbral de alerta a calibrar por encima.`);
}

main().catch((err) => { console.error('✗', err); process.exit(1); });
