/**
 * GATE de N·1 — romper el espejo de nombres, medido en vivo.
 *
 * La propiedad decisiva de N·1 no es «el namespace tiene otra forma». Es:
 *
 *   **RENOMBRAR EL SCHEMA DEJA DE MOVER DATOS.**
 *
 * Bajo el régimen de espejo (`{catalog.slug}.{schema.slug}`) eso era imposible por
 * construcción: el nombre físico derivaba del lógico, así que renombrar habría
 * dejado la tabla en un namespace que ya no existe. Por eso se pineó a la
 * defensiva. Bajo el régimen opaco (`{env}.w_{workspace}`) la taxonomía no es una
 * entrada, y este harness lo comprueba EJECUTÁNDOLO, no razonándolo.
 *
 * Qué hace, sobre un workspace de canary:
 *   1. crea un dataset y escribe un snapshot nativo → nace en namespace OPACO
 *   2. lee el dato (por la puerta) y comprueba el contenido
 *   3. RENOMBRA el schema del dataset
 *   4. vuelve a leer → debe seguir funcionando y devolver lo mismo
 *   5. comprueba que `datasets.iceberg_namespace` NO cambió con el renombrado
 *   6. limpia lo que creó
 *
 * PREREQUISITOS (no los simula; si faltan, aborta diciendo cuál):
 *   · `LAKEHOUSE_ENV` y `LAKEHOUSE_OPAQUE_NS_WORKSPACES` con el workspace de prueba
 *   · ml-runner + Lakekeeper + R2 vivos (escribe de verdad)
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/n1-opaque-namespace-gate.ts <workspaceId>
 */
import supabaseAdmin from '../../lib/db/client';
import { writeIcebergNativeSnapshot } from '../../lib/lakehouse/iceberg-native-write';
import { loadItemForConsumption } from '../../lib/compute/junction';
import { opaqueNamespaceFor } from '../../lib/lakehouse/opaque-namespace';

let failures = 0;
function check(ok: boolean, label: string, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}
function step(t: string): void {
  console.log(`\n${t}`);
}

/** `{env}.w_<32 hex>` — la forma que N·1 acuña. Cubierta también en
 *  lib/lakehouse/opaque-namespace.test.ts, para no depender de una corrida viva. */
const OPAQUE_NS_SHAPE = /^[a-z][a-z0-9_]*\.w_[0-9a-f]{32}$/;

const ROWS = [
  { id: 1, ciudad: 'A Coruña' },
  { id: 2, ciudad: 'Vigo' },
  { id: 3, ciudad: 'Ourense' },
];

