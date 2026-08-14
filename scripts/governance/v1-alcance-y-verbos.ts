#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ V·1 · ¿SE PUEDE DECIR YA «ESTE USUARIO ESCRIBE EN ESTA TABLA»?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/v1-alcance-y-verbos.ts
//
// V·0 encontró lo que los docs no cuentan: `principal_grants` tiene **`securable_kind`**
// y **`securable_id`**. O sea que el alcance por OBJETO existe en el esquema.
//
// Y eso es exactamente la condición de retirada de la lista de verbos
// (`escrituras-sustrato-debilidades.md` §3):
//
//   «`DML_VERBS_PERMITIDOS` existe PORQUE no hay grants de usuario. No pudiendo autorizar
//    “este usuario puede borrar de esta tabla”, se prohíbe el verbo para todo el mundo.»
//
// Pero que la COLUMNA exista no es que se USE. Un esquema capaz con datos que no lo
// ejercen sigue siendo una retícula de workspace disfrazada de retícula de objeto.
//
// ── LAS PREGUNTAS ───────────────────────────────────────────────────────────
//   ①  ¿Qué `securable_kind` hay REALMENTE, y con cuántos grants cada uno?
//   ②  ⭐⭐ ¿Hay algún grant de un sujeto HUMANO sobre un objeto concreto?
//   ③  ⭐ ¿Quién tiene hoy `TABLE_WRITE_DATA`, y con qué alcance?
//   ④  `principal_grants` vs `privilege_grants`: ¿cuál es la tabla y cuál la vista?
//   ⑤  El vocabulario de política que la retícula YA conoce (`POLICY_*`)
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql: string, p: unknown[] = []): Promise<any[]> => {
    try { return (await c.query(sql, p as never[])).rows; } catch (e) {
      console.log(`      ⚠️ ${(e as Error).message.slice(0, 140)}`); return [];
    }
  };

  console.log('\n⭐⭐⭐ V·1 · ¿se puede decir ya «este usuario escribe en ESTA tabla»?\n');

  // ── ④ qué es cada cosa ──────────────────────────────────────────────────────
  console.log('── ④ `principal_grants` vs `privilege_grants`');
  const clases = await q(`
    select c.relname as nombre,
           case c.relkind when 'r' then 'TABLA' when 'v' then 'vista' when 'm' then 'vista materializada' else c.relkind::text end as tipo
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname='public' and c.relname in ('principal_grants','privilege_grants','principal_roles','principal_role_members','catalog_roles')
    order by c.relname`);
  for (const r of clases) console.log(`   ${String(r.nombre).padEnd(26)} ${r.tipo}`);

  // ── ① el alcance realmente usado ────────────────────────────────────────────
  console.log('\n── ① ⭐ los `securable_kind` que existen DE VERDAD');
  const kinds = await q(`
    select securable_kind, count(*)::int as n, count(distinct securable_id)::int as objetos
    from principal_grants group by securable_kind order by n desc`);
  for (const r of kinds) {
    console.log(`   ${String(r.securable_kind ?? '(null)').padEnd(18)} ${String(r.n).padStart(5)} grants · ${r.objetos} objetos distintos`);
  }

  // ── ② ¿alguno sobre un objeto concreto, y de un humano? ─────────────────────
  console.log('\n── ② ⭐⭐ ¿grants de un sujeto HUMANO sobre un OBJETO concreto?');
  const porKind = await q(`
    select principal_kind, securable_kind, count(*)::int as n,
           count(distinct principal_id)::int as sujetos
    from principal_grants group by principal_kind, securable_kind order by principal_kind, n desc`);
  for (const r of porKind) {
    console.log(`   ${String(r.principal_kind).padEnd(12)} sobre ${String(r.securable_kind ?? '(null)').padEnd(16)} ${String(r.n).padStart(5)} grants · ${r.sujetos} sujetos`);
  }

  // ── ③ quién escribe hoy ─────────────────────────────────────────────────────
  console.log('\n── ③ ⭐ `TABLE_WRITE_DATA`: quién y sobre qué');
  const w = await q(`
    select principal_kind, principal_role, catalog_role, securable_kind,
           count(*)::int as n, count(distinct principal_id)::int as sujetos
    from principal_grants where privilege = 'TABLE_WRITE_DATA'
    group by principal_kind, principal_role, catalog_role, securable_kind
    order by n desc`);
  for (const r of w) {
    console.log(`   ${String(r.principal_kind).padEnd(10)} ${String(r.principal_role ?? '—').padEnd(14)} ` +
      `${String(r.catalog_role ?? '—').padEnd(16)} sobre ${String(r.securable_kind ?? '(null)').padEnd(12)} ${String(r.n).padStart(4)} · ${r.sujetos} sujetos`);
  }

  // ── ⑤ el vocabulario de política que la retícula ya conoce ──────────────────
  console.log('\n── ⑤ el vocabulario de POLÍTICA que la retícula ya trae');
  const pol = await q(`
    select privilege, count(*)::int as n, count(distinct principal_id)::int as sujetos
    from principal_grants where privilege like 'POLICY%' group by privilege order by privilege`);
  for (const r of pol) console.log(`   ${String(r.privilege).padEnd(26)} ${String(r.n).padStart(4)} grants · ${r.sujetos} sujetos`);

  // ── el veredicto ────────────────────────────────────────────────────────────
  const porObjeto = kinds.find((k) => /table|dataset/i.test(String(k.securable_kind ?? '')));
  const humanoObjeto = porKind.find((r) => String(r.principal_kind) === 'user' && /table|dataset/i.test(String(r.securable_kind ?? '')));

  console.log('\n── VEREDICTO · la condición de retirada de `DML_VERBS_PERMITIDOS`');
  if (humanoObjeto) {
    console.log(`\n⭐⭐⭐ SE CUMPLE: hay ${humanoObjeto.n} grants de usuario sobre objeto concreto.`);
    console.log('   «este usuario escribe en ESTA tabla» es expresable HOY ⇒ la lista de verbos');
    console.log('   ya no sustituye a nada: es una prohibición global sobre una retícula que');
    console.log('   sabe decidir por objeto.\n');
  } else if (porObjeto) {
    console.log(`\n🟡 A MEDIAS: el esquema soporta alcance por objeto (${porObjeto.securable_kind}), pero`);
    console.log('   NINGÚN grant de usuario lo usa todavía — todos son heredados del workspace.');
    console.log('   ⇒ La retícula PUEDE expresarlo; hoy no lo EJERCE. Retirar la lista de verbos');
    console.log('   sin poblar ese alcance dejaría el permiso en manos de la herencia, que es');
    console.log('   más ancha que «esta tabla».\n');
  } else {
    console.log('\n⛔ NO se cumple: todos los grants son de alcance amplio. La lista de verbos');
    console.log('   sigue siendo el único freno y su motivo original sigue vigente.\n');
  }

  await c.end();
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
