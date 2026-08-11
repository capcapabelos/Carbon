/**
 * ⭐⭐⭐ N·4 · ¿DESAMBIGUA LA COORDENADA? — en frío, con los dos `diets` reales
 *
 *   npx tsx scripts/warehouse/n4-la-coordenada-desambigua.ts
 *
 * N·3 midió que en el workspace de producción hay DOS datasets llamados `diets`: uno
 * en `main.test` y otro en `main.default`. La pregunta que decide si eso es una
 * curiosidad o una bomba:
 *
 *     ¿`UPDATE main.default.diets` apunta al de `main.default`, o al otro?
 *
 * Lo que el código dice (y esto lo comprueba):
 *   duck-plan.ts:214-216   `collapsed = rewriteDottedFromRefs(fragment)` → LUEGO escanea
 *   sql-parse.ts:70-71     `a.b.c` → `c`
 *   ⇒ el escáner nunca ve la coordenada, así que la clave CUALIFICADA que el catálogo
 *     registra (`"main.default.diets"`) queda inalcanzable para un nombre sin comillas.
 *
 * Sin red y sin motor: sólo el planificador y un catálogo de dos entradas.
 */
import { buildDuckReadPlan } from '../../lib/warehouse/query/duck-plan';
import type { CatalogoWarehouse, EntradaCatalogo } from '../../lib/warehouse/catalog-sql/relations';

const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';

const entrada = (id: string, ns: string): EntradaCatalogo => ({
  id, name: 'diets', display_name: 'diets',
  schema: [{ name: 'calories_per_day', type: 'Int64' } as never],
  iceberg_namespace: ns, workspace_id: WS, legible: true,
} as never);

const EN_TEST = entrada('abd230e9-b423-4171-9405-13ecfff2b051', 'main.test');
const EN_DEFAULT = entrada('6bfc4167-19ac-413f-92fb-a7219f4ab206', 'main.default');

/** El catálogo tal y como lo construye `catalogoDesde`: la clave PELADA (una gana) y
 *  las dos CUALIFICADAS. El orden de inserción decide quién ocupa la pelada. */
function catalogo(ultimoGana: EntradaCatalogo, otro: EntradaCatalogo): CatalogoWarehouse {
  const c: CatalogoWarehouse = new Map();
  c.set('main.test.diets', EN_TEST);
  c.set('main.default.diets', EN_DEFAULT);
  c.set('diets', otro);
  c.set('diets', ultimoGana);   // el último escrito gana la clave pelada
  return c;
}

function quien(id: string): string {
  if (id === EN_TEST.id) return 'main.test';
  if (id === EN_DEFAULT.id) return 'main.default';
  return `??? (${id})`;
}

function probar(sql: string, cat: CatalogoWarehouse): string {
  const r = buildDuckReadPlan(sql, cat, { dialect: 'spark' });
  if (!r.ok) return `⛔ ${r.error?.slice(0, 60)}`;
  const b = (r as any).bindings ?? (r as any).baseTables ?? [];
  const ids: string[] = b.map((x: any) => x.datasetId ?? x.id).filter(Boolean);
  return ids.length ? ids.map(quien).join(', ') : '(sin bindings)';
}

function main() {
  console.log('\n⭐⭐⭐ N·4 · ¿la coordenada desambigua?\n');
  console.log('  En Index hay DOS `diets` en el mismo workspace:');
  console.log(`    main.test     ${EN_TEST.id}`);
  console.log(`    main.default  ${EN_DEFAULT.id}\n`);

  // Se prueba con las DOS ordenaciones posibles del catálogo. Si la coordenada
  // desambiguara, el resultado NO dependería de cuál ganó la clave pelada.
  for (const [etiqueta, cat] of [
    ['la clave pelada la gana main.default', catalogo(EN_DEFAULT, EN_TEST)],
    ['la clave pelada la gana main.test   ', catalogo(EN_TEST, EN_DEFAULT)],
  ] as [string, CatalogoWarehouse][]) {
    console.log(`  ── ${etiqueta} ──`);
    for (const sql of [
      'SELECT * FROM main.default.diets',
      'SELECT * FROM main.test.diets',
      'SELECT * FROM diets',
      'SELECT * FROM `main.default.diets`',
    ]) {
      console.log(`    ${sql.padEnd(42)} → ${probar(sql, cat)}`);
    }
    console.log('');
  }

  console.log('─'.repeat(72));
  console.log('  Si las dos primeras filas dan LO MISMO dentro de un bloque, y ese algo');
  console.log('  CAMBIA entre bloques ⇒ la coordenada no direcciona: manda el orden del Map.');
  console.log('─'.repeat(72) + '\n');
}

main();
