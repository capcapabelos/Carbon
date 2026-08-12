#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/warehouse/g2b-index-catalog-real.ts
//
// ⭐ G·2·b — **QUÉ ES INDEX CATALOG, DE VERDAD.**
//
// ── LA CORRECCIÓN QUE ESTE SCRIPT EXISTE PARA HACER ────────────────
// El censo anterior (`g2-donde-vive-la-base.ts`) midió
// `pg_database_size(current_database())` y llamó a eso «Index»: 541 MB.
// **Es falso.** Eso es el proyecto de Supabase ENTERO — producto
// (`brain_embeddings`, `chat_sessions`), legacy (`objects`) y los esquemas del
// propio proveedor. Index Catalog no es una base de datos: **es un conjunto
// concreto de tablas** — el plano de control del Warehouse.
//
// Medir el continente y llamarlo contenido es la misma clase de error que
// «comparar folletos»: el número sale, y no mide lo que dice medir.
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/g2b-index-catalog-real.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

/** Los cinco pilares de Index Catalog, por lo que gobiernan. */
const PILARES: Record<string, readonly string[]> = {
  'Taxonomía (qué existe)': ['catalogs', 'schemas', 'datasets', 'tenant_warehouses'],
  'Retícula (quién puede)': [
    'principal_roles', 'principal_role_members', 'catalog_roles',
    'catalog_role_bindings', 'privilege_grants',
  ],
  'Ledger (qué se escribió)': ['dataset_transactions', 'iceberg_sync_log', 'dataset_schema_versions'],
  'Uso (quién tocó qué)': ['access_events'],
  'Política (bajo qué regla)': ['policies', 'policy_attachments'],
};

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main() {
  const c = new Client({ connectionString: conn!, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('═══ G·2·b · INDEX CATALOG — LO QUE ES, NO LA BASE QUE LO ALOJA ═══\n');

  let totalBytes = 0, totalFilas = 0, presentes = 0;

  for (const [pilar, tablas] of Object.entries(PILARES)) {
    console.log(`── ${pilar}`);
    for (const t of tablas) {
      // Las particionadas (`access_events_2026_08`) se agregan por prefijo.
      const r = await c.query(
        `select coalesce(sum(pg_total_relation_size(cl.oid)),0)::bigint b, count(*)::int n
           from pg_class cl join pg_namespace ns on ns.oid = cl.relnamespace
          where ns.nspname='public' and cl.relkind in ('r','p') and (cl.relname = $1 or cl.relname like $1 || '\\_%')`,
        [t],
      );
      const bytes = Number(r.rows[0].b);
      if (r.rows[0].n === 0) { console.log(`   ${t.padEnd(26)} —  (no existe)`); continue; }
      presentes++;
      let filas = 0;
      try { filas = Number((await c.query(`select count(*)::bigint n from public.${t}`)).rows[0].n); } catch { /* particionada padre */ }
      totalBytes += bytes; totalFilas += filas;
      console.log(`   ${t.padEnd(26)} ${(bytes / 1024).toFixed(0).padStart(7)} KB · ${String(filas).padStart(7)} filas`);
    }
  }

  const dbBytes = Number((await c.query(`select pg_database_size(current_database()) b`)).rows[0].b);

  console.log('\n══════════════════════════════════════════════════');
  console.log(`INDEX CATALOG  ....... ${(totalBytes / 1024 / 1024).toFixed(1)} MB · ${totalFilas} filas · ${presentes} tablas`);
  console.log(`la BASE que lo aloja . ${(dbBytes / 1024 / 1024).toFixed(0)} MB`);
  console.log(`⇒ Index Catalog es el ${((totalBytes / dbBytes) * 100).toFixed(2)} % de la base donde vive.`);
  console.log('══════════════════════════════════════════════════');
  console.log('\n⇒ Mover Index Catalog NO es mover Supabase. Son cosas de escala distinta,');
  console.log('  y confundirlas hacía parecer imposible lo que es barato.');

  await c.end();
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
