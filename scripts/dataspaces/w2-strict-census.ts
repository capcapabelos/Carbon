/**
 * GATE de W·2 — ¿cuántos datasets NATIVOS sirve hoy un lector STRICT, y qué les pasa?
 *
 * W·2 quiere retirar el oráculo de frescura para datasets nativos, con este
 * argumento: para un dataset nativo `dataset_rows` está VACÍO, así que preguntar
 * «¿va Iceberg al día respecto de PG?» no tiene sentido, y la caída a PG que el
 * oráculo protege es justo la que rompe.
 *
 * El argumento es correcto y está INCOMPLETO. Retirar el oráculo solo no cambia
 * nada observable, porque **son TRES compuertas en serie** y el oráculo es la
 * segunda:
 *
 *   1. EL MODO del puerto — `read-router.ts:126` sólo consulta la frescura
 *      `if (mode !== 'off')`, y los lectores STRICT están declarados con
 *      `defaultMode: 'off'`. Con el modo en `off` el oráculo NI SE MIRA.
 *   2. EL ORÁCULO — `caught_up`, el EXISTS sobre `iceberg_sync_log`.
 *   3. LA IDENTIDAD — `icebergIdentityReady` (`freshness.ts:91-108`) lee
 *      `iceberg_sync_log.has_identity` y también hace caer a PG.
 *
 * Este censo mide las tres, dataset a dataset, y responde lo único que decide si
 * W·2 es urgente o teórico: **¿hay hoy alguien sirviendo vacío?**
 *
 * SÓLO LECTURA. Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/w2-strict-census.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { READER_REGISTRY, pickPortMode } from '../../lib/lakehouse/port-registry';
import { icebergFreshness, icebergIdentityReady } from '../../lib/lakehouse/freshness';

async function main(): Promise<void> {
  console.log('═══ GATE W·2 · lectores STRICT sobre datasets nativos ═══\n');

  // ── 1 · los lectores STRICT, de compile-time ──
  const strict = Object.entries(READER_REGISTRY)
    .filter(([, s]) => s.freshness === 'STRICT')
    .map(([id, s]) => ({ id, defaultMode: s.defaultMode }));
  console.log(`Lectores STRICT declarados: ${strict.length}`);
  for (const r of strict) console.log(`  · ${r.id.padEnd(24)} defaultMode=${r.defaultMode}`);

  // ── 2 · los overrides vivos: lo único que puede sacar a un puerto de `off` ──
  const { data: flags } = await supabaseAdmin
    .from('lakehouse_read_flags')
    .select('reader_id, mode, scope_workspace_id, scope_dataset_id');
  const rows = (flags ?? []) as any[];
  console.log(`\nFilas en lakehouse_read_flags: ${rows.length}`);
  for (const f of rows) {
    const scope = f.scope_dataset_id ? `dataset ${String(f.scope_dataset_id).slice(0, 8)}`
      : f.scope_workspace_id ? `workspace ${String(f.scope_workspace_id).slice(0, 8)}` : 'GLOBAL';
    console.log(`  · ${String(f.reader_id).padEnd(24)} mode=${String(f.mode).padEnd(12)} ${scope}`);
  }

  // ── 3 · los datasets nativos ──
  const { data: txns } = await supabaseAdmin
    .from('dataset_transactions')
    .select('dataset_id')
    .eq('metadata->>sink', 'iceberg_native')
    .limit(5000);
  const nativeIds = Array.from(new Set((txns ?? []).map((t: any) => t.dataset_id as string)));
  const { data: dsRows } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id')
    .in('id', nativeIds.length ? nativeIds : ['00000000-0000-0000-0000-000000000000']);
  const dsById = new Map((dsRows ?? []).map((d: any) => [d.id as string, d]));
  console.log(`\nDatasets nativos: ${nativeIds.length}\n`);

  // ── 4 · la pregunta que decide: ¿alguien sirve VACÍO? ──
  let servedByIceberg = 0;
  let wouldServeEmpty = 0;
  const detail: string[] = [];

  for (const id of nativeIds) {
    const ds = dsById.get(id);
    const wsId = (ds?.workspace_id as string) ?? null;
    const fresh = await icebergFreshness(id).catch(() => null);
    const identityOk = await icebergIdentityReady(id).catch(() => false);

    for (const r of strict) {
      const relevant = rows.filter((f) => f.reader_id === r.id);
      const mode = pickPortMode(relevant as any, id, wsId, r.defaultMode as any);
      if (mode === 'off') {
        // El dataset es NATIVO: sus filas viven en R2, no en `dataset_rows`.
        // Servir PG aquí es servir VACÍO — el fallo, no la protección.
        wouldServeEmpty++;
        continue;
      }
      if (!fresh?.caughtUp) {
        wouldServeEmpty++;
        detail.push(`  ⚠ ${r.id} · ${ds?.name ?? id.slice(0, 8)} — modo=${mode} pero caught_up=false → PG VACÍO`);
        continue;
      }
      if (!identityOk) {
        detail.push(`  ⚠ ${r.id} · ${ds?.name ?? id.slice(0, 8)} — caught_up pero has_identity=false → PG en lecturas con identidad`);
      }
      servedByIceberg++;
    }
  }

  const total = nativeIds.length * strict.length;
  console.log('── veredicto ──');
  console.log(`  pares (dataset nativo × lector STRICT): ${total}`);
  console.log(`  servidos por Iceberg de verdad ........ ${servedByIceberg}`);
  console.log(`  EXPUESTOS a caer a PG (= VACÍO) ....... ${wouldServeEmpty}`);
  console.log(
    '\n  ⚠ Calibración: «expuesto» ≠ «roto». El censo cruza TODOS los lectores con\n' +
      '    TODOS los datasets nativos; que un par sea expuesto sólo significa que SI\n' +
      '    esa superficie leyera ese dataset, leería vacío. Cuántos se ejercitan de\n' +
      '    verdad depende del uso, y eso este censo no lo mide.',
  );
  if (detail.length) {
    console.log('\n── casos que NO son el modo (el oráculo o la identidad) ──');
    for (const d of detail.slice(0, 20)) console.log(d);
  }

  console.log(
    servedByIceberg === 0
      ? '\n  ⇒ HOY NADIE sirve un nativo por un lector STRICT. El oráculo les es' +
        '\n    IRRELEVANTE: la compuerta que manda es el MODO. W·2 no es urgente —' +
        '\n    es la condición para poder encender esos puertos algún día, y el orden' +
        '\n    correcto es MODO primero, oráculo después.\n'
      : `\n  ⇒ ${servedByIceberg} pares SÍ se sirven por Iceberg. W·2 toca camino vivo:` +
        '\n    hay que retirar las tres compuertas con canario, no de golpe.\n',
  );
}

main().catch((e) => {
  console.error('\n✗', e?.message ?? e, '\n');
  process.exit(1);
});
