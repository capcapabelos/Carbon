#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ G·2 · ¿CUÁNTO DEL PLANO DE PERMISOS ESTÁ DE VERDAD CONSTRUIDO?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g2-madurez-del-plano.ts
//
// Tres sospechas del owner, contestadas con números en vez de con opinión:
//   ①  «el paradigma de privilegios está a medio construir, los verbos son escasos»
//   ②  «el paradigma de roles no es maduro, por lo menos del lado del CLIENTE»
//   ③  y de paso: ¿sobre qué securables se concede algo hoy?
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { PRIVILEGES } from '@/lib/governance/privilege';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const todos = Object.keys(PRIVILEGES);
  const { rows: usados } = await c.query(
    `select distinct privilege from privilege_grants order by privilege`);
  const enUso = new Set(usados.map((r) => r.privilege as string));

  console.log('\n⭐⭐ G·2 · madurez del plano de permisos\n');
  console.log(`── ① privilegios: ${enUso.size} EN USO de ${todos.length} definidos`);
  console.log(`   en uso : ${[...enUso].join(', ')}`);
  const sinUsar = todos.filter((p) => !enUso.has(p));
  console.log(`   sin estrenar (${sinUsar.length}): ${sinUsar.join(', ')}`);

  // ② roles: cuáles son de SERVICIO y cuáles podría tener un cliente.
  const { rows: roles } = await c.query(
    `select pr.name,
            count(distinct m.principal_id) filter (where m.principal_kind = 'user')::int as personas,
            count(distinct m.principal_id) filter (where m.principal_kind <> 'user')::int as servicios
       from principal_roles pr
       left join principal_role_members m on m.principal_role_id = pr.id
      where pr.workspace_id = $1
      group by pr.name order by pr.name`, [WS]);
  console.log(`\n── ② los ${roles.length} principal_roles, y quién está dentro`);
  for (const r of roles) {
    console.log(`   · ${String(r.name).padEnd(22)} personas=${r.personas}  servicios=${r.servicios}`);
  }

  // ③ el ámbito real de lo concedido.
  const { rows: ambitos } = await c.query(
    `select securable_kind, count(*)::int as n from privilege_grants group by 1 order by 2 desc`);
  console.log(`\n── ③ sobre qué securables se concede hoy`);
  for (const a of ambitos) console.log(`   · ${a.securable_kind}: ${a.n}`);

  // ④ ¿hay roles de NEGOCIO? (los que un cliente escribiría en un GRANT)
  const tecnicos = /^(sql-editor|etl-engines|query-engines|warehouse-writer|catalog-profilers|operators|maintenance|tenant-|lakekeeper|trino)/i;
  const negocio = roles.filter((r) => !tecnicos.test(String(r.name)) && !/^ws-/.test(String(r.name)));
  console.log(`\n── ④ ⭐ roles de NEGOCIO (los que iría en un \`GRANT … TO\`): ${negocio.length}`);
  console.log(`   ${negocio.map((r) => r.name).join(', ') || '(ninguno — sólo hay roles técnicos y los ws-*)'}`);

  await c.end();

  console.log('\n── LO QUE ESTO DICE');
  console.log('   · Si casi todos los privilegios están sin estrenar, el vocabulario existe');
  console.log('     y el USO no: no es que falten verbos, es que nadie los ha concedido.');
  console.log('   · Si no hay roles de negocio, un `GRANT … TO `data-consumers`` no tiene');
  console.log('     hoy a quién nombrar: hay que poder CREARLOS antes de conceder.\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
