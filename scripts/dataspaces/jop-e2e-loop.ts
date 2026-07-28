/**
 * E2E del BUCLE COMPLETO de JOP — el camino que el e2e de solo-lectura no alcanza:
 * una escritura MARCADA, su ratificación contra el catálogo, y su compensación.
 *
 * ESCRIBE, y por eso es deliberadamente inocuo en el DATO: lee las filas actuales
 * del dataset y las reescribe IDÉNTICAS (`replace`). El contenido no cambia; lo que
 * aparece es un snapshot nuevo que sí lleva `operation_id`, que es lo único que
 * faltaba para poder ejercitar el protocolo de verdad. Al final se VERIFICA que las
 * filas de negocio son las mismas que al empezar.
 *
 * ⚠️ LO QUE ESTE HARNESS MIDIÓ, y que cambió el diseño de `compensate`:
 * en Carbon un `replace` hace **drop_table + create**
 * (`writer.py:open_or_create_native_table`), así que la tabla nace con UN solo
 * snapshot y SIN historia. Consecuencias, todas verificadas aquí en vivo:
 *   · no hay snapshot padre que fijar ⇒ `compensate` responde `no-prior-state`;
 *   · una escritura posterior BORRA el snapshot de la anterior ⇒ la operación
 *     previa se vuelve inconsultable y `ratify` ya no puede confirmarla;
 *   · los datasets nativos NO tienen time-travel: cada full sync borra el linaje.
 * El harness afirma esa realidad, no la expectativa con la que se escribió.
 *
 * Efectos que deja (declarados, no ocultos): 2 txns nuevas + sus filas de
 * `iceberg_sync_log`, y los `__row_id` re-estampados (un `replace` los regenera).
 *
 * Correr (sobre un dataset AUTORIZADO):
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/jop-e2e-loop.ts <datasetId>
 */
import supabaseAdmin from '../../lib/db/client';
import { readDatasetPage } from '../../lib/lakehouse/read-client';
import { writeIcebergNativeSnapshot } from '../../lib/lakehouse/iceberg-native-write';
import { getOperationStatus } from '../../lib/lakehouse/attribution-client';
import { ratifyTransaction } from '../../lib/compute/ratify';
import { compensate } from '../../lib/compute/compensate';

let failures = 0;
function check(ok: boolean, label: string, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const canon = (rows: any[]) =>
  JSON.stringify([...rows].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)));

