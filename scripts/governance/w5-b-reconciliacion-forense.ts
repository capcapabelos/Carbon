#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w5-b-reconciliacion-forense.ts
//
// ⭐⭐ W5·b · LAS INVERIFICABLES — cerrarlas con EVIDENCIA, no con un supuesto.
// Spec: docs/architecture/w3-ledger-idempotencia.md §W5
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w5-b-reconciliacion-forense.ts [--apply]
//
// ── EL PROBLEMA ─────────────────────────────────────────────────────────────
//
// 12 transacciones del editor por DuckDB están `open` y `ratify` **no puede
// cerrarlas nunca**: su commit no lleva `carbon.operation-id` —DuckDB no puede
// estamparlo— así que preguntar por ellas al catálogo daría `landed:false` sobre
// datos que podrían estar. `ratify` lo dice y se retira, que es lo correcto.
//
// Quedarían `open` para siempre. Y `open` significa «no se sabe el desenlace», así
// que **no es un estado falso** — es un estado permanente, que es distinto y peor:
// contamina la cola de una herramienta cuyo valor depende de que cada entrada sea
// accionable.
//
// ── ⭐⭐ LA SALIDA: PREGUNTAR OTRA COSA ─────────────────────────────────────
//
// No se puede demostrar «esta operación no aterrizó». Sí se puede demostrar algo más
// fuerte cuando se cumple: **«la tabla no publicó NI UN SOLO snapshot en toda la
// ventana de estas transacciones»**. Si no hubo snapshots, no aterrizó ninguna —
// no por operación, pero es una demostración sobre el conjunto, y basta.
//
// Medido: las 11 de `animal_events` cubren del 2026-07-29 al 08-01 y su tabla tiene
// 12 snapshots, **0 dentro de la ventana**.
//
// ── ⚠️ LA REGLA QUE ESTO TOCA, Y POR QUÉ SE PUEDE TOCAR AQUÍ ────────────────
//
// `ratify.ts` dice: *«es el ÚNICO sitio del sistema autorizado a escribir 'aborted',
// porque es el único que puede DEMOSTRARLO»*. Esa regla protege del reconciliador
// automático que declara muertas escrituras vivas — y sigue intacta: `ratify` no
// cambia, y por su vía estas txn seguirán saliendo `unverifiable`.
//
// Esto es otra cosa, y por eso es un script aparte y no una rama de `ratify`:
//   · es MANUAL y puntual — nadie lo programa;
//   · **recalcula la evidencia en el momento**, no se fía de una medición previa;
//   · sólo actúa donde la evidencia es CONCLUYENTE (cero snapshots en ventana), y
//     ante cualquier otra cosa se retira dejando la txn como está;
//   · y **registra la evidencia en el propio asiento** (`metadata.reconciliation`),
//     para que quien lo lea dentro de un año vea por qué se cerró y con qué número.
//
// Un `aborted` sin su prueba al lado es exactamente lo que la regla prohíbe. Con la
// prueba escrita, es reconciliación.
// ═══════════════════════════════════════════════════════════════════

import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '../../lib/db/client';
import { ratifyTransaction } from '../../lib/compute/ratify';
import { getTableStatus } from '../../lib/lakehouse/table-status-client';
import { VENTANA_EN_VUELO_MS } from '../../lib/governance/write-claim';

const US = String.fromCharCode(31);
const fatal = (m: string, c = 1): never => { console.error(`\n⛔ ${m}`); process.exit(c); };

interface Txn {
  id: string; dataset_id: string; type: string; created_at: string;
  metadata: Record<string, unknown> | null;
}

