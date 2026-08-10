#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w3-b-gate-puerta-escribe.ts
//
// ⭐⭐ GATE W3·b — «¿ESCRIBE EL CAMINO DEL PRODUCTO?»
// Spec: docs/architecture/w3-ledger-idempotencia.md §5
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w3-b-gate-puerta-escribe.ts [datasetId]
//
// ── POR QUÉ EXISTE, Y POR QUÉ VA ANTES QUE LAS REPARACIONES ──────────────────
//
// El gate de W2 (`w2-gate-escritura-firmada.ts`) mide **puente → Spark → cara** y
// SE SALTA LA PUERTA: no llama a `runQuery`, así que no abre transacción de ledger.
// Demostró que **la cara firma**; no demostró que **el camino del producto escriba**.
//
// Y el censo (W3·0) lo confirmó por el otro extremo: la última escritura del editor
// en el ledger es del **2026-08-01**, nueve días ANTES de W2. Desde que la escritura
// es de Spark, **nadie había ejercido puerta → motor → cara → catálogo → ledger**.
//
// ⇒ Repararlo (W3·a, W3·c) antes de ejercerlo sería arreglar a ciegas un camino que
// no se sabe si existe. §12·5: *sólo un e2e que ESCRIBA dice que el camino existe.*
//
// ── ⭐⭐ LOS DOS DML, Y POR QUÉ HACEN FALTA LOS DOS ──────────────────────────
//
// La primera versión de este gate usó un solo DML, `DELETE … WHERE 1 = 0`, y dio
// **tres rojos falsos**: «no apareció snapshot», «el ledger no creció», «el motor es
// duckdb». Los dos primeros eran de la sonda:
//
//   ⭐ **un DELETE que no casa ninguna fila NO publica snapshot** — y es correcto:
//      un no-op no debe dejar rastro en el historial de la tabla.
//
// ⇒ Un no-op **no puede distinguir «escribió» de «no escribió»**, que es justo lo
// que este gate viene a decidir. Así que se ejecutan los dos, y cada uno afirma algo
// que el otro no puede:
//
//   ① **el no-op** (`DELETE … WHERE 1 = 0`) → debe pasar y **NO** publicar snapshot.
//      Es el NEGATIVO (§12·3), y además destapa el estado que W3·a tiene que
//      resolver: una txn `committed` sin snapshot.
//   ② **el efectivo** (`UPDATE t SET c = c`) → debe publicar **exactamente uno**.
//      Asigna una columna a sí misma: reescribe los ficheros sin cambiar un valor.
//      Es el análogo del `INSERT … WHERE 1=0` de W2 con un verbo que la puerta admite.
//
// §12·1 · nada se aprueba por ausencia · §12·14 · el veredicto se lee del ESTADO
// (ledger + catálogo), no del código de salida de la query.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { getTableStatus } from '../../lib/lakehouse/table-status-client';
import { getOperationStatus } from '../../lib/lakehouse/attribution-client';

/**
 * La coordenada por defecto. Va con SU SCHEMA, y no es un detalle:
 *
 *  · la primera versión buscaba por nombre pelado, encontró dos `censo_poblacional`
 *    y **paró acusando al sistema de tener nombres duplicados**. No los tiene: son
 *    `main.default.censo_poblacional` y `main.test.censo_poblacional`, y la
 *    coordenada `(workspace, schema_id, name)` es única. Era la SONDA la que medía
 *    con el vocabulario equivocado (§12·13);
 *
 *  · ⚠️ y se elige **`default`** —no `test`— porque es donde el `writeTarget` por
 *    nombre pelado acaba resolviendo. Declarar `test` y medir `default` fue el
 *    tercer rojo falso: el gate leía los snapshots de una tabla y la puerta escribía
 *    en la otra. Ver el aviso de `verificarDestino()`.
 */
const SCHEMA_POR_DEFECTO = 'default';
const TABLA_POR_DEFECTO = 'censo_poblacional';

const fatal = (m: string, c: number): never => {
  console.error(`\n⛔ ${m}`);
  process.exit(c);
};

