#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/s5-1-signed-write-gate.ts
//
// ⭐⭐ S5·1 · **¿EL ESCRITOR FIRMA LO QUE ESCRIBE?**
// Approach: docs/architecture/s5-write-maintenance-approach.md §1
//
// ── LO QUE SE CIERRA ───────────────────────────────────────────────
// `ratify.ts` tiene un veredicto —`unverifiable`— que existe **sólo** porque el
// escritor no sabe marcar el snapshot, y `withDmlControlPlane` estampa
// `attributable: false` por la misma razón. Hoy el ledger abre una transacción,
// el motor commitea, y unir las dos cosas es una **inferencia**.
//
// Spark acepta `snapshot-property.<clave>` en la escritura, y eso viaja DENTRO
// del mismo commit Iceberg que los datos. El `operationId` no es un id nuevo: es
// el de la transacción del ledger, que ya se abre —durable— antes del data-plane.
//
// ── EL GATE, Y SU NEGATIVO ─────────────────────────────────────────
//   ① snapshot escrito CON firma → su summary lleva `carbon.operation-id` = txn
//   ② snapshot escrito SIN firma → su summary NO la lleva
//
// Sin ②, un ① verde sólo probaría que «apareció un snapshot» — que es justo la
// inferencia que este gate viene a sustituir por un hecho.
//
// ⚠️ **La verificación se hace contra el CATÁLOGO, no contra lo que diga Spark.**
// El escritor informando de su propia escritura es exactamente la fuente que no
// vale: si el proceso muere entre el commit y su registro, su palabra no existe.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/s5-1-signed-write-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import supabaseAdmin from '../../lib/db/client';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

const DATASET = 'bc8cb76a-57af-453e-a012-3ef236d39ce6'; // `detalles_pedido`, en el COMPARTIDO
const TABLA = 'ds_bc8cb76a57af453ea0123ef236d39ce6';
const NS = ['main', 'test'];
// ⚠️ El COMPARTIDO: tras desplegar la costura, la cara enruta a este inquilino
// aquí (dedicated_storage=false). El canario de F2 vive en el del inquilino y
// dejó de verse — apuntar ahí daría un 404 que parece del gate y es del enrutado.
const WH_COMPARTIDO = '4fb824d4-7474-11f1-a803-a76bc6277e3c';
const US = String.fromCharCode(31); // separador de namespace, NUNCA literal

const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '').replace(/\/$/, '');
const k = (...args: string[]) => spawnSync('kubectl', args, { encoding: 'utf8' });
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

function driversDeS51(): string[] {
  const r = k('get', 'pods', '-n', 'spark', '-o', 'name', '--no-headers');
  return (r.stdout ?? '')
    .trim()
    .split('\n')
    .map((p) => p.replace('pod/', '').trim())
    .filter((p) => /^s5-1-write-.*-driver$/.test(p));
}

/**
 * Los summaries de los snapshots de la tabla, leídos DEL CATÁLOGO.
 *
 * ⚠️ **El token se pide EN CADA LLAMADA, no se captura una vez.** Los de Keycloak
 * caducan en ~5 min y este gate espera a un job de Spark que tarda más: la
 * primera versión construyó la cabecera al empezar y su verificación final murió
 * con `loadTable → 401` — un fallo de autenticación que se lee como «la tabla no
 * está». `upstreamToken()` ya cachea y refresca solo; el error era llamarlo una
 * sola vez.
 */
async function snapshots() {
  const H = { authorization: `Bearer ${await upstreamToken()}` };
  const r = await fetch(
    `${base}/catalog/v1/${WH_COMPARTIDO}/namespaces/${encodeURIComponent(NS.join(US))}/tables/${TABLA}`,
    { headers: H },
  );
  if (!r.ok) throw new Error(`loadTable → ${r.status}`);
  const md = (await r.json()).metadata;
  return (md.snapshots ?? []) as Array<{ 'snapshot-id': number; summary?: Record<string, string> }>;
}

