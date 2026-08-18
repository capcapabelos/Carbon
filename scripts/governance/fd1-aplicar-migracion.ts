#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// FD·1 · Aplicar `20261291_foreign_databases.sql` al control-plane.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/fd1-aplicar-migracion.ts        # plan
//   npx dotenv -e .env.local -- npx tsx scripts/governance/fd1-aplicar-migracion.ts --apply
//
// ⚠️ El control-plane **no tiene migration tracker** (deuda conocida), así que esto es el
// runner: lee el fichero y lo ejecuta en UNA transacción. Si algo falla, no queda nada a
// medias — que en una migración que toca cuatro sitios distintos es la diferencia entre
// reintentar y desenredar.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const FICHERO = 'supabase/migrations/20261291_foreign_databases.sql';

async function main(): Promise<void> {
  const aplicar = process.argv.includes('--apply');
  const sql = readFileSync(resolve(process.cwd(), FICHERO), 'utf8');
  const c = new Client({
    connectionString: (process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER)!,
    ssl: { rejectUnauthorized: false },
    statement_timeout: 300_000,
  });
  await c.connect();

  // El estado ANTES, para poder decir qué cambió y no sólo que «fue bien».
  const antes = await c.query<{ existe: boolean }>(
    `select exists(select 1 from information_schema.tables
       where table_schema='public' and table_name='foreign_databases') as existe`);
  console.log(`\n── ${FICHERO}`);
  console.log(`   la tabla ${antes.rows[0]!.existe ? 'YA EXISTE' : 'no existe todavía'}`);

  if (!aplicar) {
    console.log('\n   (plan · sin escribir — añade `--apply`)\n');
    await c.end();
    return;
  }

  try {
    await c.query('BEGIN');
    await c.query(sql);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.error(`\n⛔ NO se aplicó nada (rollback): ${(e as Error).message}\n`);
    process.exit(1);
  }

  // La comprobación es del ESTADO, no de que la sentencia no diera error: los cuatro
  // eslabones se verifican uno a uno porque el fallo de C·1 fue justo que faltaban.
  const { rows: t } = await c.query(
    `select exists(select 1 from information_schema.tables
       where table_schema='public' and table_name='foreign_databases') as tabla`);
  const { rows: ck } = await c.query<{ conname: string; def: string }>(
    `select conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conname in ('privilege_grants_privilege_check',
                        'privilege_grants_securable_kind_check',
                        'access_events_securable_kind_check',
                        'foreign_databases_nombre_no_reservado',
                        'connections_id_workspace_key')`);

  console.log(`\n   ✅ tabla foreign_databases: ${t[0]!.tabla}`);
  // ⚠️ Cada constraint se comprueba por LO QUE TIENE QUE DECIR, no todas contra el mismo
  // patrón: la primera versión buscaba «foreign_database» en las cinco definiciones y
  // marcaba en rojo la del nombre reservado —que dice `lower(name) NOT IN (…)` y no tiene
  // por qué mencionarlo—. Un verificador que falla sobre algo correcto es peor que no
  // tenerlo: manda a arreglar lo que ya está bien.
  const ESPERA: Record<string, RegExp> = {
    privilege_grants_privilege_check: /FOREIGN_DATABASE/,
    privilege_grants_securable_kind_check: /foreign_database/,
    access_events_securable_kind_check: /foreign_database/,
    foreign_databases_nombre_no_reservado: /main/,
    connections_id_workspace_key: /UNIQUE/,
  };
  // Las particiones heredan la constraint, así que `access_events_…` aparece N veces.
  const vistas = new Set<string>();
  for (const r of ck) {
    if (vistas.has(r.conname)) continue;
    vistas.add(r.conname);
    const ok = ESPERA[r.conname]?.test(r.def) ?? false;
    console.log(`   ${ok ? '✅' : '⛔'} ${r.conname}`);
  }
  // El trigger, que es el eslabón que C·1 descubrió tarde.
  const { rows: fn } = await c.query<{ ok: boolean }>(
    `select prosrc like '%foreign_databases%' as ok from pg_proc where proname = 'privilege_grant_stamp'`);
  console.log(`   ${fn[0]?.ok ? '✅' : '⛔'} privilege_grant_stamp conoce el securable nuevo\n`);

  await c.end();
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
