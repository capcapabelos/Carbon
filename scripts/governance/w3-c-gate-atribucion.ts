#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w3-c-gate-atribucion.ts
//
// ⭐⭐⭐ GATE W3·c — «¿ES RECONCILIABLE UNA ESCRITURA DEL EDITOR?»
// Spec: docs/architecture/w3-ledger-idempotencia.md §D9
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w3-c-gate-atribucion.ts [datasetId]
//
// ── QUÉ MIDE, Y POR QUÉ NO ES «¿VA FIRMADO?» ────────────────────────────────
//
// Eso ya lo cerró W2, y no bastaba. Un commit firmado con un uuid que **nadie más
// conoce** es atribuible y **NO reconciliable**: `ratify` busca el snapshot cuyo
// `carbon.operation-id` sea el id de la transacción del ledger, y nunca lo encuentra.
// Es el estado medido — 20 transacciones `open`, la más vieja del 01-08.
//
// ⇒ La pregunta de W3·c es otra: **«si la puerta se hubiera muerto justo después de
// commitear, ¿podría alguien averiguar después qué pasó?»** Y sólo hay una forma de
// contestarla: preguntándole al catálogo por el id del ledger.
//
// ── ⚠️ ESTE GATE MIDE PRODUCCIÓN, NO TU RAMA ────────────────────────────────
//
// `runQuery` corre local, pero el commit lo manda **Spark**, y Spark habla con la cara
// DESPLEGADA (`CATALOG_URI=https://app.paladio.io/api/iceberg`, comprobado en el
// deployment del puente). La búsqueda de la operación en vuelo vive en esa cara.
// ⇒ **Sin desplegar, este gate mide el código viejo y sale en rojo con razón.**
// No es un fallo del gate: es §12·8 —presencia no es valor— aplicada al despliegue.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { getTableStatus } from '../../lib/lakehouse/table-status-client';
import { getOperationStatus } from '../../lib/lakehouse/attribution-client';
import { ratifyTransaction } from '../../lib/compute/ratify';
import { randomUUID } from 'node:crypto';

const SCHEMA_POR_DEFECTO = 'default';
const TABLA_POR_DEFECTO = 'censo_poblacional';

const fatal = (m: string, c: number): never => { console.error(`\n⛔ ${m}`); process.exit(c); };

async function resolverDataset(arg?: string) {
  if (arg) {
    const { data } = (await supabaseAdmin
      .from('datasets').select('id, name, created_by, workspace_id').eq('id', arg).maybeSingle()) as any;
    if (!data) fatal(`no existe el dataset ${arg}`, 3);
    return data;
  }
  const { data: schemas } = (await supabaseAdmin
    .from('schemas').select('id').eq('name', SCHEMA_POR_DEFECTO)) as any;
  const { data } = (await supabaseAdmin
    .from('datasets').select('id, name, created_by, workspace_id')
    .eq('name', TABLA_POR_DEFECTO)
    .in('schema_id', (schemas ?? []).map((s: any) => s.id))) as any;
  const ds = data ?? [];
  if (ds.length !== 1) fatal(`la coordenada ${SCHEMA_POR_DEFECTO}.${TABLA_POR_DEFECTO} resuelve ${ds.length} datasets`, 3);
  return ds[0];
}

