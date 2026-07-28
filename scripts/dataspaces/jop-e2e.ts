/**
 * E2E de JOP contra los servicios DESPLEGADOS — `ratify` y `compensate`.
 *
 * Ejercita las dos primitivas nuevas de ml-runner (`/lakehouse/operation-status` y
 * `/lakehouse/compensate`) sobre el Warehouse real, y comprueba que el lado Node
 * las interpreta correctamente.
 *
 * Es de SOLO LECTURA: no escribe datos, no crea tablas, no fija tags salvo en
 * dry-run. Los caminos que exigen un snapshot MARCADO (landed:true → pinned) no se
 * pueden alcanzar sin una escritura nativa nueva, y se reportan como tales en vez
 * de simularse — un e2e que finge alcanzar lo que no alcanza es peor que uno corto.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/jop-e2e.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { getOperationStatus } from '../../lib/lakehouse/attribution-client';
import { compensate } from '../../lib/compute/compensate';
import { ratifyTransaction } from '../../lib/compute/ratify';

let failures = 0;
function check(ok: boolean, label: string, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const BOGUS = '00000000-0000-0000-0000-000000000000';

async function main(): Promise<void> {
  console.log('═══ E2E de JOP contra ml-runner desplegado ═══');
  console.log(`ml-runner: ${process.env.ML_RUNNER_URL ?? '(sin configurar)'}\n`);

  // Un dataset NATIVO real (su tabla existe en el catálogo) y otro que no lo es.
  const { data: txns } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, metadata, status')
    .eq('status', 'committed')
    .limit(200) as any;
  const nativa = (txns ?? []).find((t: any) => t.metadata?.sink === 'iceberg_native');
  if (!nativa) { console.error('no hay ninguna txn nativa con la que probar'); process.exit(2); }

  const { data: ds } = await supabaseAdmin
    .from('datasets').select('name, iceberg_namespace').eq('id', nativa.dataset_id).maybeSingle() as any;
  console.log(`dataset nativo: ${ds?.name}  (ns=${ds?.iceberg_namespace})`);
  console.log(`txn de muestra: ${nativa.id}  type=${nativa.type}\n`);

  // ── 1 · operation-status: la tabla EXISTE, la operación no consta ───────────
  console.log('▶ /lakehouse/operation-status');
  const st = await getOperationStatus(nativa.dataset_id, BOGUS);
  check(st.tableExists === true, 'resuelve el namespace POR DATASET (tableExists=true)',
    `identifier=${st.identifier}`);
  check(st.landed === false, 'una operación inexistente NO consta como aterrizada');
  check(typeof st.currentSnapshotId === 'number' && (st.snapshotCount ?? 0) > 0,
    'devuelve CONTEXTO de diagnóstico, no un false pelado',
    `current=${st.currentSnapshotId} snapshots=${st.snapshotCount}`);

  // ── 2 · operation-status sobre un dataset SIN tabla ────────────────────────
  const { data: sinTabla } = await supabaseAdmin
    .from('datasets').select('id, name').is('iceberg_namespace', null).limit(1).maybeSingle() as any;
  if (sinTabla) {
    const st2 = await getOperationStatus(sinTabla.id, BOGUS);
    check(st2.tableExists === false, 'un dataset sin tabla Iceberg → tableExists=false',
      `(${sinTabla.name})`);
  } else {
    console.log('  ⚠ no hay dataset sin iceberg_namespace con el que probar el caso "sin tabla"');
  }

  // ── 3 · compensate: no hay nada que compensar ──────────────────────────────
  console.log('\n▶ /lakehouse/compensate');
  const c1 = await compensate({ txnId: BOGUS, datasetId: nativa.dataset_id, type: 'SNAPSHOT' });
  check(c1.outcome === 'nothing-to-compensate',
    'una operación que no aterrizó → nothing-to-compensate', `outcome=${c1.outcome}`);
  check(c1.strategy === 'none', 'y la estrategia es `none` (no propone re-aplicar de la nada)');

  // ── 4 · compensate sobre una tabla inexistente ─────────────────────────────
  if (sinTabla) {
    const c2 = await compensate({ txnId: BOGUS, datasetId: sinTabla.id, type: 'SNAPSHOT' });
    check(c2.outcome === 'not-found', 'tabla inexistente → not-found', `outcome=${c2.outcome}`);
  }

  // ── 5 · el EFECTO decide la estrategia, en vivo ────────────────────────────
  const cApp = await compensate({ txnId: BOGUS, datasetId: nativa.dataset_id, type: 'APPEND' });
  check(cApp.outcome === 'nothing-to-compensate', 'APPEND sin aterrizar también es nothing-to-compensate');

  // ── 6 · ratify sobre una txn REAL antigua ──────────────────────────────────
  //    Debe salir `unverifiable` (se escribió antes de la marca) y NO tocar nada.
  console.log('\n▶ ratify (lado Node, contra el catálogo real)');
  const before = nativa.status;
  const r = await ratifyTransaction({
    id: nativa.id, dataset_id: nativa.dataset_id, type: nativa.type,
    created_at: new Date(0).toISOString(), metadata: nativa.metadata,
  } as any);
  check(r.verdict === 'unverifiable',
    'una txn ANTERIOR a la marca → unverifiable, jamás aborted', `verdict=${r.verdict}`);
  const { data: after } = await supabaseAdmin
    .from('dataset_transactions').select('status').eq('id', nativa.id).maybeSingle() as any;
  check(after?.status === before, 'y el ledger queda INTACTO', `status=${after?.status}`);

  // ── Lo que NO se puede alcanzar sin escribir ───────────────────────────────
  console.log('\n▶ NO alcanzable en solo-lectura (se declara, no se simula):');
  console.log('  · landed:true → requiere una escritura nativa NUEVA que lleve operation_id');
  console.log('  · pinned / would-pin → requiere ese mismo snapshot marcado');
  console.log('  · superseded → requiere dos escrituras marcadas consecutivas');

  console.log(`\n${failures === 0 ? '✅ E2E VERDE' : `❌ ${failures} FALLO(S)`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error('\n✗ e2e abortado:', err); process.exit(2); });
