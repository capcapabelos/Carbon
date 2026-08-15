#!/usr/bin/env tsx
// ⭐⭐ K·5·b · LOS SUJETOS FANTASMA — filas de `workspace_members` que Clerk ya no conoce
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/k5b-fantasmas.ts
//
// K·5 encontró que **7 de 12** miembros no existen en Clerk. No es una curiosidad: de
// esa tabla se DERIVAN los grants de usuario (`membership-grants.ts`), y `USER_AUTHZ`
// está en `enforce`. Un sujeto que ya no existe con grants vivos es un permiso que no
// tiene dueño y al que nadie va a retirar.
//
// ⚠️ Sólo LEE. Este script no borra: decidir si esas filas se retiran o se conservan es
// una decisión de producto (¿se fueron? ¿los borró alguien por error?), y borrar grants
// por iniciativa de un censo es cómo se apaga un permiso que hacía falta.

import { Client } from 'pg';
import { getUsersByIds } from '@/lib/clerk/backend-api';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const { rows: miembros } = await c.query<{ user_id: string; role: string; workspace_id: string }>(
    `select user_id, role, workspace_id from workspace_members where user_id like 'user_%'`);

  const vivos = new Set((await getUsersByIds(miembros.map((m) => m.user_id))).map((u) => u.id));
  const fantasmas = miembros.filter((m) => !vivos.has(m.user_id));

  console.log(`\n⭐⭐ K·5·b · sujetos fantasma\n`);
  console.log(`── filas de workspace_members : ${miembros.length}`);
  console.log(`── que Clerk conoce           : ${vivos.size}`);
  console.log(`── ⛔ FANTASMAS               : ${fantasmas.length}`);

  if (fantasmas.length === 0) { await c.end(); console.log(''); return; }

  for (const f of fantasmas) console.log(`   · ${f.user_id}  [${f.role}]`);

  // ⭐ Lo que de verdad importa: cuántos PERMISOS vivos cuelgan de ellos.
  const ids = fantasmas.map((f) => f.user_id);
  const { rows: prm } = await c.query<{ n: string }>(
    `select count(*)::int as n from principal_role_members
      where principal_kind = 'user' and principal_id = any($1)`, [ids]);
  const { rows: pg } = await c.query<{ n: string }>(
    `select count(*)::int as n from principal_grants
      where principal_kind = 'user' and principal_id = any($1)`, [ids]);

  console.log(`\n── membresías de rol derivadas de fantasmas : ${prm[0]!.n}`);
  console.log(`── GRANTS vivos que resuelven a un fantasma : ${pg[0]!.n}`);

  await c.end();
  console.log(
    `\n   ⚠️ Con USER_AUTHZ=enforce, esos grants están VIVOS. Nadie los va a retirar,\n` +
    `      porque la persona que los justificaba ya no está para que se le retiren.\n`);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
