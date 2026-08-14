// scripts/warehouse/c3b-mapa-namespaces.ts
//
// ⭐⭐⭐ C·3·b · ¿A QUÉ CATÁLOGO VA CADA TABLA? — el mapa que C·3 necesita y no tenía.
//
// El censo (C·3·a) devolvió **174 tablas, todas en el warehouse COMPARTIDO** y ninguna en
// los 8 dedicados. El destino son 9 catálogos-de-inquilino… y **la correspondencia no es
// obvia**: re-registrar es barato, pero re-registrar en el catálogo EQUIVOCADO es meter el
// dato de un inquilino en el espacio de otro, que es justo lo que C·1·b acaba de cerrar.
//
// Esta sonda contesta lo único que decide el plan:
//   ①  ¿cuántas tablas hay por namespace?
//   ②  ¿lleva el namespace un inquilino dentro (`{env}.w_{workspace}`), o no?
//   ③  ⭐ ¿dónde viven los BYTES? — si están bajo `warehouse/<uuid>/` (la forma de
//      Lakekeeper) NO están bajo el prefijo del catálogo de destino, y eso hay que
//      decidirlo antes, no descubrirlo a mitad
//   ④  ¿qué dice INDEX de esas tablas? — es quien sabe de quién es cada dataset
//
// ⚠️ Sólo LEE.
//
// Correr: npx dotenv -e .env.local -- npx tsx scripts/warehouse/c3b-mapa-namespaces.ts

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
  console.log('\n⭐⭐⭐ C·3·b · ¿a qué catálogo va cada tabla?\n');
  const cfg = await api('/v1/config?warehouse=lakehouse');
  const P = String(cfg?.overrides?.prefix ?? cfg?.defaults?.prefix ?? '').replace(/^\/|\/$/g, '');

  // ── ① y ② · el mapa de namespaces ──────────────────────────────────────────
  const raiz: string[][] = (await api(`/v1/${P}/namespaces`)).namespaces ?? [];
  const filas: Array<{ ns: string; tablas: number; inquilino: string | null }> = [];
  const cola = raiz.map((p) => p.join(SEP));
  const vistos = new Set<string>();

  while (cola.length) {
    const ns = cola.shift()!;
    if (vistos.has(ns)) continue;
    vistos.add(ns);
    let tablas = 0;
    try {
      tablas = ((await api(`/v1/${P}/namespaces/${encodeURIComponent(ns)}/tables`)).identifiers ?? []).length;
    } catch { /* sin permiso o vacío */ }
    try {
      const hijos: string[][] = (await api(`/v1/${P}/namespaces?parent=${encodeURIComponent(ns)}`)).namespaces ?? [];
      for (const h of hijos) cola.push(h.join(SEP));
    } catch { /* hoja */ }
    // ¿lleva inquilino dentro? El paradigma opaco es `{env}.w_{workspace}` (N·1).
    const m = /w_([0-9a-f]{32})/.exec(ns);
    filas.push({ ns: ns.replace(new RegExp(SEP, 'g'), '.'), tablas, inquilino: m ? m[1]! : null });
  }

  filas.sort((a, b) => b.tablas - a.tablas);
  console.log('── ① tablas por namespace');
  let total = 0;
  for (const f of filas) {
    total += f.tablas;
    if (f.tablas === 0) continue;
    console.log(`   ${f.ns.padEnd(46)} ${String(f.tablas).padStart(4)}   ${f.inquilino ? 'inquilino ' + f.inquilino.slice(0, 8) + '…' : '⚠️ SIN inquilino en el nombre'}`);
  }
  const vacios = filas.filter((f) => f.tablas === 0).length;
  console.log(`   ${'(namespaces vacíos)'.padEnd(46)} ${String(vacios).padStart(4)}`);
  console.log(`   ${'TOTAL'.padEnd(46)} ${String(total).padStart(4)}\n`);

  const conInquilino = filas.filter((f) => f.inquilino && f.tablas > 0).reduce((a, f) => a + f.tablas, 0);
  console.log(`── ② ¿el namespace dice de quién es la tabla?`);
  console.log(`   tablas en namespace CON inquilino: ${conInquilino}`);
  console.log(`   tablas en namespace SIN inquilino: ${total - conInquilino}  ⇐ su dueño hay que preguntárselo a INDEX\n`);

  // ── ③ dónde viven los bytes ────────────────────────────────────────────────
  console.log('── ③ ⭐ dónde viven los BYTES (muestra por namespace poblado)');
  const formas = new Map<string, number>();
  for (const f of filas.filter((x) => x.tablas > 0)) {
    const ns = f.ns.replace(/\./g, SEP);
    const ids: Array<{ name: string }> = (await api(`/v1/${P}/namespaces/${encodeURIComponent(ns)}/tables`)).identifiers ?? [];
    for (const id of ids.slice(0, 3)) {
      try {
        const t = await api(`/v1/${P}/namespaces/${encodeURIComponent(ns)}/tables/${encodeURIComponent(id.name)}`);
        const loc: string = t['metadata-location'] ?? '';
        // La FORMA, no la ubicación concreta: `s3://<bucket>/<primer segmento>/…`
        const m = /^s3:\/\/([^/]+)\/([^/]+)\//.exec(loc);
        const forma = m ? `s3://${m[1]}/${m[2]}/…` : '(sin metadata-location)';
        formas.set(forma, (formas.get(forma) ?? 0) + 1);
      } catch { /* siguiente */ }
    }
  }
  for (const [forma, n] of [...formas].sort((a, b) => b[1] - a[1])) {
    console.log(`   ${forma.padEnd(34)} ${n} (muestra)`);
  }

  console.log('\n── LO QUE DECIDE EL PLAN');
  console.log('   Si los bytes NO están bajo el prefijo del catálogo de destino, re-registrar');
  console.log('   deja tablas FUERA de su propio espacio: el puntero funciona, pero el');
  console.log('   aislamiento por prefijo que arregló C·1·b deja de significar nada.\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
