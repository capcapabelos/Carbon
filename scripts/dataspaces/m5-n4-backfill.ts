/**
 * M5 · N4 · BACKFILL — sellar el esquema de salida de las vistas que ya existen.
 *
 * A partir de N4 toda vista NACE con su esquema (se le pregunta al motor al crearla y
 * se persiste). Las que ya estaban no lo tienen: son **1** (medido). Este script se lo
 * calcula por el MISMO camino —la puerta— y lo sella:
 *
 *   · `datasets.schema`        → las columnas (lo que hace que salga en
 *                                `information_schema.columns` y en `DESCRIBE`)
 *   · `datasets.view_schema_id`→ el schema-id de la versión vigente
 *   · `dataset_view_versions`  → `schema` + `schema_id` de esa versión
 *
 * ⚠️ La fila de la versión es INMUTABLE por trigger, así que **no se puede UPDATE**.
 * Rellenar su esquema exige una versión NUEVA — que es exactamente lo que dice el
 * spec y lo que M4 blindó: si la salida se sella con la versión, sellarla a
 * posteriori ES una versión. Se crea la siguiente, con `origen: backfill-m5-n4`.
 *
 * VA EN SECO por defecto. Con `--aplicar` escribe.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m5-n4-backfill.ts [--aplicar]
 */
import supabaseAdmin from '../../lib/db/client';
import { runQuery } from '../../lib/compute/junction';
import { construirContrato, type ColumnaSalida } from '../../lib/warehouse/catalog-sql/view-contract';

const APLICAR = process.argv.includes('--aplicar');

async function main(): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, created_by, workspace_id, schema, view_definition, view_version_id, ' +
            'view_default_namespace, view_bindings, view_schema_id');
  if (error) { console.error(error.message); process.exit(1); }

  const vistas = (data ?? []).filter((d: any) => d.view_definition != null) as any[];
  const pendientes = vistas.filter((v) => !Array.isArray(v.schema) || v.schema.length === 0);

  console.log('═'.repeat(72));
  console.log(`M5 · N4 · BACKFILL DEL ESQUEMA DE SALIDA${APLICAR ? '' : '   (EN SECO — usa --aplicar)'}`);
  console.log('═'.repeat(72));
  console.log(`\nvistas: ${vistas.length} · sin esquema de salida: ${pendientes.length}\n`);

  for (const v of pendientes) {
    const principal = { userId: v.created_by as string, workspaceId: v.workspace_id as string };
    let cols: ColumnaSalida[] = [];
    try {
      const r = await runQuery(
        `SELECT * FROM (${v.view_definition}) AS _carbon_view_shape LIMIT 0`,
        principal,
        { maxRows: 1 },   // 0 lo rechaza duck-server (422); el LIMIT 0 es quien vacía
      );
      cols = (r.columns ?? []).map((c: any) => ({
        name: c.name, type: c.type ?? 'String', nullable: c.nullable !== false,
      }));
    } catch (e: any) {
      console.log(`  ❌ ${v.name}: el motor no pudo decir qué devuelve — ${String(e.message).slice(0, 120)}`);
      console.log('     (se MARCA, no se adivina: la vista se queda sin esquema y se ve en el censo)');
      continue;
    }

    console.log(`  ✅ ${v.name} → ${cols.length} columnas: ${cols.map((c) => `${c.name}:${c.type}`).join(', ')}`);

    if (!APLICAR) continue;

    // Versión NUEVA: la vigente es inmutable (trigger de M4). Sellar a posteriori ES
    // una versión, y el historial cuenta la verdad — la anterior nació sin esquema.
    const siguiente = ((v.view_version_id as number) ?? 0) + 1;
    const { data: previas } = await supabaseAdmin
      .from('dataset_view_versions').select('schema_id, schema')
      .eq('dataset_id', v.id).order('version_id', { ascending: true });

    const contrato = construirContrato({
      ataduras: [],
      defaultNamespace: (v.view_default_namespace as string[]) ?? ['main', 'default'],
      versionId: siguiente,
      autor: v.created_by,
      esquemaSalida: cols,
      esquemasPrevios: (previas ?? []) as any,
    });
    // Las ataduras NO se recalculan aquí: son de M4 y ya están selladas. Se
    // transportan tal cual — recalcularlas sería re-atar por la puerta de atrás.
    const bindings = (v.view_bindings as Record<string, string>) ?? {};

    const { error: eVer } = await supabaseAdmin.from('dataset_view_versions').insert({
      dataset_id: v.id,
      version_id: siguiente,
      sql: v.view_definition,
      dialect: contrato.dialect,
      default_catalog: contrato.defaultCatalog,
      default_namespace: contrato.defaultNamespace,
      bindings,
      summary: { ...contrato.summary, origen: 'backfill-m5-n4' },
      schema: cols,
      schema_id: contrato.schemaId,
      created_by: v.created_by,
    });
    if (eVer) { console.log(`     ⚠️ versión: ${eVer.message}`); continue; }

    const { error: eDs } = await supabaseAdmin.from('datasets').update({
      schema: cols,
      view_version_id: siguiente,
      view_schema_id: contrato.schemaId,
    }).eq('id', v.id);
    if (eDs) { console.log(`     ⚠️ dataset: ${eDs.message}`); continue; }

    console.log(`     → sellada como v${siguiente} · schema_id=${contrato.schemaId}`);
  }

  console.log(`\n${'═'.repeat(72)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
