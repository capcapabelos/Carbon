#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ G·3 · ¿QUÉ ES EXACTAMENTE LO DEL `writer` ATADO A TRES ROLES?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g3-acoplamiento-de-roles.ts
//
// No es un cuello de botella de rendimiento: es **acoplamiento de concesión**. En el
// modelo de Polaris —que es el nuestro— los privilegios cuelgan de un `catalog_role`, y un
// `catalog_role` puede estar atado a VARIOS `principal_roles` (relación muchos-a-muchos,
// por diseño). Consecuencia:
//
//   conceder un privilegio a un principal_role
//     = escribirlo en su catalog_role
//     = concedérselo a TODOS los principal_roles que compartan ese catalog_role
//
// ⇒ La pregunta que esto contesta no es «¿está mal?» sino **«¿a cuántos alcanzaría de más
// cada concesión, y a quiénes?»** — porque de eso depende si el aplicador del `GRANT`
// necesita un catalog_role dedicado o puede escribir en el que ya hay.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⭐⭐ G·3 · acoplamiento de concesión entre roles\n');

  // ① Cada catalog_role, con cuántos principal_roles lo comparten y a cuánta gente alcanza.
  const { rows } = await c.query(
    `select cr.name as catalog_role,
            count(distinct b.principal_role_id)::int as principal_roles,
            string_agg(distinct pr.name, ', ' order by pr.name) as quienes,
            (select count(*)::int from privilege_grants g where g.catalog_role_id = cr.id) as privilegios,
            (select count(distinct m.principal_id)::int
               from catalog_role_bindings b2
               join principal_role_members m on m.principal_role_id = b2.principal_role_id
              where b2.catalog_role_id = cr.id and m.principal_kind = 'user') as personas
       from catalog_roles cr
       left join catalog_role_bindings b on b.catalog_role_id = cr.id
       left join principal_roles pr on pr.id = b.principal_role_id
      where cr.workspace_id = $1
      group by cr.id, cr.name order by 2 desc, cr.name`, [WS]);

  console.log('── ① cada catalog_role: con quién se comparte y a quién alcanza');
  for (const r of rows) {
    const marca = r.principal_roles > 1 ? '⚠️ COMPARTIDO' : '  exclusivo  ';
    console.log(`   ${marca} ${String(r.catalog_role).padEnd(22)} roles=${r.principal_roles} · privilegios=${r.privilegios} · personas=${r.personas}`);
    if (r.principal_roles > 1) console.log(`                 ↳ ${r.quienes}`);
  }

  // ② El daño concreto: si se concediera algo a CADA principal_role, ¿a cuántos OTROS
  //    alcanzaría de rebote?
  const { rows: danio } = await c.query(
    `select pr.name as principal_role,
            string_agg(distinct otros.name, ', ' order by otros.name) as arrastraria
       from principal_roles pr
       join catalog_role_bindings b on b.principal_role_id = pr.id
       join catalog_role_bindings b2 on b2.catalog_role_id = b.catalog_role_id
       join principal_roles otros on otros.id = b2.principal_role_id and otros.id <> pr.id
      where pr.workspace_id = $1
      group by pr.name order by pr.name`, [WS]);

  console.log('\n── ② ⭐ si concedieras algo a este rol, se lo llevarían TAMBIÉN:');
  if (!danio.length) console.log('   (ninguno — no habría arrastre)');
  for (const d of danio) console.log(`   · ${String(d.principal_role).padEnd(20)} → ${d.arrastraria}`);

  // ③ ¿Y cuántos principal_roles tienen ya un catalog_role para ellos solos?
  const exclusivos = rows.filter((r) => r.principal_roles === 1).length;
  console.log(`\n── ③ catalog_roles exclusivos (donde SÍ se podría escribir sin arrastre): ${exclusivos} de ${rows.length}`);

  await c.end();

  console.log('\n── LO QUE DECIDE');
  console.log('   · Si ② sale vacío, el aplicador puede escribir en el catalog_role existente.');
  console.log('   · Si ② tiene filas, cada `GRANT … TO X` concedería de más — y el aplicador');
  console.log('     necesita crear un catalog_role DEDICADO para los grants explícitos.');
  console.log('   ⚠️ No es un cuello de botella: es ACOPLAMIENTO. El coste no es lentitud,');
  console.log('      es conceder a quien no querías, y en silencio.\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
