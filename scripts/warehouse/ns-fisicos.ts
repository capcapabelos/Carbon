/**
 * ¿Qué namespaces existen FÍSICAMENTE en el catálogo Iceberg? — la otra mitad del censo.
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/warehouse/ns-fisicos.ts
 *
 * Index puede modelar `org.supplychain` y el catálogo no tenerlo. Preguntar sólo a Index
 * contestaría lo que CREEMOS; esto contesta lo que HAY. La deriva entre los dos es el
 * censo de huérfanas/fantasmas que este repo ya persigue.
 */
// ⚠️ Sin un solo `import`/`export`, TypeScript trata el fichero como un SCRIPT y sus
// `const` viven en el ámbito GLOBAL — donde chocan con las de cualquier otro gate que
// declare `URI` o `CRED`. Da `TS2451` en ficheros que nadie ha tocado, que es de los
// errores que más despistan. Un `export {}` lo convierte en módulo y se acabó.
export {};

const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const WAREHOUSE = process.env.LAKEHOUSE_REST_WAREHOUSE ?? '';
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
  if (!URI || !CRED) { console.error('⛔ faltan LAKEHOUSE_REST_URI / LAKEHOUSE_CATALOG_CREDENTIAL'); process.exit(2); }
  const t = await token();
  const h = { authorization: `Bearer ${t}` };
  // ⚠️ El prefijo NO es el nombre del warehouse: se PIDE. Iceberg REST lo devuelve en
  // `/v1/config?warehouse=…` y usarlo a ojo da `WarehouseIdIsNotUUID` — medido.
  const rc = await fetch(`${URI}/v1/config?warehouse=${encodeURIComponent(WAREHOUSE)}`, { headers: h });
  if (!rc.ok) { console.error(`⛔ /v1/config ${rc.status}: ${(await rc.text()).slice(0, 300)}`); process.exit(1); }
  const cfg = await rc.json() as { overrides?: Record<string, string>; defaults?: Record<string, string> };
  const prefijo = cfg.overrides?.prefix ?? cfg.defaults?.prefix ?? '';
  console.log(`  prefijo del catálogo: ${prefijo || '(ninguno)'}`);
  const base = prefijo ? `${URI}/v1/${prefijo}` : `${URI}/v1`;

  console.log(`\n⭐ Namespaces FÍSICOS · warehouse=${WAREHOUSE}\n`);
  // ⚠️ `ListNamespaces` NO es recursivo: sin `?parent=` sólo devuelve el PRIMER nivel,
  // y `main` sale con 0 tablas mientras `main.default` tiene 84. Leerlo sin recorrer
  // los hijos concluiría que el warehouse está casi vacío — falso.
  const listar = async (padre?: string[]): Promise<string[][]> => {
    const q = padre?.length ? `?parent=${padre.map(encodeURIComponent).join('%1F')}` : '';
    const r = await fetch(`${base}/namespaces${q}`, { headers: h });
    if (!r.ok) return [];
    return ((await r.json()).namespaces ?? []) as string[][];
  };
  const todos: string[][] = [];
  const recorrer = async (padre?: string[]) => {
    for (const ns of await listar(padre)) { todos.push(ns); await recorrer(ns); }
  };
  await recorrer();
  const namespaces = todos;

  for (const ns of namespaces ?? []) {
    const nombre = ns.join('.');
    const rt = await fetch(`${base}/namespaces/${ns.map(encodeURIComponent).join('%1F')}/tables`, { headers: h });
    const tablas = rt.ok ? ((await rt.json()).identifiers ?? []).length : `⛔ ${rt.status}`;
    // ⭐ Se enseñan los NIVELES: es lo que decide si el modelo de 3 niveles
    // (catálogo › esquema › tabla) existe de verdad o sólo en Index.
    console.log(`  ${String(tablas).padStart(4)} tablas   ${nombre}   (${ns.length} nivel${ns.length > 1 ? 'es' : ''})`);
  }
  console.log(`\n  total: ${(namespaces ?? []).length} namespaces\n`);
}

main().catch((e) => { console.error(e); process.exit(2); });
