#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/warehouse/g2-donde-vive-la-base.ts
//
// ⭐ G·2 — **EL CENSO QUE DECIDE DÓNDE VIVE LA BASE DEL CATÁLOGO.**
// Mapa: docs/architecture/index-gobernanza-mapa.md §8·quater
//
// La latencia ya está medida desde el cluster (europe-west1):
//   Lakekeeper/Railway  46 ms conexión · 222 ms total   ← el catálogo de HOY
//   Supabase us-east-1 119 ms conexión                  ← donde vive Index
//   Gravitino in-cluster 1,3 ms conexión · 5,2 ms total ← 40× mejor
//
// Lo que falta para decidir es **el peso de lo que habría que mover**: si Index
// cabe en una migración de una tarde, la opción «mover Index a Europa» está sobre
// la mesa; si pesa, la respuesta es poner sólo el catálogo cerca y aceptar que
// Index se queda lejos — con la consecuencia de que §4·4 NO se cierra.
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/g2-donde-vive-la-base.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main() {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });

  const t0 = Date.now();
  await c.connect();
  console.log(`═══ G·2 · ¿DÓNDE VIVE LA BASE DEL CATÁLOGO? ═══\n`);
  console.log(`conexión desde esta máquina: ${Date.now() - t0} ms\n`);

  // ── El peso ────────────────────────────────────────────────────
  const size = await c.query(`
    select pg_size_pretty(pg_database_size(current_database())) total,
           pg_database_size(current_database()) bytes`);
  const tablas = await c.query(`
    select count(*)::int n from information_schema.tables where table_schema = 'public'`);
  console.log(`Index — tamaño total: ${size.rows[0].total}  ·  ${tablas.rows[0].n} tablas en \`public\``);

  const top = await c.query(`
    select relname, pg_size_pretty(pg_total_relation_size(c.oid)) tam,
           pg_total_relation_size(c.oid) b
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
     order by b desc limit 8`);
  console.log('\nLas 8 tablas más pesadas:');
  for (const r of top.rows) console.log(`   ${String(r.relname).padEnd(34)} ${r.tam}`);

  // ── Lo que NO se puede mover sin más ───────────────────────────
  // Extensiones y objetos que atan la base a su proveedor: son el coste real de
  // una mudanza, no los bytes.
  const ext = await c.query(`select extname from pg_extension order by 1`);
  console.log(`\nExtensiones (${ext.rowCount}): ${ext.rows.map((r) => r.extname).join(' · ')}`);

  const rls = await c.query(`
    select count(*)::int n from pg_policies where schemaname = 'public'`);
  const funcs = await c.query(`
    select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'`);
  const trig = await c.query(`select count(*)::int n from pg_trigger where not tgisinternal`);
  console.log(`Políticas RLS: ${rls.rows[0].n} · funciones: ${funcs.rows[0].n} · triggers: ${trig.rows[0].n}`);

  // ⚠️ Lo que ata a Supabase concretamente: los esquemas propios del proveedor.
  const esquemas = await c.query(`
    select nspname from pg_namespace
     where nspname in ('auth','storage','realtime','vault','graphql','extensions','supabase_functions')
     order by 1`);
  console.log(
    esquemas.rowCount
      ? `⚠️ Esquemas del PROVEEDOR presentes (${esquemas.rowCount}): ${esquemas.rows.map((r) => r.nspname).join(' · ')}`
      : '✅ Sin esquemas propios del proveedor',
  );

  // ── El tráfico: cuántas veces se consulta el catálogo por query ─
  console.log('\n── Lo que multiplica la latencia ──');
  const ds = await c.query(`select count(*)::int n from datasets`);
  console.log(`   ${ds.rows[0].n} datasets · una query de N tablas hace >= N cargas de tabla`);
  console.log('   ⇒ con 5 tablas: 5 × (latencia del catálogo + sus viajes a SU base)');

  await c.end();
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