async function main() {
  // ── ① El asiento del ledger, ANTES de escribir. Es el patrón de
  //     `withDmlControlPlane`: el «voy a» durable precede al data-plane.
  const { data: txn, error } = await supabaseAdmin
    .from('dataset_transactions')
    .insert({
      dataset_id: DATASET,
      type: 'APPEND',
      status: 'open',
      metadata: {
        sink: 'iceberg_native',
        engine: 'spark',
        writer: 's5-1-gate',
        // ⭐ La diferencia con DuckDB: aquí SÍ se va a poder demostrar.
        attributable: true,
      },
    })
    .select('id')
    .single();
  if (error || !txn) throw new Error(`no se pudo abrir la txn: ${error?.message}`);
  const opId = txn.id as string;
  console.log(`txn abierta (operationId) = ${opId}\n`);

  const antes = await snapshots();
  console.log(`snapshots antes: ${antes.length}`);

  // ── ② El operationId viaja al job por ConfigMap (no es un secreto).
  k('delete', 'configmap', 's5-1-operation', '-n', 'spark', '--ignore-not-found');
  const cm = k('create', 'configmap', 's5-1-operation', '-n', 'spark', `--from-literal=operationId=${opId}`);
  if (cm.status !== 0) throw new Error(`configmap: ${cm.stderr}`);

  k('delete', 'sparkapplication', 's5-1-write', '-n', 'spark', '--ignore-not-found');
  const t0 = Date.now();
  while (Date.now() - t0 < 90_000 && driversDeS51().length) await dormir(3000);

  const ap = k('apply', '-f', 'infra/gke/s5-1-write-signed.yaml');
  if (ap.status !== 0) throw new Error(`apply: ${ap.stderr}`);
  console.log('job lanzado, esperando…');

  const limite = Date.now() + 400_000;
  let salida = '';
  while (Date.now() < limite) {
    const pods = driversDeS51();
    if (pods.length === 1) {
      const logs = k('logs', '-n', 'spark', pods[0], '--tail=400');
      salida = logs.stdout ?? '';
      if (/S51RESULT: (FIN|ERROR)/.test(salida)) break;
    }
    await dormir(8000);
  }
  for (const l of salida.split('\n').filter((l) => l.includes('S51RESULT'))) console.log(`   ${l.trim()}`);

  // ── ③ LA VERIFICACIÓN, contra el catálogo ──────────────────────────
  const despues = await snapshots();
  const nuevos = despues.slice(antes.length);
  console.log(`\nsnapshots después: ${despues.length}  (nuevos: ${nuevos.length})`);

  const firmados = nuevos.filter((s) => s.summary?.['carbon.operation-id'] === opId);
  const sinFirma = nuevos.filter((s) => !s.summary?.['carbon.operation-id']);

  console.log(`\n${'═'.repeat(60)}`);
  // ⚠️ Evidencia, no ausencia: si no aparecieron snapshots nuevos, esto NO es un
  // suspenso — es que no se midió (el job pudo no llegar a escribir).
  if (nuevos.length < 2) {
    console.log(`⛔ SIN VEREDICTO: se esperaban 2 snapshots nuevos y hay ${nuevos.length}.`);
    console.log('   No es un aprobado ni un suspenso: el job no completó las dos escrituras.');
    await supabaseAdmin.from('dataset_transactions').update({ status: 'open' }).eq('id', opId);
    process.exit(2);
  }

  console.log(`  ① snapshot CON firma  : ${firmados.length} (esperado 1)`);
  for (const s of firmados) console.log(`      ${s['snapshot-id']}  carbon.operation-id=${s.summary!['carbon.operation-id']}`);
  console.log(`  ② snapshot SIN firma  : ${sinFirma.length} (esperado 1) — control negativo`);
  console.log('');

  if (firmados.length === 1 && sinFirma.length >= 1) {
    // El ledger se cierra POR OBSERVACIÓN DEL CATÁLOGO, que es el modelo que el
    // approach propone (opción C): el job es autónomo y el hecho lo afirma quien
    // tiene autoridad sobre él.
    await supabaseAdmin
      .from('dataset_transactions')
      .update({ status: 'committed', committed_at: new Date().toISOString() })
      .eq('id', opId);
    console.log('🟢 EL ESCRITOR FIRMA LO QUE ESCRIBE.');
    console.log('   El snapshot lleva `carbon.operation-id` = la txn del ledger, y el');
    console.log('   snapshot sin firmar NO la lleva. `attributable` deja de ser una');
    console.log('   promesa: `unverifiable` ya no es el único veredicto posible.');
  } else {
    console.log('🔴 LA FIRMA NO LLEGÓ AL CATÁLOGO.');
    console.log('   Los snapshots existen, así que la escritura funcionó: lo que');
    console.log('   falló es `snapshot-property`, no el motor.');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
