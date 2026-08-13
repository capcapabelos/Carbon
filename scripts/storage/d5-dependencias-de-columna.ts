#!/usr/bin/env tsx
// ¿Qué depende de `warehouse_name` y `key_prefix` en la BASE DE DATOS? Sólo lee.
// Grepear el repo dice qué CÓDIGO las toca; esto dice qué OBJETOS de Postgres se
// romperían al soltarlas — vistas, constraints, índices, funciones.
import { Client } from 'pg';

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const cols = await c.query(`
    select column_name, data_type, is_nullable, column_default
      from information_schema.columns
     where table_schema='public' and table_name='tenant_warehouses'
     order by ordinal_position`);
  console.log('\n  COLUMNAS de tenant_warehouses:');
  for (const r of cols.rows) {
    console.log(`     ${String(r.column_name).padEnd(20)} ${String(r.data_type).padEnd(12)} ${r.is_nullable === 'YES' ? 'null' : 'NOT NULL'}  ${r.column_default ?? ''}`);
  }

  const cons = await c.query(`
    select con.conname, pg_get_constraintdef(con.oid) as def
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
     where rel.relname = 'tenant_warehouses'`);
  console.log('\n  CONSTRAINTS:');
  for (const r of cons.rows) console.log(`     ${String(r.conname).padEnd(46)} ${r.def}`);

  const idx = await c.query(`select indexname, indexdef from pg_indexes where tablename='tenant_warehouses'`);
  console.log('\n  ÍNDICES:');
  for (const r of idx.rows) console.log(`     ${String(r.indexname).padEnd(46)} ${r.indexdef}`);

  const vistas = await c.query(`
    select table_name, view_definition
      from information_schema.views
     where table_schema='public'
       and (view_definition ilike '%warehouse_name%' or view_definition ilike '%key_prefix%')`);
  console.log(`\n  VISTAS que las mencionan: ${vistas.rowCount}`);
  for (const r of vistas.rows) {
    console.log(`     ⛔ ${r.table_name}`);
    console.log(`        ${String(r.view_definition).replace(/\s+/g, ' ').slice(0, 220)}`);
  }

  const funcs = await c.query(`
    select p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname='public'
       -- prokind='f': solo funciones normales. pg_get_functiondef LANZA sobre
       -- agregados (array_agg is an aggregate function), y esa excepcion abortaba
       -- la sonda entera: un fallo del instrumento leido como «no hay».
       and p.prokind = 'f'
       and (pg_get_functiondef(p.oid) ilike '%warehouse_name%' or pg_get_functiondef(p.oid) ilike '%key_prefix%')`);
  console.log(`\n  FUNCIONES/RPC que las mencionan: ${funcs.rowCount}`);
  for (const r of funcs.rows) console.log(`     ⛔ ${r.proname}`);

  const datos = await c.query(`select workspace_id, warehouse_name, key_prefix from tenant_warehouses order by warehouse_name`);
  console.log(`\n  FILAS (${datos.rowCount}) — de aquí sale el backfill de \`env\`:`);
  for (const r of datos.rows) {
    const m = /^carbon-([a-z][a-z0-9]*)-w-[0-9a-f]{32}$/.exec(String(r.warehouse_name ?? ''));
    const mk = /^([a-z][a-z0-9]*)\/w_[0-9a-f]{32}$/.exec(String(r.key_prefix ?? ''));
    console.log(`     ${String(r.workspace_id).slice(0, 8)}  name→env='${m?.[1] ?? '⛔'}'  prefix→env='${mk?.[1] ?? '⛔'}'  ${m?.[1] === mk?.[1] ? '✅ coinciden' : '⛔ DISCREPAN'}`);
  }

  await c.end();
  console.log('');
}

main().catch((e) => { console.error(e); process.exit(2); });
