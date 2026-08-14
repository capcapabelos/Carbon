// scripts/warehouse/c3d-reregistrar.ts
//
// ⭐⭐⭐ C·3·d · EL RE-REGISTRO — de Lakekeeper al catálogo-de-inquilino de Gravitino.
//
// ── QUÉ HACE, Y QUÉ NO ───────────────────────────────────────────────────────
// `registerTable` es **un puntero**: apunta el catálogo nuevo al `metadata.json` que ya
// existe. **No mueve un solo byte**, no reescribe metadata y no toca Lakekeeper. Por eso
// es reversible: deshacerlo es borrar el registro, y los datos ni se enteran.
//
// ── LO QUE EL CENSO OBLIGÓ A DECIDIR (C·3·a/b/c) ─────────────────────────────
//   · son **174** tablas, no 82 — y **104** tienen dueño derivable, todas del MISMO
//     inquilino (`w_7b500f4d…`). El resto (**70**) están en el catálogo y **NO en Index**.
//   · ⛔ **Las 70 huérfanas NO se migran**: un re-registro es la única ocasión barata de no
//     arrastrar lo muerto. Se listan para retirarlas aparte.
//   · ⚠️ El catálogo destino apuntaba a `test/w_7b50…` mientras el dato vive en
//     `warehouse/` ⇒ **se corrigió su `warehouse` ANTES** de registrar nada, con los 9
//     catálogos vacíos (gratis entonces; con 104 tablas dentro, no).
//
// ── SEGURIDAD ────────────────────────────────────────────────────────────────
// ⚠️ **Dry-run por defecto.** Sin `--apply` no escribe nada: lista lo que haría.
// ⚠️ Idempotente: una tabla ya registrada se salta (409), no se duplica.
// ⚠️ No imprime credenciales.
//
// Requiere el túnel:  kubectl port-forward -n catalog deploy/gravitino-irc 9001:9001
//
// Correr:  npx dotenv -e .env.local -- npx tsx scripts/warehouse/c3d-reregistrar.ts
//          npx dotenv -e .env.local -- npx tsx scripts/warehouse/c3d-reregistrar.ts --apply

import supabaseAdmin from '@/lib/db/client';

const ORIGEN = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';
const DESTINO = process.env.IRC_BASE ?? 'http://localhost:9001/iceberg/v1';
const APLICAR = process.argv.includes('--apply');

// ⚠️ El catálogo destino exige token desde D·5: autentica por JWKS y sólo autoriza al
// principal dueño del metalake. Sin esto todo devuelve 401 — y un 401 en mitad de un
// re-registro se lee como «la tabla no existe».
const OIDC_URL = process.env.OIDC_TOKEN_URL ?? '';
const OIDC_ID = process.env.OIDC_CLIENT_ID ?? '';
const OIDC_SECRET = process.env.OIDC_CLIENT_SECRET ?? '';
let DESTINO_TOKEN = '';
async function tokenDestino(): Promise<string> {
  if (DESTINO_TOKEN || !OIDC_URL) return DESTINO_TOKEN;
  const r = await fetch(OIDC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: OIDC_ID, client_secret: OIDC_SECRET }),
  });
  if (!r.ok) throw new Error(`token del destino: ${r.status}`);
  DESTINO_TOKEN = ((await r.json()) as { access_token: string }).access_token;
  return DESTINO_TOKEN;
}
async function cabecerasDestino(): Promise<Record<string, string>> {
  const t = await tokenDestino();
  return { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) };
}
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
      client_id: CRED.slice(0, i), client_secret: CRED.slice(i + 1), scope: SCOPE,
    }),
  });
  if (!r.ok) throw new Error(`token: ${r.status}`);
  TOKEN = ((await r.json()) as { access_token: string }).access_token;
  return TOKEN;
}

async function origen(ruta: string): Promise<any> {
  const r = await fetch(`${ORIGEN}${ruta}`, { headers: { authorization: `Bearer ${await token()}` } });
  if (!r.ok) throw new Error(`${ruta}: ${r.status}`);
  return r.json();
}

