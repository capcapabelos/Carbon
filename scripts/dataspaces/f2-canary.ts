/**
 * F2 · EL DATASET CANARIO — nace en el warehouse DE SU INQUILINO y se lee POR LA CARA.
 *
 * Approach: docs/architecture/f2-catalog-substrate-approach.md
 *
 * ── POR QUÉ ESTE SCRIPT Y NO UNA MIGRACIÓN ─────────────────────────────────
 * F2·a encontró un 404: la cara enruta al warehouse del inquilino y ese warehouse
 * está vacío — las 86 tablas históricas viven en el compartido. La reacción
 * natural (mudarlas, «P5») se investigó y se REFUTÓ: P5 estaba retirada por el
 * owner porque esas tablas son sustrato de desarrollo, y hacerla exigiría montar
 * Spark (`rewrite_table_path` no existe en Trino, y las rutas van dentro de los
 * manifests).
 *
 * ⇒ Si las tablas viejas no son dato de cliente, F2 no necesita leerlas. Lo que
 *   F2 tiene que probar es EL CAMINO — y para eso sirve mejor una tabla que NAZCA
 *   hoy: por P3 (`tenantWarehouseNameForDataset`, ya cableado) nace en el
 *   warehouse del inquilino Y queda registrada en Index. Las dos mitades
 *   emparejadas por construcción, que es justo lo que a los dos candidatos que
 *   había les faltaba.
 *
 * ── QUÉ AFIRMA, EN ORDEN ───────────────────────────────────────────────────
 *   1. el dataset nace y queda en Index (fila en `datasets`)
 *   2. la escritura nativa commitea un snapshot Iceberg
 *   3. ⭐ la tabla está FÍSICAMENTE en el warehouse DEL INQUILINO — preguntado a
 *      Lakekeeper, no deducido de la configuración
 *   4. ⭐ el control negativo: NO está en el warehouse compartido
 *   5. se lee por el camino nativo (las filas, no sólo el catálogo)
 *
 * ⚠️ NO limpia: el canario tiene que sobrevivir para que la cara y Trino lo lean.
 *    Se borra con `--drop`.
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/f2-canary.ts
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/f2-canary.ts --drop
 */
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '../../lib/db/client';
import { workerDb } from '../../lib/db/worker-pool';
import { createDatasetArtifact } from '../../lib/workers/pipelines/dataset-output-materialiser';
import { loadItemForConsumption } from '../../lib/compute/junction';
import { tenantWarehouseNameForWorkspace, loadTenantWarehouse } from '../../lib/storage/tenant-warehouse';

const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const bad = (m: string) => console.log(`\x1b[31m  ✗ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m══ ${m}\x1b[0m`);
const assert = (c: unknown, m: string) => { if (!c) { bad(m); throw new Error(`ASSERT: ${m}`); } ok(m); };

/** El workspace con warehouse activo Y grants sembrados para `lakekeeper-trino`. */
const WORKSPACE = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NOMBRE = '__f2_canary';

/**
 * ⭐ EL SCHEMA IMPORTA, y no es un detalle de configuración.
 *
 * `c5-grants-seed` concede a `lakekeeper-trino` **listar todo el workspace pero
 * LEER sólo el schema `default`** — a propósito, para que exista una tabla sin
 * grant con la que probar la denegación (*«sin una tabla sin grant, el canario no
 * puede probar nada»*).
 *
 * La primera versión de este script cogió el primer proyecto que encontró y el
 * dataset nació bajo el schema *My first project* ⇒ `loadTable` devolvió **403 ·
 * falta TABLE_READ_PROPERTIES**. No era un fallo: era **la gobernanza aplicándose**.
 *
 * ⇒ Se explota: **dos canarios**, y el par prueba mucho más que uno solo —
 * que la puerta discrimina **por schema DENTRO del mismo inquilino**.
 */
const SCHEMA_CON_GRANT = '5af7e974-4cb0-4238-b4fc-9e360bf544d6';   // `default`

const SCHEMA = [
  { name: 'id', type: 'Integer', nullable: false, isPrimaryKey: true },
  { name: 'zona', type: 'String', nullable: false },
  { name: 'medida', type: 'Float', nullable: true },
];
const DATA = [
  { id: 1, zona: 'norte', medida: 10.5 },
  { id: 2, zona: 'sur', medida: 20.5 },
  { id: 3, zona: 'norte', medida: 30.5 },
];
async function* filas() { for (const r of DATA) yield r as Record<string, unknown>; }

/** Token de servicio contra Keycloak, para preguntarle a Lakekeeper. */
async function tokenCatalogo(): Promise<string> {
  const cred = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
  const sep = cred.indexOf(':');
  const res = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, sep),
      client_secret: cred.slice(sep + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!res.ok) throw new Error(`Keycloak ${res.status}`);
  return (await res.json()).access_token as string;
}

/** ¿Existe la tabla en ESTE warehouse? Se le pregunta al catálogo. */
async function existeEn(warehousePrefix: string, ns: string, tabla: string, tok: string): Promise<boolean> {
  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
  // La spec codifica el separador de namespace anidado como %1F (unit separator).
  const nsEnc = ns.split('.').map(encodeURIComponent).join('%1F');
  const r = await fetch(`${base}/v1/${warehousePrefix}/namespaces/${nsEnc}/tables/${tabla}`, {
    headers: { authorization: `Bearer ${tok}` },
  });
  return r.ok;
}

async function dropCanary() {
  const { data } = await supabaseAdmin.from('datasets').select('id, name')
    .eq('workspace_id', WORKSPACE).like('name', `${NOMBRE}%`);
  for (const d of data ?? []) {
    await supabaseAdmin.from('datasets').delete().eq('id', d.id);
    console.log(`  borrado ${d.name} (${d.id})`);
  }
  console.log('(la tabla Iceberg queda; la recoge el barrido de retención)');
}

