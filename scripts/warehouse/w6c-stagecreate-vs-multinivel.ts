#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ W·6·c · POR QUÉ NO SE PUEDE ESCRIBIR EN EL CATÁLOGO NUEVO
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w6c-stagecreate-vs-multinivel.ts
//
// W·6 midió que el CTAS por el camino del producto **falla** contra el catálogo nuevo:
//
//   petición → namespace: prod.w_<hex>  ·  stageCreate=true
//   error    → 500 NoSuchTableException: Table does not exist: **prod**.ds_<hex>
//
// Dos pistas en esa línea: el namespace de la petición tiene DOS niveles y el de la
// resolución interna tiene UNO, y quien falla no es el `createTable` sino lo que viene
// DESPUÉS. El stack lo confirma:
//
//   IcebergTableHookDispatcher.createTable(:60) → importTable(:185) → loadTable → 💥
//
// Gravitino crea la tabla y **acto seguido la relee** para importar la entidad al
// metalake. Ese `loadTable` es el que revienta, y convierte un éxito en un 500.
//
// ── LA MATRIZ, MEDIDA (2026-08-14) ──────────────────────────────────────────
//
//   │ stage-create │ namespace   │ resultado                                  │
//   │ true         │ multinivel  │ 500 · no se crea      (los DOS defectos)   │
//   │ false        │ multinivel  │ 500 · ⭐ SE CREA IGUAL (defecto A)          │
//   │ true         │ un nivel    │ 500 · no se crea      (defecto B)          │
//   │ false        │ un nivel    │ ✅ 200                                      │
//
// ⇒ **DOS defectos independientes**, y el CTAS de Spark choca con los dos a la vez:
//
//   A · **El namespace multinivel se APLANA** en el `loadTable` de post-proceso: se pide
//       `prod.w_<hex>.<tabla>` y se relee `prod.<tabla>`. La creación funciona, pero el
//       cliente recibe 500 ⇒ **un 500 aquí NO significa que no se haya escrito**, y esa
//       es la parte cara: deja tablas creadas detrás de un error.
//   B · **`stage-create` es incompatible con el hook**: una tabla «staged» por definición
//       no existe hasta el commit, así que `importTable` no puede releerla nunca. Falla
//       incluso con el namespace de un solo nivel, donde no hay nada que aplanar.
//
// El CTAS de Spark usa `stage-create: true` sobre el namespace opaco (multinivel) ⇒ hoy
// **la escritura por el camino del producto no puede funcionar** contra Gravitino 1.2.0.
//
// ⚠️ **ESCRIBE EN EL CATÁLOGO**, pero sólo punteros: tablas vacías, sin un byte de dato.
// Se llaman `w6c_sonda_*` y **se borran al final** (el token de la cara es dueño del
// metalake y sí puede; el del editor no —W·0, sin `TABLE_DROP`—).
// ⚠️ Y se borran **mirando lo que quedó vivo, no lo que devolvió 200**: por el defecto A
// hay un caso que se crea DESPUÉS de contestar 500. Limpiar sólo los éxitos dejaría basura.
// ═══════════════════════════════════════════════════════════════════

import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
/** El separador de niveles de la spec en la URL. Invisible: por eso va escapado. */
const NIVEL = '\x1F';

const ESQUEMA = {
  type: 'struct',
  'schema-id': 0,
  fields: [{ id: 1, name: 'x', required: false, type: 'long' }],
};

let base = '';
let tok = '';
let cat = '';

async function crea(ns: string, nombre: string, stage: boolean): Promise<number> {
  const r = await fetch(`${base}/v1/${cat}/namespaces/${encodeURIComponent(ns)}/tables`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: nombre, schema: ESQUEMA, 'stage-create': stage }),
  });
  return r.status;
}

