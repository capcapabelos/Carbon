/**
 * M5 · N5 (F4b) · EL GATE — `information_schema` cruzado con una tabla REAL.
 *
 * M3·F1 lo dejó como rechazo declarado; el approach lo difirió a M5 con el mecanismo
 * medido. Esto comprueba, contra el motor real, que ya se puede — y que lo que se
 * recupera no rompe nada de lo anterior.
 *
 * SÓLO LECTURA.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/m5-n5-gate.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { runQuery } from '../../lib/compute/junction';
import { relacionesInline } from '../../lib/warehouse/catalog-sql/inline-relation';

let verdes = 0;
let rojos = 0;

async function sonda(etiqueta: string, sql: string, principal: any, espera: (r: any) => string | null): Promise<void> {
  try {
    const r = await runQuery(sql, principal, { maxRows: 50 });
    const fallo = espera(r);
    if (fallo) { rojos++; console.log(`  ❌ ${etiqueta}\n     ${fallo}`); }
    else { verdes++; console.log(`  ✅ ${etiqueta}  (${r.rows.length} filas)`); }
  } catch (e: any) {
    rojos++;
    console.log(`  ❌ ${etiqueta}\n     ERROR [${e.reason ?? '-'}] ${String(e.message).slice(0, 180)}`);
  }
}

(async () => {
  const { data } = await supabaseAdmin
    .from('datasets').select('created_by, workspace_id').limit(1).single();
  const principal = { userId: (data as any).created_by, workspaceId: (data as any).workspace_id };

  console.log('═'.repeat(72));
  console.log('M5 · N5 · information_schema CRUZABLE');
  console.log('═'.repeat(72), '\n');

  const rels = await relacionesInline('select * from information_schema.columns, information_schema.tables', principal, 'spark');
  console.log(`relaciones materializadas: ${rels.map((r) => `${r.token}=${r.filas} filas`).join(' · ')}`);
  console.log(`tamaño del literal       : ${rels.reduce((n, r) => n + r.inlineSql.length, 0)} chars\n`);

  // ① lo que ANTES era un rechazo declarado
  await sonda(
    '① JOIN information_schema.tables ⋈ una tabla real',
    `SELECT t.table_name, count(*) AS n
       FROM information_schema.tables t
       JOIN bronze_orders o ON true
      WHERE t.table_name = 'bronze_orders'
      GROUP BY t.table_name`,
    principal,
    (r) => (r.rows.length === 1 ? null : `esperaba 1 fila, salieron ${r.rows.length}`),
  );

  // ② dos relaciones de metadata cruzadas entre sí — la MISMA lectura de Index
  await sonda(
    '② information_schema.tables ⋈ information_schema.columns',
    `SELECT t.table_name, count(c.column_name) AS n_cols
       FROM information_schema.tables t
       JOIN information_schema.columns c ON c.table_name = t.table_name
      WHERE t.table_type = 'BASE TABLE'
      GROUP BY t.table_name
      ORDER BY n_cols DESC
      LIMIT 3`,
    principal,
    (r) => (r.rows.length === 3 ? null : `esperaba 3 filas, salieron ${r.rows.length}`),
  );

  // ③ agregados arbitrarios: lo que el evaluador cerrado NO hace
  await sonda(
    '③ agregado que el evaluador cerrado no soporta (avg + group by)',
    `SELECT data_type, count(*) AS n, avg(ordinal_position) AS pos_media
       FROM information_schema.columns
      GROUP BY data_type ORDER BY n DESC LIMIT 5`,
    principal,
    (r) => (r.rows.length > 0 ? null : 'no devolvió filas'),
  );

  // ④ el `WITH` del usuario convive con la CTE de la relación
  await sonda(
    '④ un WITH del usuario + la relación inline',
    `WITH grandes AS (SELECT table_name, row_count FROM information_schema.tables WHERE row_count > 50000)
     SELECT count(*) AS n FROM grandes`,
    principal,
    (r) => (r.rows.length === 1 ? null : 'esperaba una fila'),
  );

  // ⑤ NO se ha roto la lectura normal
  await sonda(
    '⑤ una lectura normal sigue igual',
    'SELECT count(*) AS n FROM bronze_orders',
    principal,
    (r) => (r.rows.length === 1 ? null : 'esperaba una fila'),
  );

  console.log(`\n${'─'.repeat(72)}`);
  console.log(`${verdes} verdes · ${rojos} rojos`);
  console.log('═'.repeat(72));
  process.exit(rojos === 0 ? 0 : 1);
})();
