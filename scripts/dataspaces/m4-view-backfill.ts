/**
 * M4 · G3 · BACKFILL de las vistas — ata las referencias, y lo que no ata lo MARCA.
 *
 * La migración G1 les puso `dialect`, `default_namespace` y `version_id` porque son
 * derivables en SQL. Las ATADURAS no: exigen resolver los nombres del cuerpo contra el
 * catálogo del DUEÑO, y ésa es una regla que ya existe —`atarReferencias`— y que se usa
 * también al crear una vista. Una regla, dos llamantes; que es lo que M3 enseñó.
 *
 * ⚠️ **Marcar, no adivinar.** Si un nombre no resuelve, o si es ambiguo y ninguno de sus
 * candidatos está en el namespace de la vista, NO se elige por fecha: se deja sin atar y
 * se marca en `view_summary`. Una vista sin resolver es un fallo visible; una vista atada
 * a la tabla equivocada es un fallo que miente.
 *
 * El atado se guarda como una VERSIÓN NUEVA, no pisando la anterior: la v1 es el
 * registro de que la vista nació sin atar, y eso es historia, no basura.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m4-view-backfill.ts
 *   … --aplicar     escribe (por defecto va EN SECO)
 */
import supabaseAdmin from '../../lib/db/client';
import { leerWarehouse } from '../../lib/warehouse/catalog-sql/relations';
import { atarReferencias, bindingsDe, problemasDe } from '../../lib/warehouse/catalog-sql/view-contract';
import { rewriteDottedFromRefs, extractCteNames, scanTableRefs } from '../../lib/warehouse/query/sql-parse';

const APLICAR = process.argv.includes('--aplicar');

(async () => {
  const { data: vistas, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, created_by, workspace_id, view_definition, view_default_namespace, view_version_id, view_bindings')
    .not('view_definition', 'is', null);
  if (error) { console.error(error.message); process.exit(1); }

  const pendientes = (vistas ?? []).filter((v: any) => !v.view_bindings || Object.keys(v.view_bindings).length === 0);
  console.log(`\nvistas: ${vistas?.length ?? 0} · sin atar: ${pendientes.length}${APLICAR ? '' : '   (EN SECO — usa --aplicar)'}\n`);

  for (const v of pendientes as any[]) {
    const ns: string[] = v.view_default_namespace ?? [];
    const principal = { userId: v.created_by as string, workspaceId: v.workspace_id as string };
    const objs = await leerWarehouse(principal);

    // Los mismos tres pasos que hace `CREATE VIEW` para ver qué toca el cuerpo.
    // C1 · escaneo, no emisión — ver la nota en `handlers.ts`.
    const scanned = rewriteDottedFromRefs(v.view_definition, 'spark');
    const ctes = extractCteNames(scanned);
    const refs = scanTableRefs(scanned).names.filter((t) => !ctes.has(t.toLowerCase()));

    const ataduras = atarReferencias(refs, objs, ns);
    const problemas = problemasDe(ataduras);
    const bindings = bindingsDe(ataduras);

    console.log(`── ${v.name}  (${ns.join('.')})  v${v.view_version_id}`);
    for (const a of ataduras) {
      if (a.estado === 'atada') {
        const o = objs.find((x) => x.datasetId === a.datasetId)!;
        const homonimos = objs.filter((x) => x.name.toLowerCase() === a.ref.toLowerCase()).length;
        console.log(`   ✅ ${a.ref.padEnd(24)} → ${o.catalog}.${o.schemaName} (${o.rowCount} filas)${homonimos > 1 ? `   ⚠️ había ${homonimos} con ese nombre` : ''}`);
      } else if (a.estado === 'sin-resolver') {
        console.log(`   ❌ ${a.ref.padEnd(24)} → no existe en el catálogo del dueño`);
      } else {
        console.log(`   ⚠️ ${a.ref.padEnd(24)} → AMBIGUA (${a.candidatos.length} candidatos, ninguno en su namespace)`);
      }
    }

    if (!APLICAR) continue;

    if (problemas.length > 0) {
      // MARCAR. La vista sigue funcionando como antes (sin atar) y queda dicho por qué.
      const { error: e } = await supabaseAdmin.from('datasets')
        .update({ view_summary: { marca: 'sin-atar', motivos: problemas, fecha: new Date().toISOString() } })
        .eq('id', v.id);
      console.log(`   → MARCADA (${problemas.length} problema/s)${e ? ` · ERROR ${e.message}` : ''}`);
      continue;
    }

    const nueva = (v.view_version_id ?? 1) + 1;
    const { error: eVer } = await supabaseAdmin.from('dataset_view_versions').insert({
      dataset_id: v.id, version_id: nueva, sql: v.view_definition, dialect: 'duckdb',
      default_catalog: ns[0] ?? null, default_namespace: ns, bindings,
      summary: { origen: 'backfill-m4-g3', 'engine-name': 'duckdb' }, created_by: v.created_by,
    });
    if (eVer) { console.log(`   → ERROR versión: ${eVer.message}`); continue; }

    const { error: eDs } = await supabaseAdmin.from('datasets')
      .update({ view_bindings: bindings, view_version_id: nueva, view_summary: { origen: 'backfill-m4-g3' } })
      .eq('id', v.id);
    console.log(`   → ATADA · v${nueva}${eDs ? ` · ERROR ${eDs.message}` : ''}`);
  }
  process.exit(0);
})();