async function main(): Promise<void> {
  console.log(`\n⭐⭐⭐ C·3·d · re-registro ${APLICAR ? '· APLICANDO' : '· DRY-RUN (usa --apply para escribir)'}\n`);

  const cfg = await origen('/v1/config?warehouse=lakehouse');
  const P = String(cfg?.overrides?.prefix ?? cfg?.defaults?.prefix ?? '').replace(/^\/|\/$/g, '');

  // ── ① el dueño de cada dataset, desde INDEX ─────────────────────────────────
  const { data, error } = await supabaseAdmin.from('datasets').select('id, name, workspace_id');
  if (error) { console.error(`⛔ Index: ${error.message}`); process.exit(3); }
  const dueno = new Map<string, string>();
  for (const d of data ?? []) {
    if (!d.workspace_id) continue;
    dueno.set(`ds_${String(d.id).replace(/-/g, '').toLowerCase()}`, d.workspace_id);
    if (d.name) dueno.set(String(d.name).toLowerCase(), d.workspace_id);
  }

  // ── ② recorrer el catálogo origen ───────────────────────────────────────────
  const cola: string[] = ((await origen(`/v1/${P}/namespaces`)).namespaces ?? []).map((p: string[]) => p.join(SEP));
  const vistos = new Set<string>();
  const trabajo: Array<{ ns: string; nombre: string; catalogo: string; metadata: string }> = [];
  const huerfanas: string[] = [];

  while (cola.length) {
    const ns = cola.shift()!;
    if (vistos.has(ns)) continue;
    vistos.add(ns);
    let ids: Array<{ name: string }> = [];
    try { ids = (await origen(`/v1/${P}/namespaces/${encodeURIComponent(ns)}/tables`)).identifiers ?? []; } catch { /* vacío */ }
    for (const id of ids) {
      const m = /w_([0-9a-f]{32})/.exec(ns);
      const ws = dueno.get(id.name.toLowerCase())
        ?? (m ? `${m[1]!.slice(0, 8)}-${m[1]!.slice(8, 12)}-${m[1]!.slice(12, 16)}-${m[1]!.slice(16, 20)}-${m[1]!.slice(20)}` : null);
      if (!ws) { huerfanas.push(`${ns.replace(new RegExp(SEP, 'g'), '.')}.${id.name}`); continue; }
      let metadata = '';
      try {
        const t = await origen(`/v1/${P}/namespaces/${encodeURIComponent(ns)}/tables/${encodeURIComponent(id.name)}`);
        metadata = t['metadata-location'] ?? '';
      } catch { /* se cuenta abajo */ }
      if (!metadata) { huerfanas.push(`${ns.replace(new RegExp(SEP, 'g'), '.')}.${id.name} (sin metadata)`); continue; }
      trabajo.push({ ns, nombre: id.name, catalogo: `w_${ws.replace(/-/g, '')}`, metadata });
    }
    try {
      const hijos: string[][] = (await origen(`/v1/${P}/namespaces?parent=${encodeURIComponent(ns)}`)).namespaces ?? [];
      for (const h of hijos) cola.push(h.join(SEP));
    } catch { /* hoja */ }
  }

  const porCatalogo = new Map<string, number>();
  for (const t of trabajo) porCatalogo.set(t.catalogo, (porCatalogo.get(t.catalogo) ?? 0) + 1);
  console.log('── ① lo que se va a re-registrar');
  for (const [c, n] of [...porCatalogo].sort((a, b) => b[1] - a[1])) console.log(`   ${c}   ${String(n).padStart(4)} tablas`);
  console.log(`   ${'⛔ huérfanas, NO se migran'.padEnd(38)} ${String(huerfanas.length).padStart(4)}`);
  console.log(`   ${'TOTAL a registrar'.padEnd(38)} ${String(trabajo.length).padStart(4)}\n`);

  if (!APLICAR) {
    console.log('── ② muestra de lo que haría');
    for (const t of trabajo.slice(0, 3)) {
      console.log(`   ${t.catalogo} › ${t.ns.replace(new RegExp(SEP, 'g'), '.')} › ${t.nombre}`);
      console.log(`      ← ${t.metadata}`);
    }
    console.log('\n── ③ las huérfanas (para retirarlas aparte)');
    for (const h of huerfanas.slice(0, 8)) console.log(`   ${h}`);
    if (huerfanas.length > 8) console.log(`   … y ${huerfanas.length - 8} más`);
    console.log('\n⏸️  DRY-RUN. Nada escrito. Añade --apply para ejecutar.\n');
    return;
  }

  // ── ③ registrar ─────────────────────────────────────────────────────────────
  const nsCreados = new Set<string>();
  let ok = 0, yaEstaban = 0;
  const fallos: string[] = [];

  for (const t of trabajo) {
    const clave = `${t.catalogo}/${t.ns}`;
    if (!nsCreados.has(clave)) {
      await fetch(`${DESTINO}/${t.catalogo}/namespaces`, {
        method: 'POST',
        headers: await cabecerasDestino(),
        body: JSON.stringify({ namespace: t.ns.split(SEP) }),
      }); // 409 si ya existe: da igual
      nsCreados.add(clave);
    }
    const r = await fetch(`${DESTINO}/${t.catalogo}/namespaces/${encodeURIComponent(t.ns)}/register`, {
      method: 'POST',
      headers: await cabecerasDestino(),
      body: JSON.stringify({ name: t.nombre, 'metadata-location': t.metadata }),
    });
    if (r.ok) { ok++; }
    else if (r.status === 409) { yaEstaban++; }
    else { fallos.push(`${t.ns.replace(new RegExp(SEP, 'g'), '.')}.${t.nombre}: ${r.status} ${(await r.text()).slice(0, 100)}`); }
    if ((ok + yaEstaban + fallos.length) % 25 === 0) {
      console.log(`   … ${ok + yaEstaban + fallos.length}/${trabajo.length}`);
    }
  }

  console.log('\n── RESULTADO');
  console.log(`   registradas       ${ok}`);
  console.log(`   ya estaban        ${yaEstaban}`);
  console.log(`   ⛔ fallos          ${fallos.length}`);
  for (const f of fallos.slice(0, 8)) console.log(`      ${f}`);
  console.log(`   ⛔ huérfanas (no migradas) ${huerfanas.length}`);
  console.log('');
  if (fallos.length) process.exit(1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
