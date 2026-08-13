#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w5-0-reconocimiento.ts
//
// ⭐ W5·0 · EL RECONOCIMIENTO DE LA COLA HISTÓRICA — antes de cerrar nada.
// Spec: docs/architecture/w3-ledger-idempotencia.md §5 (W3·e/W5)
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w5-0-reconocimiento.ts
//
// ── POR QUÉ NO SE EMPIEZA CORRIENDO `ratify --apply` ────────────────────────
//
// Porque `aborted` es una AFIRMACIÓN y es irreversible de hecho: quien lea el ledger
// después leerá «esta escritura no ocurrió». `ratify` la puede demostrar cuando la
// operación está marcada; para las 12 del editor por DuckDB **no lo está**, y ahí no
// hay demostración posible por esa vía.
//
// ⇒ Esto NO ESCRIBE NADA. Contesta tres preguntas, y la tercera es la que decide qué
// se puede hacer con la parte irresoluble:
//
//   1 · ¿Qué veredicto daría `ratify` HOY sobre cada `open`? (dry-run, veredicto real)
//   2 · ¿Cuántas pasadas hacen falta? El cortacircuitos para a los 3 abortos.
//   3 · ⭐ **¿Se puede saber qué pasó con las inverificables SIN la marca?**
//       Su snapshot no lleva `carbon.operation-id`, pero la tabla tiene HISTORIAL: si
//       en la ventana de esas transacciones no apareció NINGÚN snapshot, entonces
//       ninguna aterrizó — y eso sí es demostrable, aunque no sea por operación.
//       Es reconciliación FORENSE: evidencia sobre el conjunto, no sobre cada una.
// ═══════════════════════════════════════════════════════════════════

import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '../../lib/db/client';
import { ratifyTransaction, RATIFY_MAX_ABORTS_PER_CYCLE } from '../../lib/compute/ratify';
import { getTableStatus } from '../../lib/lakehouse/table-status-client';
import { VENTANA_EN_VUELO_MS } from '../../lib/governance/write-claim';

const US = String.fromCharCode(31);
const fatal = (m: string, c = 1): never => { console.error(`\n⛔ ${m}`); process.exit(c); };

interface Txn {
  id: string; dataset_id: string; type: string; created_at: string;
  metadata: Record<string, unknown> | null;
}

/** Los snapshots de una tabla, por LA CARA, con su timestamp y su firma. */
async function snapshots(workspaceId: string, namespace: string, tabla: string) {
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
  return ((md.snapshots ?? []) as any[])
    .map((s) => ({
      id: String(s['snapshot-id']),
      ts: Number(s['timestamp-ms']),
      op: s.summary?.['carbon.operation-id'] ?? null,
      principal: s.summary?.['carbon.principal'] ?? null,
      operation: s.summary?.operation ?? null,
    }))
    .sort((a, b) => a.ts - b.ts);
}

