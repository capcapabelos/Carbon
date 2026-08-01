/**
 * M2c · Diferencial de RESOLUCIÓN — cobertura de formas, no espera de tráfico.
 *
 * La pregunta de M2c es: **¿el AST del motor reproduce lo que hace hoy la
 * pre-cualificación por texto de Node?** Eso se contesta con COBERTURA DE FORMAS, no
 * con días de uso. Esperar a que usuarios reales tropiecen con las formas raras es el
 * mismo error de encuadre que ya cometimos con el canary del clasificador.
 *
 * Corre un corpus de lecturas REALES **por la puerta** (`runQuery`) — que es quien
 * manda la rebanada autorizada — contra las tablas de `main.test`, y luego lee
 * `/shadow`. En minutos, la evidencia que gobierna el flip a `enforce`:
 *
 *   sin_resolver = 0   ·  sin_ast bajo  ·  acuerdo alto, con las diferencias vistas
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/m2c-resolution-differential.ts
 */
import jwt from 'jsonwebtoken';

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

/** Formas SQL a cubrir. `{T}` se sustituye por nombres LÓGICOS reales —como los
 *  teclea un usuario—, que es lo que obliga a la resolución a trabajar. */
const FORMAS: Array<[string, string]> = [
  ['tabla simple', 'SELECT count(*) AS n FROM {animal_events}'],
  ['proyección + filtro', 'SELECT id, event_type FROM {animal_events} WHERE id > 1'],
  ['alias de tabla', 'SELECT a.id FROM {animal_events} a WHERE a.id > 0'],
  ['GROUP BY + HAVING', 'SELECT event_type, count(*) c FROM {animal_events} GROUP BY 1 HAVING count(*) >= 1'],
  ['ORDER BY + LIMIT', 'SELECT id FROM {animal_events} ORDER BY id DESC LIMIT 2'],
  ['DISTINCT', 'SELECT DISTINCT event_type FROM {animal_events}'],
  ['auto-JOIN', 'SELECT a.id FROM {animal_events} a JOIN {animal_events} b ON a.id = b.id'],
  ['JOIN de dos tablas', 'SELECT count(*) FROM {bronze_orders} o JOIN {bronze_customers} c USING (customer_id)'],
  ['JOIN de tres', 'SELECT count(*) FROM {bronze_order_items} i JOIN {bronze_orders} o USING (order_id) JOIN {bronze_products} p USING (product_id)'],
  ['JOIN de cinco', 'SELECT count(*) FROM {bronze_order_items} i JOIN {bronze_orders} o USING (order_id) JOIN {bronze_customers} c USING (customer_id) JOIN {bronze_products} p USING (product_id) JOIN {bronze_sellers} s USING (seller_id)'],
  ['LEFT JOIN', 'SELECT count(*) FROM {bronze_orders} o LEFT JOIN {bronze_order_reviews} r USING (order_id)'],
  ['CTE simple', 'WITH x AS (SELECT id FROM {animal_events}) SELECT count(*) FROM x'],
  ['CTE + tabla real', 'WITH x AS (SELECT id FROM {animal_events}) SELECT count(*) FROM x JOIN {animal_events} a ON a.id = x.id'],
  ['dos CTEs encadenadas', 'WITH a AS (SELECT id FROM {animal_events}), b AS (SELECT id FROM a) SELECT count(*) FROM b'],
  ['CTE que SOMBREA un nombre', 'WITH diets AS (SELECT 1 AS id) SELECT count(*) FROM diets'],
  ['subconsulta en FROM', 'SELECT count(*) FROM (SELECT id FROM {animal_events}) t'],
  ['subconsulta en WHERE', 'SELECT count(*) FROM {animal_events} WHERE id IN (SELECT id FROM {animal_events})'],
  ['subconsulta escalar', 'SELECT (SELECT max(id) FROM {animal_events}) AS m'],
  ['EXISTS correlacionado', 'SELECT count(*) FROM {animal_events} a WHERE EXISTS (SELECT 1 FROM {animal_events} b WHERE b.id = a.id)'],
  ['UNION', 'SELECT id FROM {animal_events} UNION SELECT id FROM {animal_events}'],
  ['EXCEPT', 'SELECT id FROM {animal_events} EXCEPT SELECT 999'],
  ['ventana', 'SELECT row_number() OVER (ORDER BY id) FROM {animal_events}'],
  ['ventana + PARTITION', 'SELECT sum(id) OVER (PARTITION BY event_type ORDER BY id) FROM {animal_events}'],
  ['QUALIFY', 'SELECT id FROM {animal_events} QUALIFY row_number() OVER (ORDER BY id) = 1'],
  ['agregados variados', 'SELECT count(*), sum(id), avg(id), median(id) FROM {animal_events}'],
  ['FILTER', 'SELECT count(*) FILTER (WHERE id > 1) FROM {animal_events}'],
  ['ROLLUP', 'SELECT event_type, count(*) FROM {animal_events} GROUP BY ROLLUP (event_type)'],
  ['EXCLUDE', 'SELECT * EXCLUDE (__row_index, __row_id, __created_at) FROM {animal_events} LIMIT 1'],
  ['GROUP BY ALL', 'SELECT event_type, count(*) FROM {animal_events} GROUP BY ALL'],
  ['FROM primero', 'FROM {animal_events} SELECT count(*)'],
  ['función de tabla', 'SELECT count(*) FROM range(10)'],
  ['tabla + función de tabla', 'SELECT count(*) FROM {animal_events}, range(2)'],
  ['sin tabla', 'SELECT 1 AS n'],
  ['EXPLAIN', 'EXPLAIN SELECT count(*) FROM {animal_events}'],
  ['expresión de fecha', "SELECT date_trunc('day', event_timestamp) FROM {animal_events} LIMIT 1"],
  ['regex', "SELECT count(*) FROM {animal_events} WHERE event_type ~ '.'"],
  ['literal con nombre de tabla', "SELECT 'animal_events' AS s, count(*) FROM {animal_events}"],
  ['comentario con nombre', '/* animal_events */ SELECT count(*) FROM {animal_events}'],
  ['CASE', "SELECT CASE WHEN id > 1 THEN 'a' ELSE 'b' END FROM {animal_events} LIMIT 1"],
  ['tres tablas distintas', 'SELECT count(*) FROM {diets} d, {animal_events} a, {censo_poblacional} c'],
];

