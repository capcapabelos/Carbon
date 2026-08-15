#!/usr/bin/env tsx
// ⭐⭐⭐ G·5·1 · Aplica `20261281_ownership.sql` y lo VERIFICA contra la base.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g5-1-aplicar-ownership.ts          # dice qué haría
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g5-1-aplicar-ownership.ts --apply
//
// Dos cosas, y la primera es un BLOQUEANTE que no se veía:
//   ① el CHECK de `privilege_grants.privilege` **rechaza `OWNERSHIP`** — el patrón de
//     C3 exige prefijo de securable. Sin ampliarlo, TypeScript compila, `assertGrantable`
//     aprueba, la API contesta 201 y Postgres tira un 23514.
//   ② `OWNERSHIP` pasa a ser EXCLUSIVO por índice único parcial: un securable, un dueño.
//
// ⚠️ No toca ni una fila: cambia qué se admite, no lo que hay.
//
// 🪤 Y comprueba lo que un `CREATE INDEX` no dice: que el índice **de verdad rechaza**
//    el segundo dueño. Un DDL que se ejecuta sin error no prueba que impida nada —
//    es la misma trampa que el gate de concurrencia que aprobaba sin conflicto.

import { Client } from 'pg';
import { readFileSync } from 'node:fs';

const APLICAR = process.argv.includes('--apply');
const RUTA = 'supabase/migrations/20261281_ownership.sql';
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const leerCheck = async (): Promise<string> => {
    const r = await c.query(`
      select pg_get_constraintdef(oid) as def from pg_constraint
       where conrelid = 'privilege_grants'::regclass
         and conname  = 'privilege_grants_privilege_check'`);
    return String(r.rows[0]?.def ?? '(no existe)');
  };
  const hayIndice = async (): Promise<boolean> => {
    const r = await c.query(`
      select 1 from pg_indexes
       where schemaname='public' and indexname='uq_privilege_grants_ownership'`);
    return r.rows.length > 0;
  };

  console.log('\n⭐⭐⭐ G·5·1 · la PROPIEDAD, aplicada\n');
  const checkAntes = await leerCheck();
  const idxAntes = await hayIndice();
  console.log(`   ① CHECK admite OWNERSHIP : ${checkAntes.includes('OWNERSHIP') ? '✅ sí' : '⛔ NO'}`);
  console.log(`      ${checkAntes}`);
  console.log(`   ② índice de exclusividad : ${idxAntes ? '✅ sí' : '⛔ no'}`);

  if (checkAntes.includes('OWNERSHIP') && idxAntes) {
    console.log('\n   nada que hacer.\n');
    await c.end();
    return;
  }
  if (!APLICAR) {
    console.log(`\n   (dry-run) con \`--apply\` se ejecutaría ${RUTA}\n`);
    await c.end();
    return;
  }

  await c.query('begin');
  try {
    await c.query(readFileSync(RUTA, 'utf8'));
    await c.query('commit');
    console.log('\n   ✅ aplicada');
  } catch (e) {
    await c.query('rollback');
    throw e;
  }

  // ── La verificación, LEYENDO la base ─────────────────────────────
  const checkDespues = await leerCheck();
  const idxDespues = await hayIndice();
  console.log(`   ${checkDespues.includes('OWNERSHIP') ? '✅' : '⛔'} el CHECK ahora admite OWNERSHIP`);
  console.log(`   ${idxDespues ? '✅' : '⛔'} el índice de exclusividad existe`);

  // ── 🪤 Y la parte que un DDL sin error NO demuestra: que IMPIDE ───
  // Se prueba dentro de una transacción que se deshace siempre. Sin esto, «el
  // índice existe» es una declaración; con esto, es un hecho.
  const ws = await c.query(`select workspace_id, catalog_role_id, securable_kind, securable_id
                              from privilege_grants limit 1`);
  if (ws.rows.length === 0) {
    console.log('   ⚠️ sin filas de referencia: no se puede probar el rechazo del 2º dueño');
  } else {
    const f = ws.rows[0] as Record<string, string>;
    // Hace falta un SEGUNDO catalog_role del mismo workspace: con el mismo rol la
    // clave primaria ya rechazaría, y estaríamos probando la PK, no el índice.
    const otro = await c.query(
      `select id from catalog_roles where workspace_id = $1 and id <> $2 limit 1`,
      [f.workspace_id, f.catalog_role_id],
    );
    if (otro.rows.length === 0) {
      console.log('   ⚠️ no hay un 2º catalog_role: el rechazo se probaría contra la PK, no contra el índice');
    } else {
      await c.query('begin');
      try {
        await c.query(
          `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
           values ($1,'OWNERSHIP',$2,$3,$4)`,
          [f.catalog_role_id, f.securable_kind, f.securable_id, f.workspace_id],
        );
        let rechazado = false;
        try {
          await c.query(
            `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
             values ($1,'OWNERSHIP',$2,$3,$4)`,
            [(otro.rows[0] as { id: string }).id, f.securable_kind, f.securable_id, f.workspace_id],
          );
        } catch (e) {
          rechazado = String((e as Error).message).includes('uq_privilege_grants_ownership');
        }
        console.log(`   ${rechazado ? '✅' : '⛔'} el 2º dueño del mismo securable es RECHAZADO por el índice`);
      } finally {
        await c.query('rollback');   // ⚠️ siempre: esta prueba no deja rastro
      }
    }
  }

  await c.end();
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
