/**
 * ⭐⭐ N·3 · ¿PUEDE DOS TABLAS CON EL MISMO NOMBRE EN ESQUEMAS DISTINTOS?
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/warehouse/n3-colision-de-nombre.ts
 *
 * La pregunta que contesta: `UPDATE test.test1.diets` — ¿direcciona de verdad el
 * esquema `test.test1`, o resuelve `diets` a secas?
 *
 * Lo medido en el código:
 *   · `rewriteDottedFromRefs` (sql-parse.ts:70-71) COLAPSA `a.b.c` → `c`;
 *   · `resolveCatalogRef` (catalog.ts:61-65) prueba la clave exacta y, si no, el
 *     ÚLTIMO SEGMENTO pelado.
 *
 * ⇒ El namespace escrito por el usuario NO direcciona. Si en un workspace hay un solo
 * `diets`, la query «funciona» — pero por la razón equivocada: funcionó porque el
 * nombre era único, no porque la coordenada se respetara. Con DOS `diets` en esquemas
 * distintos, la resolución es AMBIGUA y gana el que quede en el Map.
 *
 * Esto mide si esa bomba ya está armada con el dato real.
 */
import supabaseAdmin from '../../lib/db/client';

async function main() {
  console.log('\n⭐⭐ N·3 · colisiones de nombre entre esquemas\n');

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace')
    .limit(5000);
  if (error) { console.error(`⛔ ${error.message}`); process.exit(2); }

  // Clave: (workspace, nombre en minúsculas) — que es EXACTAMENTE la clave con la que
  // el catálogo indexa. Si dos filas caen en la misma, una tapa a la otra.
  const porClave = new Map<string, Array<{ ns: string; id: string }>>();
  for (const d of data ?? []) {
    const k = `${(d as any).workspace_id}|${String((d as any).name ?? '').toLowerCase()}`;
    porClave.set(k, [...(porClave.get(k) ?? []), {
      ns: (d as any).iceberg_namespace ?? '(NULL)', id: (d as any).id,
    }]);
  }

  const colisiones = [...porClave.entries()].filter(([, v]) => v.length > 1);
  const enDistintoNs = colisiones.filter(([, v]) => new Set(v.map((x) => x.ns)).size > 1);

  console.log(`  datasets ......................... ${(data ?? []).length}`);
  console.log(`  claves (workspace, nombre) ....... ${porClave.size}`);
  console.log(`  ⚠️ nombres repetidos en un workspace ${colisiones.length}`);
  console.log(`  ⛔ …y en NAMESPACES DISTINTOS ...... ${enDistintoNs.length}   ← la resolución es ambigua`);

  for (const [k, v] of enDistintoNs.slice(0, 15)) {
    const [ws, nombre] = k.split('|');
    console.log(`\n   · "${nombre}"  ws=${ws!.slice(0, 8)}`);
    for (const x of v) console.log(`       ${x.ns.padEnd(28)} ${x.id}`);
  }

  console.log(`\n${'─'.repeat(72)}`);
  console.log(enDistintoNs.length
    ? `  ⛔ ${enDistintoNs.length} nombres ya son ambiguos HOY: escribir la coordenada NO desambigua.`
    : '  ✅ hoy no hay colisiones — pero el mecanismo permite crearlas: es una bomba sin armar.');
  console.log(`${'─'.repeat(72)}\n`);
}

main().catch((e) => { console.error(e); process.exit(2); });