async function main(): Promise<void> {
  const datasetId = process.argv[2];
  if (!datasetId) { console.error('uso: tsx jop-e2e-loop.ts <datasetId>'); process.exit(2); }

  const { data: ds } = await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, row_count, iceberg_namespace, schema, workspace_id')
    .eq('id', datasetId).maybeSingle() as any;
  if (!ds) { console.error(`dataset ${datasetId} no encontrado`); process.exit(2); }

  console.log('═══ E2E · bucle completo de JOP ═══');
  console.log(`dataset: ${ds.display_name ?? ds.name}  ns=${ds.iceberg_namespace}  row_count=${ds.row_count}`);

  // ── BASELINE ───────────────────────────────────────────────────────────────
  const base = await readDatasetPage(ds.id, { schema: ds.schema, namespace: ds.iceberg_namespace, limit: 10_000 });
  const baseCanon = canon(base.rows);
  const st0 = await getOperationStatus(ds.id, '00000000-0000-0000-0000-000000000000');
  console.log(`baseline: ${base.rows.length} filas · snapshots=${st0.snapshotCount} · current=${st0.currentSnapshotId}`);
  if (base.rows.length === 0) { console.error('dataset vacío: no es un buen sujeto de prueba'); process.exit(2); }
  const snapshotAntes = st0.currentSnapshotId;

  const escribir = async (label: string) => {
    async function* rows() { for (const r of base.rows) yield r as Record<string, unknown>; }
    return writeIcebergNativeSnapshot({
      datasetId: ds.id,
      workspaceId: ds.workspace_id,
      columns: ds.schema,
      writeMode: 'replace',
      namespace: ds.iceberg_namespace ?? undefined,
      rows: rows(),
      metadata: { e2e: 'jop-loop', label },
    } as any);
  };

  // ── 1 · APPLY marcado ──────────────────────────────────────────────────────
  console.log('\n▶ 1 · apply (escritura nativa que lleva operation_id)');
  const w1 = await escribir('primera');
  check(!!w1.transactionId, 'la escritura devolvió una txn', `txn=${w1.transactionId.slice(0, 8)} snap=${w1.snapshotId}`);
  check(w1.rows === base.rows.length, 'escribió el mismo número de filas', `${w1.rows}`);

  // ── 2 · RATIFY — la incógnita 1+2, demostrada ──────────────────────────────
  console.log('\n▶ 2 · ratify (¿aterrizó la MÍA?)');
  const st1 = await getOperationStatus(ds.id, w1.transactionId);
  check(st1.landed === true, '⭐ el catálogo CONFIRMA la operación POR SU ID', `landed=${st1.landed}`);
  check(st1.snapshotId === w1.snapshotId,
    '⭐ y devuelve SU snapshot, no "el último"', `${st1.snapshotId} == ${w1.snapshotId}`);

  const { data: txn1 } = await supabaseAdmin
    .from('dataset_transactions').select('id, dataset_id, type, created_at, metadata')
    .eq('id', w1.transactionId).maybeSingle() as any;
  const r1 = await ratifyTransaction(txn1);
  check(r1.verdict === 'committed', 'ratify dictamina committed', `verdict=${r1.verdict}`);
  check(r1.snapshotId === w1.snapshotId, 'con el snapshot correcto');

  // ── 3 · COMPENSATE — aquí el harness MIDIÓ una verdad del stack ────────────
  console.log('\n▶ 3 · compensate (dry-run) — un `replace` NO deja linaje');
  const dry = await compensate({ txnId: w1.transactionId, datasetId: ds.id, type: 'SNAPSHOT', dryRun: true });
  check(dry.outcome === 'no-prior-state',
    '⭐ no hay padre que fijar: el replace hizo drop+create', `outcome=${dry.outcome}`);
  check(dry.parentSnapshotId === null, 'parentSnapshotId es null', `${dry.parentSnapshotId}`);
  check(dry.strategy === 'reapply', 'la estrategia sigue siendo re-aplicar (es idempotente)');
  check(/RE-APLICAR/.test(dry.nextStep), 'y el siguiente paso lo dice sin rodeos');
  console.log(`     ↳ el snapshot previo ${snapshotAntes} fue DESTRUIDO por el replace`);

  // ── 4 · COMPENSATE real: mismo veredicto, cero efectos ─────────────────────
  console.log('\n▶ 4 · compensate (real)');
  const pin = await compensate({ txnId: w1.transactionId, datasetId: ds.id, type: 'SNAPSHOT' });
  check(pin.outcome === 'no-prior-state', 'coherente con el dry-run', `outcome=${pin.outcome}`);
  check(pin.tag === undefined, 'no fija ningún tag: no hay nada que fijar');

  // ── 5 · La 2ª escritura BORRA la historia de la 1ª ─────────────────────────
  console.log('\n▶ 5 · una escritura posterior borra el rastro de la anterior');
  const w2 = await escribir('segunda');
  check(w2.snapshotId !== w1.snapshotId, 'segunda escritura → snapshot distinto', `snap=${w2.snapshotId}`);
  const st2 = await getOperationStatus(ds.id, w1.transactionId);
  check(st2.landed === false,
    '⭐ la PRIMERA operación ya NO consta: su snapshot fue dropeado',
    `landed=${st2.landed} snapshots=${st2.snapshotCount}`);
  const sup = await compensate({ txnId: w1.transactionId, datasetId: ds.id, type: 'SNAPSHOT' });
  check(sup.outcome === 'nothing-to-compensate',
    'y compensarla es imposible: no queda rastro', `outcome=${sup.outcome}`);

  // ── 6 · EL DATO QUEDÓ INTACTO ──────────────────────────────────────────────
  console.log('\n▶ 6 · integridad del dato');
  const after = await readDatasetPage(ds.id, { schema: ds.schema, namespace: ds.iceberg_namespace, limit: 10_000 });
  check(after.rows.length === base.rows.length, 'mismo número de filas', `${after.rows.length}`);
  check(canon(after.rows) === baseCanon, '⭐ y el CONTENIDO es idéntico al del inicio');

  console.log(`\n${failures === 0 ? '✅ BUCLE COMPLETO VERDE' : `❌ ${failures} FALLO(S)`}`);
  console.log('\n📌 HALLAZGO MEDIDO: `replace` = drop_table + create ⇒ los datasets');
  console.log('   nativos NO tienen historia de snapshots ni time-travel. Cada full');
  console.log('   sync borra el linaje, y con él la compensación y la auditoría.');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error('\n✗ e2e abortado:', err); process.exit(2); });