async function snapshotsDe(workspaceId: string, namespace: string, tabla: string) {
  const cred = (process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').trim();
  const [id, ...r] = cred.split(':');
  const tr = await fetch((process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '').trim(), {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: r.join(':'), scope: 'openid' }),
  });
  const tok = ((await tr.json()) as { access_token: string }).access_token;
  const cara = `https://app.paladio.io/api/iceberg/v1/${prefijoDeCara(workspaceId)}`;
  const res = await fetch(`${cara}/namespaces/${encodeURIComponent(namespace.split('.').join(US))}/tables/${tabla}`, {
    headers: { authorization: `Bearer ${tok}` },
  });
  if (!res.ok) throw new Error(`loadTable ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const md = ((await res.json()) as any).metadata;
  return ((md.snapshots ?? []) as any[]).map((s) => Number(s['timestamp-ms']));
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  console.log('═══ W5·b · RECONCILIACIÓN FORENSE DE LAS INVERIFICABLES ═══');
  console.log(`    modo: ${apply ? '⚠️  APLICANDO' : 'dry-run (no escribe)'}\n`);

  const { data, error } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, created_at, metadata')
    .eq('status', 'open')
    .order('created_at', { ascending: true });
  if (error) fatal(`no se pudo leer la cola: ${error.message}`);

  // Sólo las que `ratify` declara inverificables. Las demás son SUYAS, y meterse en
  // su cola sería duplicar la autoridad sobre el mismo hecho.
  const candidatas: Txn[] = [];
  for (const t of (data ?? []) as unknown as Txn[]) {
    const r = await ratifyTransaction(t as any, { dryRun: true });
    if (r.verdict === 'unverifiable') candidatas.push(t);
  }
  console.log(`inverificables en la cola: ${candidatas.length}\n`);
  if (!candidatas.length) {
    console.log('✓ nada que reconciliar.');
    return;
  }

  const porDataset = new Map<string, Txn[]>();
  for (const t of candidatas) {
    (porDataset.get(t.dataset_id) ?? porDataset.set(t.dataset_id, []).get(t.dataset_id)!).push(t);
  }

  let cerradas = 0;
  let dejadas = 0;

  for (const [dsId, ts] of porDataset) {
    const { data: ds } = (await supabaseAdmin
      .from('datasets').select('id, name, workspace_id, iceberg_namespace').eq('id', dsId).maybeSingle()) as any;
    const desde = new Date(ts[0]!.created_at).getTime();
    const hasta = new Date(ts[ts.length - 1]!.created_at).getTime() + VENTANA_EN_VUELO_MS;
    console.log(`▶ ${ds?.name ?? '(sin nombre)'} · ${dsId} · ${ts.length} txn`);
    console.log(`  ventana: ${new Date(desde).toISOString()} → ${new Date(hasta).toISOString()}`);

    // ── LA EVIDENCIA, RECALCULADA AHORA ─────────────────────────────────────
    let enVentana: number;
    let totalSnapshots: number;
    try {
      const st = await getTableStatus(dsId);
      if (!st.tableExists) {
        // Sin tabla no hay dónde hubieran aterrizado. Es concluyente por otra vía.
        enVentana = 0;
        totalSnapshots = 0;
        console.log('  la tabla NO existe en el catálogo ⇒ no aterrizó ninguna');
      } else {
        const tss = await snapshotsDe(ds.workspace_id, ds.iceberg_namespace ?? 'main.default', st.identifier.split('.').pop()!);
        totalSnapshots = tss.length;
        enVentana = tss.filter((t) => t >= desde && t <= hasta).length;
        console.log(`  snapshots en ventana: ${enVentana} de ${totalSnapshots}`);
      }
    } catch (e: any) {
      // ⛔ Sin evidencia NO se cierra. «No pude mirar» ≠ «no aterrizó» — es el mismo
      // principio por el que `ratify` tiene el veredicto `unknown`.
      console.log(`  ⚠️ no se pudo obtener la evidencia: ${String(e.message).slice(0, 120)}`);
      console.log('     ⇒ se dejan como están. «No pude mirar» ≠ «no aterrizó».');
      dejadas += ts.length;
      continue;
    }

    if (enVentana !== 0) {
      console.log(`  ⚠️ NO CONCLUYENTE: hubo ${enVentana} snapshot(s) en la ventana.`);
      console.log('     Alguna pudo aterrizar y no se puede decir cuál ⇒ se dejan `open`.');
      dejadas += ts.length;
      continue;
    }

    console.log(`  ⭐ CONCLUYENTE: la tabla no publicó un solo snapshot en la ventana.`);
    if (!apply) {
      console.log(`  [dry-run] se cerrarían ${ts.length} txn como \`aborted\` con su evidencia.`);
      cerradas += ts.length;
      continue;
    }

    for (const t of ts) {
      // El metadata se FUSIONA, no se reemplaza: `sink`, `writer` y `engine` los leen
      // el poller del espejo y los censos. Perderlos por escribir la evidencia
      // encima sería cambiar un problema de contabilidad por otro.
      const metadata = {
        ...(t.metadata ?? {}),
        reconciliation: {
          method: 'forensic-window',
          by: 'w5-b-reconciliacion-forense',
          at: new Date().toISOString(),
          window_from: new Date(desde).toISOString(),
          window_to: new Date(hasta).toISOString(),
          snapshots_in_window: enVentana,
          table_snapshot_count: totalSnapshots,
          reason:
            'la tabla no publicó ningún snapshot en la ventana de estas transacciones, ' +
            'así que ninguna aterrizó. No es una prueba por operación (el commit de DuckDB ' +
            'no lleva marca): es una prueba sobre el conjunto.',
        },
      };
      const { error: err } = await supabaseAdmin
        .from('dataset_transactions')
        .update({ status: 'aborted', metadata })
        .eq('id', t.id)
        .eq('status', 'open'); // ⚠️ sólo si sigue abierta: si alguien la cerró entre medias, manda esa decisión
      if (err) {
        console.log(`    ⛔ ${t.id.slice(0, 8)}: no se pudo cerrar — ${err.message}`);
        dejadas++;
      } else {
        console.log(`    ✗ ${t.id.slice(0, 8)} → aborted (con evidencia)`);
        cerradas++;
      }
    }
  }

  console.log(`\ncerradas: ${cerradas} · dejadas como están: ${dejadas}`);
  if (!apply) console.log('\n(dry-run: no se ha escrito nada. Añade --apply para aplicarlo.)');
}

main().catch((e) => fatal(`la reconciliación no pudo completarse: ${(e as Error).message}`, 70));
