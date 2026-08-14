#!/usr/bin/env tsx
// ⭐⭐ V·2 · ¿QUÉ ADMITE LA BD COMO POLÍTICA? — antes de añadir tipos nuevos en TS
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/v2-esquema-politicas.ts
//
// El modelo de `lib/governance/policy.ts` tiene 7 tipos, **todos de ciclo de vida y
// salida**: ninguno de acceso a celda. Para añadir `row_filter` y `column_mask` hay que
// saber primero si la BD los dejaría entrar: un `CHECK` sobre `policies.type` convertiría
// el tipo nuevo en un error de inserción **en tiempo de ejecución y no de compilación**,
// que es la peor forma de enterarse.
//
// ⚠️ Sólo LEE.

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql: string, p: unknown[] = []): Promise<any[]> => {
    try { return (await c.query(sql, p as never[])).rows; } catch (e) {
      console.log(`   ⚠️ ${(e as Error).message.slice(0, 140)}`); return [];
    }
  };

  console.log('\n⭐⭐ V·2 · lo que la BD admite como política\n');

  console.log('── restricciones sobre `policies` y `policy_attachments`');
  const cons = await q(`
    select conrelid::regclass::text as tabla, conname, pg_get_constraintdef(oid) as def
    from pg_constraint
    where conrelid in ('policies'::regclass, 'policy_attachments'::regclass)
    order by tabla, conname`);
  for (const x of cons) console.log(`   [${x.tabla}] ${x.conname}\n      ${x.def}`);
  if (!cons.length) console.log('   (ninguna)');

  console.log('\n── columnas de `policy_attachments`');
  const cols = await q(`
    select column_name, data_type, is_nullable from information_schema.columns
    where table_schema='public' and table_name='policy_attachments' order by ordinal_position`);
  for (const x of cols) console.log(`   ${String(x.column_name).padEnd(20)} ${x.data_type}${x.is_nullable === 'NO' ? ' NOT NULL' : ''}`);

  console.log('\n── ¿hay ENUM de tipo de política?');
  const enums = await q(`
    select t.typname, string_agg(e.enumlabel, ' · ' order by e.enumsortorder) as valores
    from pg_type t join pg_enum e on e.enumtypid = t.oid
    where t.typname ilike '%polic%' group by t.typname`);
  for (const x of enums) console.log(`   ${x.typname}: ${x.valores}`);
  if (!enums.length) console.log('   (ninguno — el tipo es texto libre o va por CHECK)');

  await c.end();
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
