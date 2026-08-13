/**
 * ⭐⭐ N·2 · ¿QUÉ ES EXACTAMENTE `w_<uuid>`? — tres cosas que se parecen y no lo son
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/warehouse/n2-que-es-w-uuid.ts
 *
 * La confusión que esto deshace: al medir el coste de N catálogos salió que la sesión
 * del puente usa `warehouse=w_7b500f4dcd7b44be8850f44eaae192d7`, mientras que el censo
 * físico —directo a Lakekeeper— usaba `warehouse=lakehouse`. Dos nombres, y nadie sabía
 * si eran el mismo sitio, dos sitios, o uno vacío.
 *
 * En el código hay TRES cadenas distintas, en TRES espacios de direcciones:
 *
 *   ① `w_<hex>`                  ← lo que el MOTOR configura y la CARA devuelve como
 *                                  prefijo. Nombra al INQUILINO. No es un warehouse.
 *   ② `carbon-<env>-w-<hex>`     ← `tenantWarehouseName()`: el warehouse en LAKEKEEPER.
 *   ③ `<env>/w_<hex>`            ← `tenantKeyPrefix()`: el prefijo de claves en R2.
 *
 * Y la cara TRADUCE: recibe ①, resuelve el inquilino y lo SUSTITUYE por el
 * warehouse-id de su warehouse propio — **o por el compartido si no tiene**
 * (`prefijoDestino = tenantUpstreamPrefix(ws) ?? upstreamPrefix()`).
 *
 * ⇒ La pregunta que decide todo: para cada inquilino, ¿la cara le manda a SU warehouse
 * o al COMPARTIDO? Eso es lo que dice si «8 warehouses activos y vacíos» es verdad.
 */
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '../../lib/db/client';
import { tenantWarehouseName, tenantKeyPrefix } from '../../lib/storage/tenant-warehouse';

const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';

async function token(): Promise<string> {
  const [id, secret] = CRED.split(':');
  const r = await fetch(OAUTH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: secret!, scope: SCOPE }),
  });
  if (!r.ok) throw new Error(`OAuth ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).access_token;
}

async function main() {
  const t = await token();
  const h = { authorization: `Bearer ${t}` };
  // El management API de Lakekeeper vive fuera de `/catalog`: es donde están los
  // warehouses como OBJETOS, que la API Iceberg REST no expone (no tiene nivel catálogo).
  const mgmtBase = URI.replace(/\/catalog$/, '');

  console.log('\n⭐⭐ N·2 · qué es `w_<uuid>` exactamente\n');

  // ── ① los warehouses REALES de Lakekeeper ─────────────────────────────────
  const rw = await fetch(`${mgmtBase}/management/v1/warehouse`, { headers: h });
  if (!rw.ok) { console.error(`⛔ management/warehouse ${rw.status}: ${(await rw.text()).slice(0, 300)}`); process.exit(1); }
  const { warehouses } = await rw.json() as { warehouses: Array<{ id: string; name: string; status?: string; 'storage-profile'?: any }> };

  console.log(`  ── warehouses REALES en Lakekeeper: ${warehouses.length} ──`);
  for (const w of warehouses) {
    const sp = w['storage-profile'] ?? {};
    console.log(`    ${(w.name ?? '?').padEnd(46)} ${String(w.status ?? '').padEnd(10)} key-prefix=${sp['key-prefix'] ?? '(ninguno)'}`);
    console.log(`      id=${w.id}`);
  }

  // ── ② qué dice INDEX de cada inquilino ────────────────────────────────────
  const { data: ws } = await supabaseAdmin.from('workspaces').select('id, name').limit(50);
  // ⚠️ La columna es `state`, NO `status` — y pedir la que no es hacía fallar el select
  // en silencio (`.then(ok, ()=>null)`), tras lo cual esta sonda anunciaba «no hay tabla
  // `tenant_warehouses` legible». La tabla estaba perfectamente. ⇒ un error de consulta
  // se DICE; tragárselo convierte «pregunté mal» en «el sistema no tiene eso».
  const { data: tw, error: errTw } = await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_id, warehouse_name, state, key_prefix, dedicated_storage, jurisdiction')
    .limit(200);

  console.log(`\n  ── lo que INDEX dice de cada inquilino (${ws?.length ?? 0} workspaces) ──`);
  if (errTw) {
    console.log(`    ⛔ no se pudo leer tenant_warehouses: ${errTw.message}`);
    process.exit(2);
  }
  console.log(`    filas en tenant_warehouses: ${(tw ?? []).length}`);
  const porWs = new Map<string, any>();
  for (const r of tw ?? []) porWs.set((r as any).workspace_id, r);

  const enLakekeeper = new Set(warehouses.map((w) => w.name));
  let propios = 0;
  // ⚠️ Y se busca en LOS DOS entornos. La primera versión calculaba el nombre con
  // `LAKEHOUSE_ENV` de mi `.env.local` (=`test`) y marcaba «⛔ no está» a los cuatro
  // inquilinos cuyo warehouse vive bajo `prod`. Existían; yo miraba en el cajón
  // equivocado. Medir con «el entorno que yo tengo puesto» es §12·19 otra vez.
  for (const w of ws ?? []) {
    const id = (w as any).id as string;
    const candidatos = ['test', 'prod'].map((e) => {
      try { return tenantWarehouseName(id, { ...process.env, LAKEHOUSE_ENV: e }); } catch { return ''; }
    }).filter(Boolean);
    const encontrado = candidatos.find((c) => enLakekeeper.has(c));
    const fila = porWs.get(id);
    // ⭐⭐ LA CONDICIÓN REAL es `isDedicated`, no `state==='active'`. Exige las TRES:
    // activo · un MOTIVO (almacenamiento dedicado o jurisdicción ≠ default) · y un
    // `warehouseId` presente (la columna es NULLABLE desde 20261274, así que «tiene
    // derecho» y «lo tiene» son cosas distintas). Comprobar sólo `state` habría dado
    // «8 de 8 servidos» — la conclusión contraria a la verdadera.
    const activo = fila && String(fila.state) === 'active';
    const motivo = fila && (Boolean(fila.dedicated_storage) || (fila.jurisdiction ?? 'default') !== 'default');
    const conId = fila && Boolean(fila.warehouse_id);
    const sirve = Boolean(activo && motivo && conId);
    if (sirve) propios++;
    console.log(`    ${String((w as any).name ?? '').slice(0, 22).padEnd(24)} ${prefijoDeCara(id)}`);
    console.log(`      → en Lakekeeper: ${encontrado ? `✅ ${encontrado}` : `⛔ ninguno de [${candidatos.join(', ')}]`}`);
    console.log(`      → Index: ${fila ? `state=${fila.state} · dedicated=${fila.dedicated_storage} · jurisdiction=${fila.jurisdiction ?? 'default'} · id=${fila.warehouse_id ? 'sí' : 'NO'}` : '— SIN FILA —'}`);
    console.log(`      → ⭐ la cara le sirve: ${sirve ? 'SU warehouse' : 'el COMPARTIDO'}${activo && !motivo ? '   ⚠️ activo pero SIN MOTIVO' : ''}`);
  }

  console.log(`\n${'─'.repeat(72)}`);
  console.log(`  inquilinos con warehouse PROPIO servido por la cara: ${propios} de ${ws?.length ?? 0}`);
  console.log(`  ⇒ el resto se sirve del COMPARTIDO, que es donde está el dato.`);
  console.log(`${'─'.repeat(72)}\n`);
}

main().catch((e) => { console.error(e); process.exit(2); });