const token = (ws: string) =>
  jwt.sign({ workspace_id: ws, sub: 'm2c' }, process.env.DUCK_JWT_SECRET!, {
    algorithm: 'HS256', expiresIn: 1800,
  });

async function main() {
  const { data: filas } = (await supabaseAdmin
    .from('datasets')
    .select('name, created_by, workspace_id')
    .eq('iceberg_namespace', 'main.test')) as any;
  if (!filas?.length) throw new Error('sin datasets en main.test');

  const nombres = new Set<string>(filas.map((f: any) => f.name));
  const userId: string = filas[0].created_by;
  const workspaceId: string = filas[0].workspace_id;

  // Sustituye `{tabla}` por el nombre lógico si existe; si no, salta la forma.
  const materializar = (plantilla: string): string | null => {
    let out = plantilla;
    for (const m of plantilla.matchAll(/\{(\w+)\}/g)) {
      if (!nombres.has(m[1])) return null;
      out = out.replaceAll(m[0], m[1]);
    }
    return out;
  };

  let ok = 0, rechazadas = 0, saltadas = 0;
  for (const [etiqueta, plantilla] of FORMAS) {
    const sql = materializar(plantilla);
    if (!sql) { saltadas++; console.log(`   ·  ${etiqueta}: (tabla ausente, saltada)`); continue; }
    try {
      await runQuery(sql, { userId });
      ok++;
      console.log(`   ✓  ${etiqueta}`);
    } catch (e: any) {
      rechazadas++;
      const motivo = e instanceof QueryRejectedError ? `RECHAZO(${e.reason})` : 'ERROR';
      console.log(`   ✗  ${etiqueta} — ${motivo}: ${String(e.message).split('\n')[0].slice(0, 90)}`);
    }
  }

  const U = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
  const j: any = await (await fetch(`${U}/shadow`, {
    headers: { Authorization: `Bearer ${token(workspaceId)}` },
  })).json();
  const c = j.m2a_sombra, s = j.m2c_resolucion;

  console.log(`\n${FORMAS.length} formas · ${ok} ejecutadas · ${rechazadas} rechazadas · ${saltadas} saltadas\n`);
  console.log('CLASIFICADOR:', JSON.stringify({ ...c, muestras: undefined }));
  console.log('RESOLUCIÓN  :', JSON.stringify({ ...s, muestras: undefined }));

  console.log('\n── el veredicto del gate ──');
  const linea = (bien: boolean, txt: string) => console.log(`${bien ? '✅' : '❌'} ${txt}`);
  linea(s.sin_resolver === 0, `sin_resolver = ${s.sin_resolver} (en enforce serían 403)`);
  linea(s.sin_ast === 0, `sin_ast = ${s.sin_ast} (límite de cobertura del flip)`);
  linea(s.acuerdo === 1, `acuerdo = ${s.acuerdo} · cobertura_ast = ${s.cobertura_ast}`);
  linea(c.escritura_colada === 0, `escritura_colada = ${c.escritura_colada}`);

  if (s.muestras?.length) {
    console.log('\ndiferencias a revisar UNA A UNA:');
    for (const m of s.muestras) {
      console.log(`   node: ${m.node}`);
      console.log(`   ast : ${m.ast}`);
      console.log(`   sin_resolver: ${JSON.stringify(m.sin_resolver)}\n`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