async function main(): Promise<void> {
  const workspaceId = process.argv[2];
  if (!workspaceId) throw new Error('uso: … n1-opaque-namespace-gate.ts <workspaceId>');

  console.log('═══ GATE N·1 · el espejo de nombres, roto y medido ═══');

  step('0 · prerequisitos (no se simulan)');
  const expected = opaqueNamespaceFor(workspaceId);
  if (!expected) {
    throw new Error(
      'el canary NO está encendido para este workspace. Hacen falta LAS DOS:\n' +
        `  LAKEHOUSE_ENV=<prod|test>\n  LAKEHOUSE_OPAQUE_NS_WORKSPACES=${workspaceId}`,
    );
  }
  check(true, 'canary encendido', `namespace esperado: ${expected}`);

  // ── Se crea el andamio de prueba: schema propio para poder renombrarlo sin
  //    tocar nada de nadie. Los ids se sacan del try para que la limpieza corra
  //    SIEMPRE: un gate que falla a mitad no puede dejar basura en el
  //    control-plane real.
  let schemaId: string | null = null;
  let datasetId: string | null = null;
  try {
  step('1 · crear schema + dataset de prueba y escribir un snapshot nativo');
  const stamp = Date.now();
  const { data: cat } = await supabaseAdmin
    .from('catalogs').select('id').eq('workspace_id', workspaceId).limit(1).maybeSingle();
  if (!cat) throw new Error(`el workspace ${workspaceId} no tiene catálogo`);

  // `datasets.project_id` es NOT NULL en la BD viva — confirma que project & files
  // es portante y no legacy (lo que declaró la migración 20261249).
  const { data: proj } = await supabaseAdmin
    .from('user_projects').select('id').eq('workspace_id', workspaceId).limit(1).maybeSingle();
  if (!proj) throw new Error(`el workspace ${workspaceId} no tiene proyecto`);

  const { data: schema, error: schErr } = await supabaseAdmin
    .from('schemas')
    .insert({ catalog_id: (cat as any).id, workspace_id: workspaceId, name: `n1_gate_${stamp}` })
    .select('id, name, slug').single();
  if (schErr || !schema) throw new Error(`no se pudo crear el schema: ${schErr?.message}`);
  schemaId = (schema as any).id as string;

  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .insert({
      workspace_id: workspaceId,
      schema_id: (schema as any).id,
      name: `n1_gate_${stamp}`,
      service: 'n1_gate',
      created_by: 'n1-gate', // NOT NULL; es texto libre (mismo trato que 'edc-sync-worker')
      project_id: (proj as any).id,
      schema: [{ name: 'id', type: 'Integer' }, { name: 'ciudad', type: 'String' }],
    })
    .select('id').single();
  if (dsErr || !ds) throw new Error(`no se pudo crear el dataset: ${dsErr?.message}`);
  datasetId = (ds as any).id as string;

  await writeIcebergNativeSnapshot({
    datasetId,
    workspaceId,
    columns: [{ name: 'id', type: 'Integer' }, { name: 'ciudad', type: 'String' }],
    writeMode: 'replace',
    rows: (async function* () { for (const r of ROWS) yield r; })(),
  });

  const { data: born } = await supabaseAdmin
    .from('datasets').select('iceberg_namespace').eq('id', datasetId).maybeSingle();
  const bornNs = (born as any)?.iceberg_namespace as string | null;
  check(bornNs === expected, 'la tabla NACE en el namespace opaco', `${bornNs}`);
  // La forma, afirmada de verdad. (La primera versión de esta línea llevaba un
  // `|| true` y por tanto pasaba siempre: una comprobación que no puede fallar no
  // es una comprobación.)
  check(OPAQUE_NS_SHAPE.test(String(bornNs)), 'forma {env}.w_<32 hex>', String(bornNs));

  step('2 · leer por la puerta');
  const before = await loadItemForConsumption({ datasetId }, 'read', { readerId: 'export.stream', workspaceId });
  const pageBefore = await before.read({ limit: 10 });
  check(pageBefore.rows.length === ROWS.length, 'se leen las filas escritas', `${pageBefore.rows.length}`);

  // ── EL GATE. Bajo el régimen de espejo esto habría dejado la tabla apuntando a
  //    un namespace inexistente.
  step('3 · ⭐ RENOMBRAR el schema — el gesto que antes era imposible');
  const nuevoNombre = `n1_gate_renombrado_${stamp}`;
  const { error: renErr } = await supabaseAdmin
    .from('schemas').update({ name: nuevoNombre }).eq('id', (schema as any).id);
  check(!renErr, 'el schema se renombra', renErr?.message ?? nuevoNombre);

  step('4 · leer OTRA VEZ tras el renombrado');
  const after = await loadItemForConsumption({ datasetId }, 'read', { readerId: 'export.stream', workspaceId });
  const pageAfter = await after.read({ limit: 10 });
  check(pageAfter.rows.length === ROWS.length, 'la lectura SIGUE funcionando', `${pageAfter.rows.length} filas`);
  check(
    JSON.stringify(pageAfter.rows) === JSON.stringify(pageBefore.rows),
    'y devuelve exactamente lo mismo',
  );

  step('5 · la ubicación física NO se movió');
  const { data: post } = await supabaseAdmin
    .from('datasets').select('iceberg_namespace').eq('id', datasetId).maybeSingle();
  check(
    (post as any)?.iceberg_namespace === bornNs,
    'iceberg_namespace intacto tras renombrar',
    `${(post as any)?.iceberg_namespace}`,
  );

  } finally {
    step('6 · limpieza (corre pase lo que pase)');
    if (datasetId) await supabaseAdmin.from('datasets').delete().eq('id', datasetId);
    if (schemaId) await supabaseAdmin.from('schemas').delete().eq('id', schemaId);
    console.log(`  ✓ control-plane limpio (dataset=${datasetId ?? '—'}, schema=${schemaId ?? '—'})`);
    console.log('  ⚠ la TABLA Iceberg queda huérfana: ml-runner no expone un drop.');
    console.log('    La recoge el barrido de retención — misma categoría que las 3 que ya expiró.');
  }

  console.log(`\n${failures === 0 ? '✓ GATE N·1 VERDE' : `✗ ${failures} fallo(s)`}\n`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error('\n✗', e?.message ?? e, '\n');
  process.exit(1);
});
