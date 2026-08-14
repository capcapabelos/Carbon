#!/usr/bin/env tsx
// ⭐ V·3 · Aplica `20261280_policy_celda.sql` — amplía `policies_type_check` con los dos
// tipos de acceso a celda (`row_filter`, `column_mask`).
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/v3-aplicar-migracion-celda.ts --apply
//
// Sin `--apply` sólo DICE qué haría. El CHECK viejo sella los siete tipos de ciclo de vida,
// así que sin esto el modelo de TS **compila y falla en runtime** al insertar.
//
// ⚠️ Es reversible y no toca ni una fila: sólo cambia qué valores admite la columna.

import { Client } from 'pg';
import { readFileSync } from 'node:fs';

const APLICAR = process.argv.includes('--apply');
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const antes = await c.query(`
    select pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'policies'::regclass and conname = 'policies_type_check'`);
  const def = String(antes.rows[0]?.def ?? '(no existe)');
  const yaEsta = def.includes('row_filter') && def.includes('column_mask');
  console.log(`\n⭐ V·3 · migración de política de celda\n`);
  console.log(`   CHECK actual admite row_filter/column_mask: ${yaEsta ? '✅ SÍ (nada que hacer)' : '⛔ no'}`);

  if (yaEsta) { await c.end(); console.log(''); return; }
  if (!APLICAR) {
    console.log('\n   (dry-run) con `--apply` se ejecutaría supabase/migrations/20261280_policy_celda.sql\n');
    await c.end();
    return;
  }

  const sql = readFileSync('supabase/migrations/20261280_policy_celda.sql', 'utf8');
  await c.query('begin');
  try {
    await c.query(sql);
    await c.query('commit');
    console.log('   ✅ aplicada');
  } catch (e) {
    await c.query('rollback');
    throw e;
  }

  const despues = await c.query(`
    select pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'policies'::regclass and conname = 'policies_type_check'`);
  const ok = String(despues.rows[0]?.def ?? '').includes('row_filter');
  console.log(`   ${ok ? '✅' : '⛔'} verificado leyendo el CHECK de la base`);
  await c.end();
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