interface Dataset {
  id: string;
  name: string;
  created_by: string | null;
  workspace_id: string | null;
  row_count: number | null;
}

async function resolverDataset(arg: string | undefined): Promise<Dataset> {
  if (arg) {
    const { data } = (await supabaseAdmin
      .from('datasets')
      .select('id, name, created_by, workspace_id, row_count')
      .eq('id', arg)
      .maybeSingle()) as { data: Dataset | null };
    if (!data) fatal(`no existe el dataset ${arg} en Index`, 3);
    return data!;
  }
  const { data: schemas } = (await supabaseAdmin
    .from('schemas')
    .select('id, name')
    .eq('name', SCHEMA_POR_DEFECTO)) as { data: { id: string }[] | null };
  const schemaIds = (schemas ?? []).map((s) => s.id);
  if (!schemaIds.length) fatal(`no hay ningún schema "${SCHEMA_POR_DEFECTO}" en Index`, 3);

  const { data } = (await supabaseAdmin
    .from('datasets')
    .select('id, name, created_by, workspace_id, row_count')
    .eq('name', TABLA_POR_DEFECTO)
    .in('schema_id', schemaIds)) as { data: Dataset[] | null };
  const ds = data ?? [];
  if (!ds.length) fatal(`no hay ningún dataset "${SCHEMA_POR_DEFECTO}.${TABLA_POR_DEFECTO}" en Index`, 3);
  if (ds.length > 1) {
    fatal(
      `hay ${ds.length} datasets en la coordenada "${SCHEMA_POR_DEFECTO}.${TABLA_POR_DEFECTO}" — se para en vez de elegir uno.\n` +
        `   ${ds.map((d) => `${d.id} (ws=${d.workspace_id})`).join('\n   ')}`,
      3,
    );
  }
  return ds[0]!;
}

/** El estado que un DML deja: el asiento del ledger y lo que hizo el catálogo. */
interface Efecto {
  txnId?: string;
  txn?: any;
  motorDeclarado?: string;
  snapshotsAntes: number;
  snapshotsDespues: number;
  ms: number;
}

async function ejecutarDml(ds: Dataset, sql: string, destino = ds.name): Promise<Efecto> {
  const antes = await getTableStatus(ds.id);
  const t0 = Date.now();
  let txnId: string | undefined;
  let motorDeclarado: string | undefined;
  try {
    // ⚠️ El `workspaceId` va explícito: la tenencia del catálogo es el workspace, no
    // el usuario, y la puerta se niega a derivarlo (M5·N2). `dml-gate.ts` aún llama
    // sólo con `userId` y por eso hoy sale con `no-workspace`.
    const w = await runQuery(sql, { userId: ds.created_by!, workspaceId: ds.workspace_id }, { writeTarget: destino });
    txnId = w.commit?.transactionId;
    motorDeclarado = (w as { engine?: string }).engine;
  } catch (e: any) {
    if (e instanceof QueryRejectedError) fatal(`la puerta RECHAZÓ el DML (${(e as any).reason}): ${e.message}`, 3);
    fatal(`el DML falló por la puerta: ${e.message}`, 2);
  }
  const ms = Date.now() - t0;

  const { data: txn } = (await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, status, row_count, metadata, created_at, committed_at')
    .eq('id', txnId!)
    .maybeSingle()) as { data: any };

  const despues = await getTableStatus(ds.id);
  return { txnId, txn, motorDeclarado, snapshotsAntes: antes.snapshotCount, snapshotsDespues: despues.snapshotCount, ms };
}

/**
 * ⚠️ ¿Escribió la puerta DONDE EL GATE CREE? El `writeTarget` se declara por NOMBRE y
 * la puerta lo cualifica; si el nombre es ambiguo, resuelve uno **en silencio**. Con
 * `censo_poblacional` en dos schemas eso ya pasó una vez, y el gate midió los
 * snapshots de una tabla mientras la puerta escribía en la otra.
 *
 * ⇒ El destino real se lee del LEDGER, no se supone. Un desajuste no se disimula:
 * invalida la medición entera y por eso sale con su propio código.
 */
