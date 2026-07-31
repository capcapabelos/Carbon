/**
 * GATE de la migración de escritores — la misma escritura, POR LA PUERTA.
 *
 * Cada vez que un escritor suelta su brazo de Iceberg escrito a mano y pasa a
 * `handle.write()`, esto es lo que hay que poder afirmar:
 *
 *   1. el dato sale IDÉNTICO (paridad de filas y contenido);
 *   2. la escritura deja UNA transacción de ledger — ni cero ni dos. Dos es la
 *      desincronización que causó la pérdida de datos del mirror;
 *   3. el commit es ATRIBUIBLE: `ratify` lo confirma por su id contra el
 *      catálogo. Este es el que de verdad importa — el brazo del fan-out tiraba
 *      el `operationId` y nadie lo vio hasta preguntárselo al catálogo, porque
 *      ninguna prueba de paridad de filas lo habría cazado.
 *
 * ESCRIBE, y por eso es inocuo en el DATO: lee las filas actuales y las reescribe
 * IDÉNTICAS (`replace`). Al final se verifica que no cambió nada.
 *
 * Correr (sobre un dataset AUTORIZADO):
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/door-write-parity.ts <datasetId>
 */
import supabaseAdmin from '../../lib/db/client';
import { loadItemForConsumption } from '../../lib/compute/junction';
import { getOperationStatus } from '../../lib/lakehouse/attribution-client';
import { ratifyTransaction } from '../../lib/compute/ratify';

let failures = 0;
function check(ok: boolean, label: string, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const canon = (rows: any[]) =>
  JSON.stringify(
    [...rows]
      .map((r) => {
        // Las columnas de identidad las re-estampa cada write: no son el dato.
        const business = { ...(r ?? {}) }; // D-4: la fila leida YA es de negocio
        return business;
      })
      .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
  );

async function main(): Promise<void> {
  const datasetId = process.argv[2];
  if (!datasetId) {
    console.error('uso: tsx door-write-parity.ts <datasetId>');
    process.exit(2);
  }

  const { data: ds } = (await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, schema, workspace_id, row_count')
    .eq('id', datasetId)
    .maybeSingle()) as any;
  if (!ds) {
    console.error(`dataset ${datasetId} no encontrado`);
    process.exit(2);
  }

  console.log('═══ GATE · escritura POR LA PUERTA ═══');
  console.log(`dataset: ${ds.display_name ?? ds.name}  row_count=${ds.row_count}`);

  // La puerta separa los intents a propósito: un handle de escritura NO lee.
  // Así que el gate abre uno de cada, que es también como lo hará un escritor.
  const lector = () =>
    loadItemForConsumption(
      { datasetId },
      'read',
      { userId: null, readerId: 'datasets.browse' },
      { workspaceId: ds.workspace_id },
    );
  const handle = await loadItemForConsumption(
    { datasetId },
    'write',
    { userId: null, writerId: 'manual.table' },
    { workspaceId: ds.workspace_id },
  );

  // ── BASELINE ───────────────────────────────────────────────────────────────
  const base = await (await lector()).read({ limit: 10_000 });
  if (base.rows.length === 0) {
    console.error('dataset vacío: no es un buen sujeto de prueba');
    process.exit(2);
  }
  const baseCanon = canon(base.rows);
  console.log(`baseline: ${base.rows.length} filas`);

  const { count: txnsAntes } = (await supabaseAdmin
    .from('dataset_transactions')
    .select('id', { count: 'exact', head: true })
    .eq('dataset_id', datasetId)) as any;

  // ── ESCRITURA POR LA PUERTA ────────────────────────────────────────────────
  console.log('\n▶ write() — el escritor declara QUÉ, la puerta decide CÓMO');
  const filas = base.rows;
  async function* rowIter(): AsyncIterable<Record<string, unknown>> {
    for (const r of filas) {
      const business = { ...(r as any) }; // D-4: sin identidad que descartar
      yield business;
    }
  }
  const commit = await handle.write({
    kind: 'rows',
    columns: ds.schema,
    rows: rowIter(),
    writeMode: 'replace',
    metadata: { harness: 'door-write-parity' },
  });

  check(!!commit.transactionId, 'devolvió una txn', `txn=${commit.transactionId?.slice(0, 8)}`);
  check(commit.rows === filas.length, 'escribió el mismo número de filas', `${commit.rows}`);
  console.log(`     sink=${commit.sink} snapshot=${commit.snapshotId}`);

  // ── 1 · UNA sola transacción de ledger ─────────────────────────────────────
  console.log('\n▶ 1 · el ledger');
  const { count: txnsDespues } = (await supabaseAdmin
    .from('dataset_transactions')
    .select('id', { count: 'exact', head: true })
    .eq('dataset_id', datasetId)) as any;
  check(
    (txnsDespues ?? 0) - (txnsAntes ?? 0) === 1,
    '⭐ UNA transacción por escritura, ni cero ni dos',
    `${txnsAntes} → ${txnsDespues}`,
  );

  // ── 2 · ATRIBUIBLE ─────────────────────────────────────────────────────────
  console.log('\n▶ 2 · atribución (lo que la paridad de filas NO caza)');
  if (commit.sink === 'iceberg') {
    const st = await getOperationStatus(datasetId, commit.transactionId!);
    check(st.landed === true, '⭐ el catálogo CONFIRMA el commit por su id', `landed=${st.landed}`);
    check(st.snapshotId === commit.snapshotId, 'y es SU snapshot, no "el último"');

    const { data: txn } = (await supabaseAdmin
      .from('dataset_transactions')
      .select('id, dataset_id, type, created_at, metadata')
      .eq('id', commit.transactionId)
      .maybeSingle()) as any;
    const r = await ratifyTransaction(txn, { dryRun: true });
    check(r.verdict === 'committed', 'ratify dictamina committed', `verdict=${r.verdict}`);
  } else {
    console.log('     sink=pg → sin snapshot que atribuir (el ledger es la única marca)');
  }

  // ── 3 · EL DATO INTACTO ────────────────────────────────────────────────────
  console.log('\n▶ 3 · integridad del dato');
  const after = await (await lector()).read({ limit: 10_000 });
  check(after.rows.length === base.rows.length, 'mismo número de filas', `${after.rows.length}`);
  check(canon(after.rows) === baseCanon, '⭐ y el CONTENIDO es idéntico al del inicio');

  console.log(`\n${failures === 0 ? '✅ GATE VERDE' : `❌ ${failures} FALLO(S)`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\n✗ gate abortado:', err);
  process.exit(2);
});