async function main(): Promise<void> {
  console.log('═══ GATE W3·c · ¿ES RECONCILIABLE UNA ESCRITURA DEL EDITOR? ═══\n');
  const fallos: string[] = [];

  const ds = await resolverDataset(process.argv[2]);
  const st = await getTableStatus(ds.id).catch((e: any) => fatal(`no se pudo leer la tabla: ${e.message}`, 70));
  const col = st!.columns.find((c) => !c.startsWith('__'));
  if (!col) fatal('la tabla no expone columnas de usuario', 3);
  console.log(`dataset : ${ds.name} · ${ds.id}`);
  console.log(`tabla   : ${st!.identifier} · ${st!.snapshotCount} snapshots\n`);

  // ── ① UN DML EFECTIVO POR LA PUERTA ───────────────────────────────────────
  console.log('① un DML efectivo por la puerta');
  let txnId: string;
  try {
    const w = await runQuery(
      `UPDATE ${ds.name} SET \`${col}\` = \`${col}\``,
      { userId: ds.created_by, workspaceId: ds.workspace_id },
      { writeTarget: ds.name },
    );
    txnId = w.commit!.transactionId!;
    console.log(`   ✅ txn=${txnId}`);
  } catch (e: any) {
    if (e instanceof QueryRejectedError) fatal(`la puerta RECHAZÓ el DML (${(e as any).reason}): ${e.message}`, 3);
    fatal(`el DML falló: ${e.message}`, 2);
  }

  const { data: txn } = (await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, status, created_at, metadata')
    .eq('id', txnId!).maybeSingle()) as any;
  if (!txn) fatal(`la txn ${txnId!} no está en el ledger`, 2);

  // ── ② LA PUERTA DECLARÓ QUE ESPERA FIRMA ──────────────────────────────────
  // Es la mitad del contrato que vive en la puerta. Sin ella la cara no busca nada,
  // así que ③ no podría pasar y el diagnóstico apuntaría al sitio equivocado.
  console.log('\n② la puerta DECLARÓ que espera firma');
  console.log(`   engine=${txn.metadata?.engine} attributable=${txn.metadata?.attributable}`);
  if (txn.metadata?.attributable !== true) {
    fallos.push(`el asiento declara \`attributable=${txn.metadata?.attributable}\` y W3·c exige \`true\` por Spark`);
  }

  // ── ③ ⭐ LA ASERCIÓN CENTRAL · EL CATÁLOGO RECONOCE EL ID DEL LEDGER ───────
  console.log('\n③ ⭐ el catálogo reconoce el `txn.id` como `carbon.operation-id`');
  try {
    const op = await getOperationStatus(ds.id, txnId!);
    console.log(`   landed=${op.landed} snapshot=${op.snapshotId ?? '—'} (de ${op.snapshotCount} en la tabla)`);
    if (!op.landed) {
      fallos.push(
        `el catálogo NO reconoce el \`txn.id\`: el commit se firmó con otro identificador. ` +
          `⚠️ Comprueba que la cara DESPLEGADA lleva la búsqueda de la operación en vuelo (write-claim.ts): ` +
          `Spark commitea contra app.paladio.io, no contra tu rama.`,
      );
    }
  } catch (e: any) {
    fallos.push(`no se pudo preguntar al catálogo: ${String(e?.message ?? e).slice(0, 140)} — «no sé» ≠ «no casa»`);
  }

  // ── ④ EL NEGATIVO · un id que nadie firmó NO aterriza ─────────────────────
  // Sin esto, ③ aprobaría un `operation-status` que dijera `landed:true` a todo.
  console.log('\n④ NEGATIVO · un identificador que nadie firmó no debe aterrizar');
  const inventado = randomUUID();
  try {
    const op = await getOperationStatus(ds.id, inventado);
    console.log(`   landed=${op.landed} para un uuid inventado ${op.landed ? '⛔' : '✅'}`);
    if (op.landed) fallos.push('⛔⛔ el catálogo dice `landed` para un id que nadie firmó: la verificación no discrimina');
  } catch (e: any) {
    fallos.push(`el negativo no se pudo medir: ${String(e?.message ?? e).slice(0, 120)}`);
  }

  // ── ⑤ ⭐⭐ EL CIERRE · `ratify` la daría por COMMITTED ─────────────────────
  // La propiedad que W3 persigue, comprobada con el verbo real y en dry-run (no
  // escribe): si la puerta hubiera muerto tras commitear, esta transacción **se
  // podría cerrar** en vez de quedarse `open` para siempre.
  console.log('\n⑤ ⭐⭐ `ratify` puede CERRARLA (dry-run · veredicto real)');
  const r = await ratifyTransaction(
    { id: txn.id, dataset_id: txn.dataset_id, type: txn.type, created_at: txn.created_at, metadata: txn.metadata },
    { dryRun: true },
  );
  console.log(`   veredicto: ${r.verdict}`);
  console.log(`   ${r.reason.slice(0, 170)}`);
  if (r.verdict !== 'committed') {
    fallos.push(`\`ratify\` da '${r.verdict}' y W3·c exige 'committed': la escritura sigue sin ser reconciliable`);
  }

  if (fallos.length) {
    console.error('\n⛔ GATE W3·c EN ROJO');
    fallos.forEach((f) => console.error(`   · ${f}`));
    process.exit(2);
  }
  console.log('\n🏁 GATE W3·c VERDE — el id del ledger viaja DENTRO del commit: la escritura es RECONCILIABLE.');
}

main().catch((e) => fatal(`el gate no pudo completarse: ${(e as Error).message}`, 70));