/** ¿Existe de verdad? Es la pregunta que el código de estado NO contesta (defecto A). */
async function existe(ns: string, nombre: string): Promise<boolean> {
  const r = await fetch(`${base}/v1/${cat}/namespaces/${encodeURIComponent(ns)}/tables`, {
    headers: { authorization: `Bearer ${tok}` },
  });
  if (!r.ok) return false;
  const ids: Array<{ name: string }> = ((await r.json()) as any).identifiers ?? [];
  return ids.some((i) => i.name === nombre);
}

async function borra(ns: string, nombre: string): Promise<number> {
  const r = await fetch(
    `${base}/v1/${cat}/namespaces/${encodeURIComponent(ns)}/tables/${encodeURIComponent(nombre)}`,
    { method: 'DELETE', headers: { authorization: `Bearer ${tok}` } },
  );
  return r.status;
}

interface Caso { etiqueta: string; ns: string; nombre: string; stage: boolean; status: number; creada: boolean }

async function caso(etiqueta: string, ns: string, nombre: string, stage: boolean): Promise<Caso> {
  const status = await crea(ns, nombre, stage);
  const creada = await existe(ns, nombre);
  const ok = status >= 200 && status < 300;
  console.log(`   ${ok ? '✅' : '⛔'} ${etiqueta.padEnd(24)} ${String(status).padStart(3)}` +
    `   ${creada ? '⚠️ y la tabla SÍ existe' : 'sin tabla'}`);
  return { etiqueta, ns, nombre, stage, status, creada };
}

async function main(): Promise<void> {
  base = upstreamBase();
  tok = await upstreamToken();
  cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const m = Date.now().toString(36);
  const multi = `prod${NIVEL}${cat}`;

  console.log(`\n⭐⭐⭐ W·6·c · ¿por qué no se puede escribir?\n   catálogo=${cat}\n`);
  console.log('   caso                     HTTP   ¿quedó tabla?');

  const casos = [
    await caso('① staged + multinivel', multi, `w6c_sonda_a_${m}`, true),
    await caso('② directo + multinivel', multi, `w6c_sonda_b_${m}`, false),
    await caso('③ staged + un nivel', 'prod', `w6c_sonda_c_${m}`, true),
    await caso('④ directo + un nivel', 'prod', `w6c_sonda_d_${m}`, false),
  ];

  // ── la limpieza, por lo que EXISTE ──────────────────────────────────────────
  console.log('\n── limpieza (de lo que quedó vivo, no de lo que dijo 200)');
  for (const c of casos) {
    if (!c.creada) continue;
    console.log(`   ${c.nombre} → DELETE ${await borra(c.ns, c.nombre)}`);
  }

  // ── el veredicto ────────────────────────────────────────────────────────────
  const [a, b, c3, d] = casos as [Caso, Caso, Caso, Caso];
  const ok = (x: Caso) => x.status >= 200 && x.status < 300;

  console.log('\n── VEREDICTO');
  if (!ok(b) && b.creada) {
    console.log('\n⭐⭐ **A · el namespace MULTINIVEL se aplana**: ② devolvió 500 y sin embargo');
    console.log('   creó la tabla. Un 500 de este catálogo **no significa que no se haya**');
    console.log('   **escrito** — el fallo es del `importTable` que relee, no del create.');
  }
  if (!ok(c3) && !c3.creada && ok(d)) {
    console.log('\n⭐⭐ **B · `stage-create` es incompatible con el hook**: ③ falla donde ④ pasa,');
    console.log('   con el MISMO namespace de un nivel. Una tabla staged no existe hasta el');
    console.log('   commit, así que `importTable` no puede releerla nunca.');
  }
  if (ok(d)) {
    console.log('\n✅ ④ pasa ⇒ el catálogo **sí sabe crear tablas**. Lo que no sabe es hacerlo');
    console.log('   por el camino que usa el CTAS de Spark (staged, namespace opaco).');
  }
  if (!ok(a)) {
    console.log('\n⛔ ① es exactamente lo que hace el SQL Editor ⇒ **la escritura por el camino');
    console.log('   del producto NO funciona hoy** contra Gravitino 1.2.0.\n');
  }
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