async function main() {
  if (process.argv.includes('--drop')) { await dropCanary(); return; }

  console.log(`workspace=${WORKSPACE} · LAKEHOUSE_ENV=${process.env.LAKEHOUSE_ENV} · ns=${process.env.LAKEHOUSE_NAMESPACE}`);

  step('0 · El destino esperado (P3) — antes de escribir nada');
  const wh = await loadTenantWarehouse(WORKSPACE);
  assert(wh?.state === 'active', `el inquilino tiene warehouse ACTIVO: ${wh?.warehouseName}`);
  const nombreWh = await tenantWarehouseNameForWorkspace(WORKSPACE);
  assert(nombreWh === wh!.warehouseName, `el writer resolverá el warehouse: ${nombreWh}`);
  console.log(`  warehouse_id (= prefijo de la URL) = ${wh!.warehouseId}`);
  console.log(`  key_prefix                        = ${wh!.keyPrefix}`);

  const { data: proj } = await supabaseAdmin.from('user_projects')
    .select('id').eq('workspace_id', WORKSPACE).limit(1).maybeSingle();
  if (!proj) throw new Error('sin proyecto en el workspace');

  step('1 · Nace el dataset (queda en Index)');
  const created = await workerDb.withClient((c) => createDatasetArtifact(c, {
    workspaceId: WORKSPACE, projectId: proj.id, createdBy: 'f2-canary', parentId: null,
    name: `${NOMBRE}_${Date.now()}`, service: 'f2_canary', schema: SCHEMA as never,
    // ⭐ La coordenada del Warehouse. Sin esto el dataset cae en el schema del
    // proyecto y `loadTable` da 403 — porque el grant de lectura es del `default`.
    schemaId: SCHEMA_CON_GRANT,
    metadata: { source: 'f2_canary' },
  }));
  const datasetId = created.datasetId;
  ok(`dataset=${datasetId}`);

  step('2 · Escritura NATIVA (snapshot Iceberg)');
  const w = await loadItemForConsumption({ datasetId }, 'write', { writerId: 'sync.full', workspaceId: WORKSPACE });
  const commit = await w.write({ kind: 'rows', columns: SCHEMA, rows: filas(), writeMode: 'replace' });
  console.log('  CommitResult:', JSON.stringify(commit));
  assert(commit.sink === 'iceberg', `sink=iceberg (fue ${commit.sink})`);
  assert(commit.rows === 3, `3 filas (fueron ${commit.rows})`);

  step('3 · ⭐ ¿DÓNDE nació? — se le pregunta al CATÁLOGO, no a la config');
  const { data: ds } = await supabaseAdmin.from('datasets')
    .select('iceberg_namespace').eq('id', datasetId).single();
  const ns = ds!.iceberg_namespace as string;
  const tabla = `ds_${datasetId.replace(/-/g, '')}`;
  console.log(`  namespace pineado = ${ns}`);
  console.log(`  tabla             = ${tabla}`);

  const tok = await tokenCatalogo();
  // ⚠️ Desde `20261274` un inquilino puede estar de alta SIN warehouse propio
  // (es el caso normal). Este canario existe para probar el camino dedicado, así
  // que si no lo hay, lo dice en vez de reventar con un `null` disfrazado.
  if (!wh?.warehouseId) {
    throw new Error(
      `el workspace ${WORKSPACE} no tiene warehouse propio (dedicated_storage=false). ` +
        'Este canario prueba el camino DEDICADO: márcalo primero o usa el compartido.',
    );
  }
  const enInquilino = await existeEn(wh.warehouseId, ns, tabla, tok);
  assert(enInquilino, `⭐ la tabla ESTÁ en el warehouse DEL INQUILINO (${wh!.warehouseName})`);

  step('4 · ⭐ CONTROL NEGATIVO — NO está en el compartido');
  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
  const cfg = await fetch(`${base}/v1/config?warehouse=${process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse'}`, {
    headers: { authorization: `Bearer ${tok}` },
  }).then((r) => r.json());
  const prefijoCompartido = String(cfg?.defaults?.prefix ?? cfg?.overrides?.prefix ?? '').replace(/^\/|\/$/g, '');
  const enCompartido = await existeEn(prefijoCompartido, ns, tabla, tok);
  assert(!enCompartido, `NO está en el compartido (${prefijoCompartido}) — los dos espacios son distintos de verdad`);

  step('5 · Se LEEN las filas (no sólo el catálogo)');
  const r = await loadItemForConsumption({ datasetId }, 'read', { readerId: 'export.stream', workspaceId: WORKSPACE });
  const page = await r.read({ limit: 10 });
  console.log('  filas:', JSON.stringify(page.rows));
  assert(page.rows.length === 3, `3 filas leídas (fueron ${page.rows.length})`);
  assert(page.rows.some((x) => x.zona === 'norte' && Number(x.medida) === 10.5), 'una fila real {zona:norte, medida:10.5}');

  console.log('\n\x1b[32m═══ CANARIO EN PIE ═══\x1b[0m');
  console.log(`  dataset   : ${datasetId}`);
  console.log(`  warehouse : ${wh!.warehouseName}  (prefijo ${wh!.warehouseId})`);
  console.log(`  namespace : ${ns}`);
  console.log(`  tabla     : ${tabla}`);
  console.log(`\n  prefijo para la cara: ${prefijoDeCara(WORKSPACE)}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error('\x1b[31m' + e.message + '\x1b[0m'); process.exit(1); });
