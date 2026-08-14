// scripts/warehouse/c3-censo-lakekeeper.ts
//
// ⭐⭐⭐ C·3·a · EL CENSO — ¿qué hay EXACTAMENTE que re-registrar?
//
// C·3 se ha citado como «las ~82 tablas» durante toda la sesión, y **ese número viene de
// otra cuenta** (`datasets` de Index). Antes de mover nada hay que saber qué tiene el
// catálogo de verdad: cuántas tablas, en qué warehouses, en qué namespaces, y **si su
// metadata sigue existiendo** — porque lo que se re-registra es un puntero a un
// `metadata.json`, y un puntero a un fichero que no está es una tabla rota con otro nombre.
//
// ⚠️ Sólo LEE. No crea, no borra, no escribe.
// ⚠️ No imprime credenciales: sólo nombres, conteos y ubicaciones.
//
// Correr: npx dotenv -e .env.local -- npx tsx scripts/warehouse/c3-censo-lakekeeper.ts

export {}; // sin imports, TS lo trataría como script GLOBAL y colisionaría con sus hermanos

const BASE = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';
const SEP = '';

let TOKEN = '';

async function token(): Promise<string> {
  if (TOKEN) return TOKEN;
  const i = CRED.indexOf(':');
  const r = await fetch(OAUTH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: CRED.slice(0, i),
      client_secret: CRED.slice(i + 1),
      scope: SCOPE,
    }),
  });
  if (!r.ok) throw new Error(`token: ${r.status} ${(await r.text()).slice(0, 160)}`);
  TOKEN = ((await r.json()) as { access_token: string }).access_token;
  return TOKEN;
}

async function api(ruta: string): Promise<any> {
  const r = await fetch(`${BASE}${ruta}`, { headers: { authorization: `Bearer ${await token()}` } });
  if (!r.ok) throw new Error(`${ruta}: ${r.status} ${(await r.text()).slice(0, 160)}`);
  return r.json();
}

/** Recorre los namespaces en profundidad: los hay anidados y `list` sólo da un nivel. */
async function namespaces(prefijo: string): Promise<string[]> {
  const vistos: string[] = [];
  const cola: (string | null)[] = [null];
  while (cola.length) {
    const padre = cola.shift()!;
    const q = padre ? `?parent=${encodeURIComponent(padre)}` : '';
    let lista: string[][];
    try {
      lista = (await api(`/v1/${prefijo}/namespaces${q}`)).namespaces ?? [];
    } catch {
      continue;
    }
    for (const partes of lista) {
      const ns = partes.join(SEP);
      if (vistos.includes(ns)) continue;
      vistos.push(ns);
      cola.push(ns);
    }
  }
  return vistos;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ C·3·a · el censo de lo que hay que re-registrar\n');
  if (!BASE || !CRED) { console.error('⛔ faltan LAKEHOUSE_REST_URI / LAKEHOUSE_CATALOG_CREDENTIAL'); process.exit(3); }
  console.log(`catálogo origen  ${BASE}\n`);

  // ── ① los warehouses que existen ────────────────────────────────────────────
  const mgmt = BASE.replace(/\/catalog$/, '');
  const r = await fetch(`${mgmt}/management/v1/warehouse`, {
    headers: { authorization: `Bearer ${await token()}` },
  });
  if (!r.ok) { console.error(`⛔ no se pudo listar warehouses: ${r.status}`); process.exit(3); }
  const warehouses = ((await r.json()) as { warehouses: { id: string; name: string }[] }).warehouses ?? [];
  console.log(`── ① warehouses en Lakekeeper: ${warehouses.length}`);
  for (const w of warehouses) console.log(`   ${w.name}  ⇒  ${w.id}`);
  console.log('');

  // ── ② tablas por warehouse ──────────────────────────────────────────────────
  let total = 0;
  const porWarehouse: Array<{ nombre: string; prefijo: string; tablas: string[][] }> = [];
  for (const w of warehouses) {
    const cfg = await api(`/v1/config?warehouse=${encodeURIComponent(w.name)}`);
    const prefijo = String(cfg?.overrides?.prefix ?? cfg?.defaults?.prefix ?? '').replace(/^\/|\/$/g, '');
    if (!prefijo) { console.log(`   ⚠️ ${w.name}: sin prefijo en /v1/config`); continue; }

    const nss = await namespaces(prefijo);
    const tablas: string[][] = [];
    for (const ns of nss) {
      let ids: Array<{ namespace: string[]; name: string }>;
      try {
        ids = (await api(`/v1/${prefijo}/namespaces/${encodeURIComponent(ns)}/tables`)).identifiers ?? [];
      } catch { continue; }
      for (const id of ids) tablas.push([ns, id.name]);
    }
    total += tablas.length;
    porWarehouse.push({ nombre: w.name, prefijo, tablas });
    console.log(`── ② ${w.name}`);
    console.log(`   namespaces ${nss.length} · tablas ${tablas.length}`);
    if (nss.length) console.log(`   ns: ${nss.slice(0, 6).map((n) => n.replace(new RegExp(SEP, 'g'), '.')).join(' · ')}${nss.length > 6 ? ' …' : ''}`);
  }

  // ── ③ ⭐ ¿sigue existiendo su metadata? ─────────────────────────────────────
  // Lo que se re-registra es un puntero. Un puntero a un fichero que no está es una
  // tabla rota con otro nombre, y conviene saberlo AHORA y no a mitad de la migración.
  console.log('\n── ③ ⭐ la metadata de cada tabla (una muestra, para no martillear)');
  let conMetadata = 0;
  let sinMetadata = 0;
  const muestra: string[] = [];
  for (const w of porWarehouse) {
    for (const [ns, nombre] of w.tablas) {
      try {
        const t = await api(`/v1/${w.prefijo}/namespaces/${encodeURIComponent(ns)}/tables/${encodeURIComponent(nombre)}`);
        const loc = t['metadata-location'] ?? t.metadata?.['metadata-location'] ?? '';
        if (loc) { conMetadata++; if (muestra.length < 3) muestra.push(`${w.nombre} › ${ns.replace(new RegExp(SEP, 'g'), '.')} › ${nombre}\n        ${loc}`); }
        else sinMetadata++;
      } catch {
        sinMetadata++;
      }
    }
  }
  for (const m of muestra) console.log(`   ${m}`);

  // ── veredicto ───────────────────────────────────────────────────────────────
  console.log('\n── CENSO');
  console.log(`   warehouses           ${warehouses.length}`);
  console.log(`   tablas TOTAL         ${total}`);
  console.log(`   con metadata-location ${conMetadata}`);
  console.log(`   ⚠️ SIN metadata       ${sinMetadata}${sinMetadata ? '  ⇐ éstas NO se pueden re-registrar' : ''}`);
  console.log('');
  for (const w of porWarehouse) {
    if (w.tablas.length) console.log(`   ${w.nombre.padEnd(42)} ${String(w.tablas.length).padStart(3)} tablas`);
  }
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
