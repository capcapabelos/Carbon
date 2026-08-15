#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ G·1 · LA PREMISA DEL `GRANT` — qué pasa hoy, y sobre qué se escribiría
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g1-premisa-grant.ts
//
// Antes de escribir un parser hay que contestar dos cosas que deciden el diseño entero:
//
//   ①  **¿Qué hace hoy un `GRANT` por el SQL Editor?** Si el motor lo acepta, estaría
//      escribiendo permisos en el CATÁLOGO — un segundo plano de autorización que Index no
//      conoce, y la divergencia que este repositorio lleva un mes evitando. Si lo rechaza,
//      el camino queda libre para interceptarlo.
//   ②  **¿Sobre qué tablas se escribe un grant?** El modelo NO cuelga privilegios de
//      personas: `usuario → principal_role → catalog_role → grant`. Un `GRANT … TO rol`
//      tiene que aterrizar en esa cadena, no inventar una paralela.
//
// ⚠️ Sólo LEE (el `GRANT` de ① se manda con un rol inexistente, así que no concede nada
// aunque el motor lo aceptara).
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function corre(sql: string): Promise<{ ok: boolean; error?: string; tipo?: string }> {
  try {
    await runQuery(sql, { userId: USER, workspaceId: WS }, { maxRows: 5 });
    return { ok: true };
  } catch (e) {
    const tipo = e instanceof QueryRejectedError ? (e as { reason?: string }).reason ?? 'rechazo' : 'error';
    return { ok: false, tipo, error: ((e as Error).message ?? String(e)).replace(/\s+/g, ' ').slice(0, 180) };
  }
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  console.log('\n⭐⭐⭐ G·1 · la premisa del `GRANT`\n');

  // ── ① ¿qué hace hoy el SQL Editor con un GRANT? ────────────────────────────
  console.log('── ① el camino del producto, hoy');
  for (const sql of [
    `GRANT SELECT ON TABLE ${TABLA} TO \`g1_rol_inexistente\``,
    `REVOKE SELECT ON TABLE ${TABLA} FROM \`g1_rol_inexistente\``,
    `SHOW GRANTS ON TABLE ${TABLA}`,
  ]) {
    const r = await corre(sql);
    console.log(`   ${r.ok ? '⚠️  ACEPTADO' : '✅ rechazado'} · ${sql}`);
    if (!r.ok) console.log(`        [${r.tipo}] ${r.error}`);
  }
  console.log('\n   ⇒ Si sale RECHAZADO, el camino está libre para que la CARA lo intercepte');
  console.log('     y lo escriba en Index. Si sale ACEPTADO, el motor está escribiendo');
  console.log('     permisos en el catálogo y eso hay que cerrarlo ANTES de nada.');

  // ── ② el modelo sobre el que aterrizaría ───────────────────────────────────
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (t: string, sql: string, p: unknown[] = []): Promise<void> => {
    try {
      const r = await c.query(sql, p as never[]);
      console.log(`\n── ${t}`);
      if (!r.rows.length) console.log('   (vacío)');
      for (const f of r.rows.slice(0, 10)) console.log(`   ${JSON.stringify(f)}`);
      if (r.rows.length > 10) console.log(`   … y ${r.rows.length - 10} más`);
    } catch (e) { console.log(`\n── ${t}\n   ⛔ ${(e as Error).message.slice(0, 90)}`); }
  };

  await q('② las tablas de la cadena de autorización',
    `select table_name from information_schema.tables
      where table_schema = 'public'
        and (table_name like '%role%' or table_name like '%grant%')
      order by table_name`);

  await q('③ dónde viven los PRIVILEGIOS (las columnas de la tabla de grants)',
    `select column_name, data_type from information_schema.columns
      where table_name = 'catalog_role_grants' order by ordinal_position`);

  await q('④ los catalog_roles de este workspace',
    `select id, name from catalog_roles where workspace_id = $1 order by name`, [WS]);

  await q('⑤ los principal_roles y a qué catalog_role se atan',
    `select pr.name as principal_role, cr.name as catalog_role
       from principal_roles pr
       left join catalog_role_bindings b on b.principal_role_id = pr.id
       left join catalog_roles cr on cr.id = b.catalog_role_id
      where pr.workspace_id = $1 order by pr.name`, [WS]);

  await q('⑥ ⭐ un grant de ejemplo, para saber qué forma tiene',
    `select * from catalog_role_grants limit 3`);

  await c.end();

  console.log('\n── LO QUE DECIDE EL DISEÑO');
  console.log('   · Si los grants cuelgan de `catalog_roles`, un `GRANT … TO <principal_role>`');
  console.log('     se traduce a: escribir el privilegio en el catalog_role atado a ese rol.');
  console.log('   · Y el ÁMBITO de objeto (`securable_kind = dataset`) no necesita migración:');
  console.log('     medido en G·0, la columna no tiene CHECK.\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
