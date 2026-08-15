#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ G·5·0 · ¿QUÉ HAY HOY PARA SOSTENER UN DUEÑO?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g5-0-fuente-del-dueno.ts
//
// El handoff del 08-15 dejó OWNERSHIP como ① del orden acordado, y dejó escrito que
// lo PRIMERO es medir qué hay antes de elegir forma (columna · fila de grants · las dos).
//
// ── POR QUÉ NO BASTA CON `g0-fuente-del-ambito-objeto.ts` ───────────────────
// Aquél clasifica `datasets.created_by` por FORMA UUID: «uuid ⇒ ¿humano?, texto ⇒ servicio».
// Pero los sujetos de Clerk son `user_2ab…` — TEXTO. ⇒ el 08-15 devolvió «128 servicios»
// y eso es una conclusión FABRICADA POR LA REGEX, no un hecho del dato.
// ⭐ Una sonda que clasifica por la forma en vez de por el prefijo del emisor miente en la
//    dirección más cara: hace parecer que no hay ningún humano a quien nombrar dueño.
//
// ⇒ Aquí se cuenta por VALOR, y se enseñan los valores distintos.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const q = async (titulo: string, sql: string): Promise<void> => {
    try {
      const r = await c.query(sql);
      console.log(`\n── ${titulo}`);
      if (r.rows.length === 0) console.log('   (vacío)');
      for (const f of r.rows.slice(0, 20)) console.log(`   ${JSON.stringify(f)}`);
      if (r.rows.length > 20) console.log(`   … y ${r.rows.length - 20} más`);
    } catch (e) {
      console.log(`\n── ${titulo}\n   ⛔ ${(e as Error).message.slice(0, 140)}`);
    }
  };

  console.log('\n⭐⭐⭐ G·5·0 · ¿qué fuente hay para el DUEÑO?');

  // ① El desmentido: contar por PREFIJO DEL EMISOR, no por forma.
  await q('① ⭐ `datasets.created_by` por EMISOR (no por forma uuid)',
    `select case when created_by is null then '(null)'
                 when created_by like 'user_%' then 'clerk user_ (PERSONA)'
                 when created_by ~ '^[0-9a-f-]{36}$' then 'uuid'
                 else 'otro' end as emisor,
            count(*)::int as n
     from datasets group by 1 order by 2 desc`);

  await q('② los valores DISTINTOS que hay ahí dentro',
    `select created_by, count(*)::int as n from datasets group by 1 order by 2 desc limit 20`);

  // ③ Las DOS tablas de grants: g0 lee `principal_grants`, g2 lee `privilege_grants`.
  //    Si dan números distintos, una de las dos no es la que aplica.
  await q('③ ⭐ las DOS tablas de grants, lado a lado',
    `select 'principal_grants' as tabla, securable_kind, count(*)::int as n
       from principal_grants group by 1,2
     union all
     select 'privilege_grants', securable_kind, count(*)::int
       from privilege_grants group by 1,2
     order by 1, 3 desc`);

  await q('④ forma de `principal_grants`',
    `select column_name, data_type, is_nullable from information_schema.columns
     where table_name='principal_grants' order by ordinal_position`);

  await q('⑤ forma de `privilege_grants`',
    `select column_name, data_type, is_nullable from information_schema.columns
     where table_name='privilege_grants' order by ordinal_position`);

  await q('⑥ ¿qué tablas del plano de permisos existen ya?',
    `select table_name from information_schema.tables
     where table_schema='public'
       and (table_name ilike '%role%' or table_name ilike '%grant%'
            or table_name ilike '%privilege%' or table_name ilike '%principal%'
            or table_name ilike '%owner%')
     order by 1`);

  await q('⑦ ¿el privilegio OWNERSHIP existe en el vocabulario?',
    `select * from privileges where name ilike '%owner%' limit 10`);

  await q('⑧ `object_tags` — la alternativa: gobernar por etiqueta',
    `select column_name, data_type from information_schema.columns
     where table_name='object_tags' order by ordinal_position`);

  await c.end();

  console.log('\n── LO QUE DECIDE');
  console.log('   Si ① encuentra PERSONAS, `created_by` sí tiene sujetos humanos dentro —');
  console.log('   pero «quién lo tecleó» sigue sin ser «quién manda»: sirve de SEMILLA, no de fuente.');
  console.log('   Si ③ discrepa, hay que decir cuál de las dos tablas es la que APLICA.');
  console.log('   Si ⑦ está vacío, OWNERSHIP es vocabulario nuevo ⇒ migración, no INSERT.\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