function verificarDestino(ds: Dataset, e: Efecto): void {
  if (!e.txn) fatal(`la txn ${e.txnId} que devolvió la puerta NO está en el ledger`, 2);
  if (e.txn.dataset_id !== ds.id) {
    fatal(
      `el DML se registró sobre el dataset ${e.txn.dataset_id} y el gate mide ${ds.id}.\n` +
        `   El \`writeTarget\` se declaró por nombre ("${ds.name}") y la puerta resolvió OTRA coordenada.\n` +
        `   No se mide sobre la tabla equivocada: pasa el datasetId explícito (§12·2).`,
      4,
    );
  }
}

async function main(): Promise<void> {
  console.log('═══ GATE W3·b · ¿ESCRIBE EL CAMINO DEL PRODUCTO? ═══\n');
  const fallos: string[] = [];

  const ds = await resolverDataset(process.argv[2]);
  if (!ds.created_by) fatal(`el dataset ${ds.id} no tiene \`created_by\`: no hay identidad con la que entrar por la puerta`, 3);

  const st = await getTableStatus(ds.id).catch((e) => fatal(`no se pudo leer la tabla: ${e.message}`, 70));
  if (!st!.tableExists) fatal(`la tabla física de ${ds.name} no existe en el catálogo: no hay dónde escribir`, 3);
  const col = st!.columns.find((c) => !c.startsWith('__'));
  if (!col) fatal(`la tabla no expone ninguna columna de usuario: no se puede construir el DML efectivo`, 3);

  console.log(`dataset : ${ds.name} · ${ds.id}`);
  console.log(`tabla   : ${st!.identifier} · ${st!.snapshotCount} snapshots · ${st!.totalRecords} filas`);
  console.log(`columna : ${col}\n`);

  // ── ① NEGATIVO · el no-op pasa y NO publica snapshot ──────────────────────
  console.log('① NEGATIVO · un DML que no casa ninguna fila NO debe publicar snapshot');
  const noop = await ejecutarDml(ds, `DELETE FROM ${ds.name} WHERE 1 = 0`);
  verificarDestino(ds, noop);
  console.log(`   DELETE … WHERE 1 = 0 → aceptado en ${noop.ms} ms · txn=${noop.txnId?.slice(0, 8)}`);
  console.log(`   snapshots ${noop.snapshotsAntes} → ${noop.snapshotsDespues} ${noop.snapshotsDespues === noop.snapshotsAntes ? '✅' : '⛔'}`);
  console.log(`   ledger: status=${noop.txn.status} type=${noop.txn.type} attribution=${noop.txn.metadata?.snapshot_attribution}`);
  if (noop.snapshotsDespues !== noop.snapshotsAntes) {
    fallos.push(`el no-op publicó ${noop.snapshotsDespues - noop.snapshotsAntes} snapshot(s): un DELETE que no casa nada no debe tocar el historial`);
  }

  // ── ② POSITIVO · el DML efectivo publica EXACTAMENTE uno ──────────────────
  //
  // ⚠️⚠️ EL DESTINO VA **CUALIFICADO**, y no es un detalle de estilo: es la forma que
  // escribe un usuario (`UPDATE main.default.diets SET …`). Este gate usaba el nombre
  // PELADO y por eso NO VIO la regresión que llegó a producción — la puerta anteponía
  // el namespace a un token que ya lo traía y Spark recibía
  // `main.default.main.default.diets`. §12·2: la sonda tiene que medir el mismo
  // vocabulario que el sistema real, y «lo que le venía bien al gate» no lo es.
  const destinoCualificado = `${st!.namespace}.${ds.name}`;
  console.log('\n② POSITIVO · un DML efectivo publica EXACTAMENTE un snapshot');
  console.log(`   destino CUALIFICADO (como lo escribe un usuario): ${destinoCualificado}`);
  const efectivo = await ejecutarDml(ds, `UPDATE ${destinoCualificado} SET \`${col}\` = \`${col}\``, destinoCualificado);
  verificarDestino(ds, efectivo);
  const nuevos = efectivo.snapshotsDespues - efectivo.snapshotsAntes;
  console.log(`   UPDATE … SET \`${col}\` = \`${col}\` → aceptado en ${efectivo.ms} ms · txn=${efectivo.txnId?.slice(0, 8)}`);
  console.log(`   snapshots ${efectivo.snapshotsAntes} → ${efectivo.snapshotsDespues} (${nuevos >= 0 ? '+' : ''}${nuevos}) ${nuevos === 1 ? '✅' : '⛔'}`);
  if (nuevos !== 1) {
    fallos.push(`aparecieron ${nuevos} snapshots y se esperaba 1: el DML efectivo no commiteó, o alguien se interleavó`);
  }

  // ── ③ EL LEDGER ───────────────────────────────────────────────────────────
  console.log('\n③ el ledger, sobre el DML efectivo');
  const t = efectivo.txn;
  const ventana = t.committed_at ? new Date(t.committed_at).getTime() - new Date(t.created_at).getTime() : null;
  console.log(`   ${t.id.slice(0, 8)} type=${t.type} status=${t.status} row_count=${t.row_count}`);
  console.log(`   metadata: engine=${t.metadata?.engine} attributable=${t.metadata?.attributable} attribution=${t.metadata?.snapshot_attribution}`);
  console.log(`   write_target: ${t.metadata?.write_target}`);
  console.log(`   ventana created_at → committed_at: ${ventana ?? '—'} ms`);
  if (t.status !== 'committed') fallos.push(`la txn quedó \`${t.status}\` y no \`committed\`: el camino escribe pero no cierra`);
  if (t.type !== 'UPDATE') {
    fallos.push(`el ledger clasificó un UPDATE como \`${t.type}\`: el verbo del asiento no describe la operación`);
  }

  // ── ④ EL MOTOR DECLARADO ──────────────────────────────────────────────────
  console.log('\n④ el motor');
  console.log(`   la puerta declara: engine=${efectivo.motorDeclarado} · el ledger: engine=${t.metadata?.engine}`);
  if (efectivo.motorDeclarado !== 'spark' || t.metadata?.engine !== 'spark') {
    fallos.push(
      `se declara \`engine="${efectivo.motorDeclarado}"\` / ledger \`"${t.metadata?.engine}"\` y desde W2 la escritura la sirve **spark** ` +
        `(el log de la puerta dice \`motor=spark op=write\`). Es la mentira que D8 viene a cerrar.`,
    );
  }

  // ── DIAGNÓSTICO DE W3·c — mide, NO juzga ──────────────────────────────────
  console.log('\n─── diagnóstico de W3·c (no suspende este gate) ───');
  try {
    const op = await getOperationStatus(ds.id, efectivo.txnId!);
    if (op.landed) {
      console.log(`   ✅ el snapshot lleva el \`txn.id\` como \`carbon.operation-id\` (snapshot=${op.snapshotId})`);
      console.log('   ⇒ W3·c ya no haría falta: `ratify` puede verificar esta transacción.');
    } else {
      console.log(`   ❌ el snapshot NO lleva el \`txn.id\` (tabla_existe=${op.tableExists} snapshots=${op.snapshotCount})`);
      console.log('   ⇒ ESTADO CONOCIDO: la cara firma con un uuid propio (W2·D6). Es lo que cierra W3·c.');
    }
  } catch (e: any) {
    console.log(`   ⚠️  no se pudo preguntar al catálogo: ${String(e?.message ?? e).slice(0, 160)}`);
    console.log('   ⇒ «no sé» ≠ «no casa». No se concluye nada.');
  }

  if (fallos.length) {
    console.error('\n⛔ GATE W3·b EN ROJO');
    fallos.forEach((f) => console.error(`   · ${f}`));
    process.exit(2);
  }
  console.log('\n🏁 GATE W3·b VERDE — el camino del producto ESCRIBE: puerta → motor → cara → catálogo → ledger.');
}

main().catch((e) => fatal(`el gate no pudo completarse: ${(e as Error).message}`, 70));
