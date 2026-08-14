// scripts/warehouse/c3c-dueno-en-index.ts
//
// ⭐⭐⭐ C·3·c · ¿DE QUIÉN ES CADA TABLA? — el dato que le falta a C·3.
//
// C·3·b midió que **166 de las 174 tablas viven en namespaces que NO dicen de quién son**
// (`main.default` 99, `main.test` 41, `datasets` 12, `bench` 11…). El destino son 9
// catálogos-de-inquilino, así que sin dueño no hay destino — y re-registrar en el catálogo
// equivocado es meter el dato de un inquilino en el espacio de otro, que es exactamente lo
// que C·1·b acaba de cerrar.
//
// Quien sabe de quién es cada dataset es **INDEX**. Esta sonda cruza las dos listas y
// contesta lo único que decide si C·3 se puede ejecutar:
//
//   ①  ¿cuántos de los 174 aparecen en `datasets` de Index, con `workspace_id`?
//   ②  ¿cuántos NO aparecen — huérfanos del catálogo, sin dueño que los reclame?
//   ③  ⭐ el reparto por inquilino: cuántas tablas acabaría teniendo cada catálogo
//
// ⚠️ Sólo LEE. No imprime credenciales.
//
// Correr: npx dotenv -e .env.local -- npx tsx scripts/warehouse/c3c-dueno-en-index.ts

import supabaseAdmin from '@/lib/db/client';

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
      client_id: CRED.slice(0, i), client_secret: CRED.slice(i + 1), scope: SCOPE,
    }),
  });
  if (!r.ok) throw new Error(`token: ${r.status}`);
  TOKEN = ((await r.json()) as { access_token: string }).access_token;
  return TOKEN;
}

async function api(ruta: string): Promise<any> {
  const r = await fetch(`${BASE}${ruta}`, { headers: { authorization: `Bearer ${await token()}` } });
  if (!r.ok) throw new Error(`${ruta}: ${r.status}`);
  return r.json();
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ C·3·c · ¿de quién es cada tabla?\n');

  // ── el catálogo: las 174 tablas ─────────────────────────────────────────────
  const cfg = await api('/v1/config?warehouse=lakehouse');
  const P = String(cfg?.overrides?.prefix ?? cfg?.defaults?.prefix ?? '').replace(/^\/|\/$/g, '');

  const enCatalogo: Array<{ ns: string; nombre: string }> = [];
  const cola: string[] = ((await api(`/v1/${P}/namespaces`)).namespaces ?? []).map((p: string[]) => p.join(SEP));
  const vistos = new Set<string>();
  while (cola.length) {
    const ns = cola.shift()!;
    if (vistos.has(ns)) continue;
    vistos.add(ns);
    try {
      const ids: Array<{ name: string }> = (await api(`/v1/${P}/namespaces/${encodeURIComponent(ns)}/tables`)).identifiers ?? [];
      for (const id of ids) enCatalogo.push({ ns, nombre: id.name });
    } catch { /* vacío */ }
    try {
      const hijos: string[][] = (await api(`/v1/${P}/namespaces?parent=${encodeURIComponent(ns)}`)).namespaces ?? [];
      for (const h of hijos) cola.push(h.join(SEP));
    } catch { /* hoja */ }
  }
  console.log(`── el catálogo tiene ${enCatalogo.length} tablas\n`);

  // ── Index: los datasets ─────────────────────────────────────────────────────
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, schema_id, tier');
  if (error) { console.error(`⛔ Index: ${error.message}`); process.exit(3); }
  const datasets = data ?? [];
  console.log(`── Index tiene ${datasets.length} filas en \`datasets\`\n`);

  // ── el cruce ────────────────────────────────────────────────────────────────
  // El nombre físico de una tabla en el catálogo suele ser `ds_<id sin guiones>`, que es
  // la forma que acuña la cara. Se cruza por ahí y también por nombre a secas.
  const porFisico = new Map<string, { workspace_id: string | null; name: string }>();
  for (const d of datasets) {
    const bare = String(d.id).replace(/-/g, '').toLowerCase();
    porFisico.set(`ds_${bare}`, { workspace_id: d.workspace_id, name: d.name });
    if (d.name) porFisico.set(String(d.name).toLowerCase(), { workspace_id: d.workspace_id, name: d.name });
  }

  const porInquilino = new Map<string, number>();
  let conDueno = 0;
  const sinDueno: string[] = [];
  for (const t of enCatalogo) {
    const hit = porFisico.get(t.nombre.toLowerCase());
    // El namespace opaco `{env}.w_{workspace}` también dice el dueño, cuando lo lleva.
    const m = /w_([0-9a-f]{32})/.exec(t.ns);
    const ws = hit?.workspace_id ?? (m ? `${m[1]!.slice(0, 8)}-${m[1]!.slice(8, 12)}-${m[1]!.slice(12, 16)}-${m[1]!.slice(16, 20)}-${m[1]!.slice(20)}` : null);
    if (ws) {
      conDueno++;
      porInquilino.set(ws, (porInquilino.get(ws) ?? 0) + 1);
    } else {
      sinDueno.push(`${t.ns.replace(new RegExp(SEP, 'g'), '.')}.${t.nombre}`);
    }
  }

  console.log('── ① ¿tienen dueño?');
  console.log(`   CON dueño (Index o namespace)  ${conDueno}`);
  console.log(`   ⚠️ SIN dueño                    ${sinDueno.length}`);
  if (sinDueno.length) {
    console.log(`   muestra: ${sinDueno.slice(0, 6).join(' · ')}${sinDueno.length > 6 ? ' …' : ''}`);
  }

  console.log('\n── ② ⭐ reparto por inquilino (lo que tendría cada catálogo)');
  const orden = [...porInquilino].sort((a, b) => b[1] - a[1]);
  for (const [ws, n] of orden) {
    console.log(`   w_${ws.replace(/-/g, '')}   ${String(n).padStart(4)} tablas`);
  }
  console.log(`   ${'inquilinos con dato'.padEnd(38)} ${orden.length}`);

  console.log('\n── LO QUE DECIDE C·3');
  if (sinDueno.length > enCatalogo.length / 2) {
    console.log('   ⛔ La MAYORÍA de las tablas no tiene dueño derivable ⇒ un re-registro');
    console.log('      masivo elegiría catálogo a dedo. **C·3 necesita una decisión antes**');
    console.log('      (y probablemente una limpieza: un re-registro es la única ocasión');
    console.log('      barata de no arrastrar lo muerto).');
  } else {
    console.log('   ✅ La mayoría tiene dueño ⇒ el re-registro puede ser dirigido por Index.');
  }
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
