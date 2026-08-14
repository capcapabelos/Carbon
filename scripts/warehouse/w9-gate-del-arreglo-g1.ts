#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ W·9 · EL GATE DEL ARREGLO G·1 — ¿se puede confiar en la comprobación?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w9-gate-del-arreglo-g1.ts
//
// G·1 cambia la cara para que, cuando `createTable` falle, **le pregunte al catálogo si
// la tabla existe** en vez de compensar a ciegas — y si existe, responda éxito.
//
// Todo el arreglo se apoya en UNA premisa, y si es falsa el arreglo no sirve:
//
//   ⇒ **tras el 500, un `GET` de esa tabla tiene que devolver 200.**
//
// No es evidente: el defecto que rompe `createTable` es que el servidor **aplana el
// namespace multinivel** al releer. Si `loadTable` lo aplanara igual, la comprobación
// diría «no existe» sobre una tabla que sí está — y la cara compensaría, que es
// exactamente el daño que G·1 viene a evitar. Hay indicio de que no (el editor lee tablas
// de `main.default` a diario), pero indicio no es medida.
//
// Esta sonda reproduce **la secuencia exacta de la cara**, contra el catálogo real:
//
//   ①  POST createTable (sin `stage-create`) en namespace MULTINIVEL   → se espera 500
//   ②  ⭐ GET de esa misma tabla, derivando la URL como lo hace G·1     → se espera 200
//   ③  y que el cuerpo sea un `LoadTableResponse` de verdad (con `metadata-location`)
//
// ⚠️ **ESCRIBE EN EL CATÁLOGO**: crea una tabla vacía `w9_gate_*` y **la borra al final**,
// mirando lo que quedó vivo y no lo que contestó cada llamada.
// ═══════════════════════════════════════════════════════════════════

import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NIVEL = '\x1F';
const ESQUEMA = { type: 'struct', 'schema-id': 0, fields: [{ id: 1, name: 'x', required: false, type: 'long' }] };

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function main(): Promise<void> {
  const base = upstreamBase();
  const tok = await upstreamToken();
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const nombre = `w9_gate_${Date.now().toString(36)}`;
  const ns = `prod${NIVEL}${cat}`;

  // La MISMA url que usa la cara para crear (`…/namespaces/{ns}/tables`).
  const urlCrear = `${base}/v1/${cat}/namespaces/${encodeURIComponent(ns)}/tables`;

  console.log(`\n⭐⭐⭐ W·9 · gate del arreglo G·1\n   tabla=${nombre}  ns=prod·${cat}\n`);

  // ── ① el create que el catálogo rompe ───────────────────────────────────────
  const crear = await fetch(urlCrear, {
    method: 'POST', headers: H,
    body: JSON.stringify({ name: nombre, schema: ESQUEMA, 'stage-create': false }),
  });
  console.log('── ① `createTable` en namespace multinivel');
  check('el catálogo contesta ERROR (es el defecto conocido)', !crear.ok, `HTTP ${crear.status}`);

  // ── ② LA PREMISA DEL ARREGLO ────────────────────────────────────────────────
  //
  // La URL se deriva EXACTAMENTE como en `route.ts` (G·1): la de crear, sin query, más
  // el nombre físico. Si aquí se reconstruyera de otra forma, esta sonda estaría
  // midiendo un camino que la cara no recorre.
  const urlTabla = `${urlCrear.split('?')[0]}/${encodeURIComponent(nombre)}`;
  const leer = await fetch(urlTabla, { method: 'GET', headers: H });
  const texto = await leer.text();
  console.log('\n── ② ⭐ el `GET` de esa tabla — la premisa entera de G·1');
  check('responde 200 (⇒ la comprobación de G·1 sirve)', leer.ok, `HTTP ${leer.status}`);

  // ── ③ ¿y trae una respuesta que el cliente pueda usar? ──────────────────────
  //
  // Devolver 200 con un cuerpo que no sea un `LoadTableResponse` rompería al motor una
  // capa más abajo — el fallo que la cara ya se prohíbe en el vending.
  console.log('\n── ③ el cuerpo es un `LoadTableResponse` utilizable');
  let ok3 = false;
  try {
    const j = JSON.parse(texto) as { 'metadata-location'?: string; metadata?: unknown };
    ok3 = Boolean(j['metadata-location'] && j.metadata);
    check('trae `metadata-location` y `metadata`', ok3,
      ok3 ? String(j['metadata-location']).slice(0, 70) : texto.slice(0, 120));
  } catch {
    check('trae `metadata-location` y `metadata`', false, 'el cuerpo no es JSON');
  }

  // ── limpieza · por lo que EXISTE ────────────────────────────────────────────
  console.log('\n── limpieza');
  const del = await fetch(urlTabla, { method: 'DELETE', headers: { authorization: `Bearer ${tok}` } });
  console.log(`   DELETE ${nombre} → ${del.status}`);

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐ G·1 SE SOSTIENE: el catálogo falla al crear y SÍ deja leer lo que creó.\n' +
      '   ⇒ la cara puede distinguir «no se creó» de «se creó y el post-proceso falló»,\n' +
      '      que es justo lo que hoy no sabe hacer.\n'
    : `\n⛔ ${fallos} comprobación(es) — G·1 se apoya en algo que no se cumple. NO desplegar\n` +
      '   sin entender cuál: si ② falla, la comprobación diría «no existe» sobre una tabla\n' +
      '   que sí está, y la cara compensaría borrando su gobierno.\n');
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