async function main(): Promise<void> {
  console.log('═══ W5·0 · RECONOCIMIENTO DE LA COLA HISTÓRICA ═══');
  console.log('    (no escribe nada)\n');

  const { data, error } = await supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, created_at, metadata')
    .eq('status', 'open')
    .order('created_at', { ascending: true });
  if (error) fatal(`no se pudo leer la cola: ${error.message}`);
  const cola = (data ?? []) as unknown as Txn[];

  // ── 1 · LOS VEREDICTOS, POR POBLACIÓN ─────────────────────────────────────
  console.log(`【1】 VEREDICTOS DE \`ratify\` (dry-run · reales) · ${cola.length} abiertas\n`);
  const porVeredicto = new Map<string, Txn[]>();
  for (const t of cola) {
    const r = await ratifyTransaction(t as any, { dryRun: true });
    (porVeredicto.get(r.verdict) ?? porVeredicto.set(r.verdict, []).get(r.verdict)!).push(t);
  }
  for (const [v, ts] of [...porVeredicto].sort((a, b) => b[1].length - a[1].length)) {
    const writers = new Map<string, number>();
    for (const t of ts) {
      const w = (t.metadata?.writer as string) ?? '(sin writer)';
      writers.set(w, (writers.get(w) ?? 0) + 1);
    }
    console.log(`     ${String(ts.length).padStart(3)} × ${v.padEnd(13)} ${[...writers].map(([w, n]) => `${n} ${w}`).join(' · ')}`);
  }

  // ── 2 · CUÁNTAS PASADAS ───────────────────────────────────────────────────
  const abortables = porVeredicto.get('aborted')?.length ?? 0;
  const pasadas = Math.ceil(abortables / RATIFY_MAX_ABORTS_PER_CYCLE);
  console.log(`\n【2】 EL CORTACIRCUITOS · ${abortables} abortos legítimos · tope ${RATIFY_MAX_ABORTS_PER_CYCLE}/pasada ⇒ **${pasadas} pasadas**`);
  console.log('     No es un obstáculo: es el diseño. Con la cola normalmente a cero, N abortos');
  console.log('     de golpe son más probablemente un fallo sistémico que N escrituras perdidas.');

  // ── 3 · ⭐ LA FORENSE DE LAS INVERIFICABLES ───────────────────────────────
  const inverificables = porVeredicto.get('unverifiable') ?? [];
  console.log(`\n【3】 ⭐ LAS ${inverificables.length} INVERIFICABLES — ¿se puede saber qué pasó SIN la marca?\n`);
  if (!inverificables.length) {
    console.log('     (ninguna)');
  } else {
    const porDataset = new Map<string, Txn[]>();
    for (const t of inverificables) {
      (porDataset.get(t.dataset_id) ?? porDataset.set(t.dataset_id, []).get(t.dataset_id)!).push(t);
    }
    for (const [dsId, ts] of porDataset) {
      const { data: ds } = (await supabaseAdmin
        .from('datasets').select('id, name, workspace_id, iceberg_namespace').eq('id', dsId).maybeSingle()) as any;
      const primera = new Date(ts[0]!.created_at).getTime();
      const ultima = new Date(ts[ts.length - 1]!.created_at).getTime();
      console.log(`  dataset ${ds?.name ?? '(sin nombre)'} · ${dsId}`);
      console.log(`    ${ts.length} txn entre ${new Date(primera).toISOString()} y ${new Date(ultima).toISOString()}`);

      const st = await getTableStatus(dsId).catch((e: any) => ({ error: e.message } as any));
      if (st.error || !st.tableExists) {
        console.log(`    ⇒ la tabla NO existe en el catálogo (${st.error ?? 'table_exists=false'})`);
        console.log('       ⭐ VEREDICTO FORENSE: no aterrizó ninguna. No hay dónde hubieran aterrizado.');
        continue;
      }
      console.log(`    tabla: ${st.identifier} · ${st.snapshotCount} snapshots · ${st.totalRecords} filas`);

      try {
        const snaps = await snapshots(ds.workspace_id, ds.iceberg_namespace ?? 'main.default', st.identifier.split('.').pop()!);
        // ⭐ La ventana se cierra con VENTANA_EN_VUELO_MS, el MISMO número que acota el
        // claim de W3·c, y no por elegancia: está justificado por una medición —la
        // ventana real de un DML del editor es de ~7 s— y usar dos números distintos
        // para «cuánto puede tardar un commit» es como se cuelan los fallos que sólo
        // pasan a veces.
        //
        // ⚠️ La primera versión usaba +1 h y salió AMBIGUA sobre una tabla en la que se
        // estuvo escribiendo toda la tarde: la ventana ancha metía dentro snapshots de
        // otras operaciones. Una ventana mal elegida no da un veredicto malo — da un
        // «no sé» que parece un «pudo pasar».
        const desde = primera;
        const hasta = ultima + VENTANA_EN_VUELO_MS;
        const dentro = snaps.filter((s) => s.ts >= desde && s.ts <= hasta);
        console.log(
          `    snapshots en la ventana [primera txn … última+${VENTANA_EN_VUELO_MS / 60_000} min]: ${dentro.length} de ${snaps.length}`,
        );
        for (const s of dentro) {
          console.log(`      ${new Date(s.ts).toISOString()} ${s.operation} op=${s.op ?? '(sin firma)'} principal=${s.principal ?? '—'}`);
        }
        if (dentro.length === 0) {
          console.log('       ⭐⭐ VEREDICTO FORENSE: NINGUNA aterrizó — la tabla no publicó un solo');
          console.log('           snapshot en toda la ventana. No es por operación, pero es DEMOSTRABLE.');
        } else if (dentro.length < ts.length) {
          console.log(`       ⚠️ AMBIGUO: ${dentro.length} snapshots para ${ts.length} transacciones.`);
          console.log('           Algunas aterrizaron y no se puede decir cuáles. Ver §W5·b.');
        } else {
          console.log(`       ⚠️ ${dentro.length} snapshots ≥ ${ts.length} txn: pudieron aterrizar todas.`);
        }
      } catch (e: any) {
        console.log(`    ⚠️ no se pudo leer el historial: ${String(e.message).slice(0, 140)}`);
        console.log('       ⇒ «no sé» ≠ «no aterrizó». Sin historial no hay veredicto forense.');
      }
    }
  }

  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log('  reconocimiento terminado. No se ha escrito nada.');
  console.log('═══════════════════════════════════════════════════════════════');
}

main().catch((e) => fatal(`el reconocimiento no pudo completarse: ${(e as Error).message}`, 70));
