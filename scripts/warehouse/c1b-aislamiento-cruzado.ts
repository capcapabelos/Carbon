// scripts/warehouse/c1b-aislamiento-cruzado.ts
//
// ⭐⭐⭐ C·1·b · ¿ESTÁN AISLADOS LOS CATÁLOGOS-DE-INQUILINO? — el control CRUZADO
//
// C·1 declaró 9 catálogos y midió 9/9 en 200 con un control negativo (`w_noexiste` → 404).
// Eso probaba el **ENRUTADO**: que un nombre inventado no existe. **Nunca probó que dos
// nombres válidos no se vean entre sí** — y no se veían: medido en B·3, un namespace creado
// una vez aparecía en los nueve, y un inquilino recibía credencial `read-write` sobre los
// bytes de otro.
//
// Causa medida (`infra/gke/b3b-censo-catalog-name.yaml`): los 9 escribían con
// `catalog_name = 'jdbc'` — el TIPO de backend, el valor por defecto. Arreglo: darle a cada
// catálogo su `catalog-backend-name`, que es el mecanismo que Iceberg reserva para aislar.
//
// ⚠️ **Para aislamiento, el control tiene que ser CRUZADO**: crear en A y preguntar por B.
// Un 200 por catálogo no distingue «tengo mi espacio» de «compartimos uno».
//
// ── LO QUE SE COMPRUEBA ──────────────────────────────────────────────────────
//   ①  la tabla se crea en A                                    (control positivo)
//   ②  A la ve: listTables y loadTable por SU prefijo            (si no, el arreglo rompió A)
//   ③  ⭐ B NO la ve: listTables/loadTable por el prefijo de B    ⇐ EL GATE
//   ④  ⭐ B tampoco recibe credencial sobre ella
//   ⑤  y el namespace de A no aparece en el listado de B
//
// ⚠️ Sólo escribe en el inquilino A, cuyo warehouse es `s3://lakehouse/test/…` — el prefijo
// `test/`, NO el `warehouse/` de producción. Y borra lo que crea.
//
// Requiere el túnel:
//   kubectl port-forward -n catalog deploy/gravitino-irc 9001:9001
// 🪤 Y que el pod VIEJO haya muerto: `port-forward deploy/…` durante un rollout se engancha
//    al que aún termina, y mediría la config anterior.
//
// Correr: npx tsx scripts/warehouse/c1b-aislamiento-cruzado.ts

const BASE = process.env.IRC_BASE ?? 'http://localhost:9001/iceberg/v1';
const A = process.env.C1B_A ?? 'w_7b500f4dcd7b44be8850f44eaae192d7';
const B = process.env.C1B_B ?? 'w_0936227f9bdb4f8e88bc1c9a563b32e5';
const NS = '_c1b_probe';
const TB = 'tabla_de_A';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

const url = (cat: string, sufijo = '') => `${BASE}/${cat}/namespaces/${NS}${sufijo}`;

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ C·1·b · el control CRUZADO — ¿se ven los inquilinos entre sí?\n');
  console.log(`A (escribe) ${A}`);
  console.log(`B (mira)    ${B}\n`);

  // ── ① crear en A ────────────────────────────────────────────────────────────
  console.log('── ① se crea una tabla SOLO en A');
  await fetch(`${BASE}/${A}/namespaces`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespace: [NS] }),
  });
  const creada = await fetch(url(A, '/tables'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: TB,
      schema: { type: 'struct', 'schema-id': 0, fields: [{ id: 1, name: 'id', required: false, type: 'long' }] },
    }),
  });
  check('createTable en A', creada.status === 200, `HTTP ${creada.status}`);
  if (creada.status !== 200) { console.error('\n⛔ sin tabla no hay nada que cruzar'); process.exit(3); }
  const loc = ((await creada.json()) as { metadata?: { location?: string } }).metadata?.location ?? '';
  console.log(`   ubicación real: ${loc}\n`);

  try {
    // ── ② control positivo: A ve lo suyo ──────────────────────────────────────
    console.log('── ② control positivo · A ve su propia tabla');
    const listaA = (await (await fetch(url(A, '/tables'))).json()) as { identifiers?: unknown[] };
    check('listTables en A la incluye', (listaA.identifiers ?? []).length === 1);
    const cargaA = await fetch(url(A, `/tables/${TB}`));
    check('loadTable en A', cargaA.status === 200, `HTTP ${cargaA.status}`);

    // ── ③ EL GATE: B no la ve ─────────────────────────────────────────────────
    console.log('\n── ③ ⭐ EL GATE · B NO debe verla');
    const rListaB = await fetch(url(B, '/tables'));
    const listaB = rListaB.status === 200
      ? (((await rListaB.json()) as { identifiers?: unknown[] }).identifiers ?? [])
      : [];
    check('listTables por el prefijo de B no la ve', listaB.length === 0,
      rListaB.status === 404 ? 'HTTP 404 · el namespace ni existe para B' : `HTTP ${rListaB.status} · ${listaB.length} tabla(s)`);

    const cargaB = await fetch(url(B, `/tables/${TB}`));
    check('loadTable por el prefijo de B falla', cargaB.status >= 400, `HTTP ${cargaB.status}`);

    // ── ④ ni credencial ───────────────────────────────────────────────────────
    console.log('\n── ④ ⭐ y B tampoco obtiene credencial sobre los bytes de A');
    const credB = await fetch(url(B, `/tables/${TB}`), {
      headers: { 'X-Iceberg-Access-Delegation': 'vended-credentials' },
    });
    let filtra = false;
    if (credB.status === 200) {
      const cfg = ((await credB.json()) as { config?: Record<string, string> }).config ?? {};
      filtra = 's3.session-token' in cfg;
    }
    check('no se vende credencial a B', !filtra,
      filtra ? '⛔⛔ B recibió credencial sobre el prefijo de A' : `HTTP ${credB.status}`);

    // ── ⑤ y el namespace tampoco aparece ──────────────────────────────────────
    console.log('\n── ⑤ el namespace de A no aparece en el listado de B');
    const nssB = (await (await fetch(`${BASE}/${B}/namespaces`)).json()) as { namespaces?: string[][] };
    const nombres = (nssB.namespaces ?? []).map((n) => n.join('.'));
    check('B no ve el namespace de A', !nombres.includes(NS), `B ve: ${JSON.stringify(nombres)}`);
  } finally {
    // ── limpieza ────────────────────────────────────────────────────────────────
    await fetch(url(A, `/tables/${TB}?purgeRequested=true`), { method: 'DELETE' });
    await fetch(url(A), { method: 'DELETE' });
    console.log('\n   🧹 tabla y namespace de sonda retirados');
  }

  console.log('\n── VEREDICTO');
  if (fallos === 0) {
    console.log('\n⭐ C·1·b VERDE: los catálogos-de-inquilino están AISLADOS.');
    console.log('   Lo que C·1 midió era el enrutado; esto mide la separación.\n');
  } else {
    console.log(`\n⛔ C·1·b ROJO: ${fallos} comprobacion(es) fallaron. C·3 sigue bloqueado.\n`);
    process.exit(1);
  }
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });

// ⚠️ `export {}` convierte este fichero en MÓDULO. Sin él TypeScript lo trata como un
// script de scope GLOBAL, y sus constantes (`URI`, `CRED`, `SEP`, `WAREHOUSE`…) chocan con
// las de los hermanos de esta carpeta: 20 errores `TS2451`/`TS2393` que no son de ningún
// script en particular sino de compartir espacio de nombres. No cambia lo que hace.
export {};
