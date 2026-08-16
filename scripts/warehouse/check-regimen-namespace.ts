#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ N·4 · EL TRINQUETE DEL RÉGIMEN — que no se vuelvan a arrastrar seis formas
//
//   npm run check:regimen-namespace
//
// ── QUÉ VIGILA, Y POR QUÉ ES UN TRINQUETE Y NO UNA NOTA ─────────────────────
//
// El 2026-08-16 convivían **seis** regímenes de namespace sobre las mismas tablas
// (`main.default` · `prod.w_<hex>` · `main.test` · `prod_w_<hex>` · `karma.test` ·
// `main.my_first_project`), y ninguno estaba mal *a propósito*: cada uno fue el bueno
// en su momento y se quedó porque **el namespace se PINEA por tabla**. Nadie los
// eligió; se acumularon.
//
// Ésa es exactamente la forma de deriva que un documento no para: no hay un commit
// que la introduzca, hay ciento ocho tablas que nacieron en fechas distintas.
//
// ── EL RÉGIMEN ÚNICO ────────────────────────────────────────────────────────
//
//     warehouse `w_<tenant>`  ›  namespace `{env}`  ›  tabla `ds_<hex>`
//
// El inquilino es el **warehouse** (el `prefix` de Iceberg REST, donde el estándar
// pone la multi-tenencia). El namespace lleva **sólo el entorno**, en un solo nivel.
//
// ── LO QUE HACE FALLAR ──────────────────────────────────────────────────────
//
//   ① un namespace MULTINIVEL (con `.` o con el separador de unidad) — es lo que
//      impedía NACER: Gravitino lo aplana y devuelve 500 con la tabla ya creada;
//   ② un namespace que lleve el INQUILINO (`w_<hex>`) — lo dice ya el warehouse;
//   ③ cualquier otra forma que no sea un token de entorno.
//
// ⚠️ Un namespace NULO **no** falla: son datasets que nunca se materializaron en
// Iceberg. Confundir «no tiene» con «lo tiene mal» obligaría a desactivar el
// trinquete, y un trinquete desactivado no vigila nada.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';

/** La MISMA regla que acuña el namespace (`opaqueNamespaceFor`). Si una cambia sin la
 *  otra, este trinquete lo dice — que es justo para lo que está. */
const REGIMEN = /^[a-z][a-z0-9_]*$/;

/** ⛔ El inquilino no vuelve al namespace: ya lo lleva el warehouse. */
const LLEVA_INQUILINO = /(^|_)w_[0-9a-f]{32}$/;

async function main() {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace')
    .not('iceberg_namespace', 'is', null)
    .limit(10_000);

  if (error) {
    console.error(`⛔ no se pudo leer Index: ${error.message}`);
    process.exit(2);
  }

  const malos: Array<{ id: string; name: string; ns: string; que: string }> = [];
  const porRegimen = new Map<string, number>();

  for (const d of data ?? []) {
    const ns = String((d as Record<string, unknown>).iceberg_namespace);
    porRegimen.set(ns, (porRegimen.get(ns) ?? 0) + 1);

    const comun = { id: String((d as Record<string, unknown>).id), name: String((d as Record<string, unknown>).name), ns };
    if (/[.]/.test(ns)) {
      malos.push({ ...comun, que: 'MULTINIVEL — Gravitino lo aplana y NACER se rompe' });
    } else if (LLEVA_INQUILINO.test(ns)) {
      malos.push({ ...comun, que: 'lleva el INQUILINO — eso ya lo dice el warehouse' });
    } else if (!REGIMEN.test(ns)) {
      malos.push({ ...comun, que: 'no es un token de entorno' });
    }
  }

  console.log(`régimen de namespace · ${data?.length ?? 0} datasets materializados\n`);
  for (const [ns, n] of [...porRegimen].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${malos.some(m => m.ns === ns) ? '⛔' : '✅'} ${ns.padEnd(44)} ${n}`);
  }

  if (malos.length) {
    console.error(`\n⛔ ${malos.length} dataset(s) fuera del régimen:\n`);
    for (const m of malos.slice(0, 20)) {
      console.error(`   ${m.name} (${m.id})\n      ns=«${m.ns}» — ${m.que}`);
    }
    if (malos.length > 20) console.error(`   … y ${malos.length - 20} más`);
    console.error(
      '\n   Consolidar:  N4_DESTINO=<env> npx dotenv -e .env.local -- \\\n' +
      '                npx tsx scripts/warehouse/n4-1-consolidar-regimenes.ts --aplicar',
    );
    process.exit(1);
  }

  console.log(`\n✅ un solo régimen vivo por entorno. ${porRegimen.size} namespace(s), todos de un nivel.`);
}

main().catch((e) => { console.error(e); process.exit(2); });
