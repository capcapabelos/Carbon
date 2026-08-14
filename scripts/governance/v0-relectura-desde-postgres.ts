#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ V·0 · LA RELECTURA — reconstruida DESDE POSTGRES, no desde los docs
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/v0-relectura-desde-postgres.ts
//
// `escrituras-sustrato-debilidades.md` §3 dejó el diagnóstico y su condición de retirada:
//
//   «`DML_VERBS_PERMITIDOS` existe PORQUE no hay grants de usuario. No pudiendo autorizar
//    “este usuario puede borrar de esta tabla”, se prohíbe el verbo para todo el mundo.»
//   «La lista de verbos se retira cuando la retícula funciona para usuarios.»
//
// Los docs dicen que esa condición ya se cumple (F·2·0, `USER_AUTHZ=enforce`). **Esto no
// se cree: se mide contra la base**, que es la única que sabe qué hay hoy. Regla de la
// casa: un doc describe lo que era verdad el día que se escribió.
//
// ── LAS CINCO PREGUNTAS ─────────────────────────────────────────────────────
//   ①  ¿Qué piezas de la malla EXISTEN en el esquema? (tablas y filas)
//   ②  ⭐ ¿Qué PRIVILEGIOS distintos hay concedidos, y a cuántos sujetos humanos?
//   ③  ⭐⭐ ¿Se puede expresar hoy «este usuario escribe en ESTA tabla»? — es decir,
//       ¿hay grants de usuario con alcance de OBJETO, o sólo de workspace?
//   ④  ¿Existe ya modelo de POLÍTICAS (`policies`) y con qué vocabulario?
//   ⑤  ¿Y ETIQUETAS, que es el sustantivo sobre el que se escribe política madura?
//
// ⚠️ Sólo LEE. No imprime credenciales.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const q = async (sql: string, params: unknown[] = []): Promise<any[]> => {
    try { return (await c.query(sql, params as never[])).rows; } catch (e) {
      console.log(`      ⚠️ ${(e as Error).message.slice(0, 120)}`);
      return [];
    }
  };

  console.log('\n⭐⭐⭐ V·0 · la malla, reconstruida desde Postgres\n');

  // ── ① las piezas que existen ────────────────────────────────────────────────
  console.log('── ① las piezas de la malla que EXISTEN');
  const tablas = await q(`
    select c.relname as tabla, coalesce(s.n_live_tup, 0) as filas
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_stat_user_tables s on s.relid = c.oid
    where n.nspname = 'public' and c.relkind = 'r'
      and (c.relname like 'principal%' or c.relname like '%role%' or c.relname like '%grant%'
        or c.relname like 'polic%' or c.relname like '%tag%' or c.relname like '%privile%'
        or c.relname like '%mask%' or c.relname like '%filter%' or c.relname like '%classif%')
    order by c.relname`);
  for (const t of tablas) console.log(`   ${String(t.tabla).padEnd(34)} ~${t.filas} filas`);
  if (!tablas.length) console.log('   (ninguna)');

  // ── ② los privilegios concedidos ────────────────────────────────────────────
  console.log('\n── ② ⭐ los PRIVILEGIOS concedidos, por tipo de sujeto');
  const porPriv = await q(`
    select g.privilege, p.principal_kind, count(*)::int as n,
           count(distinct p.id)::int as sujetos
    from principal_grants g
    join principals p on p.id = g.principal_id
    group by g.privilege, p.principal_kind
    order by g.privilege, p.principal_kind`);
  if (porPriv.length) {
    for (const r of porPriv) {
      console.log(`   ${String(r.privilege).padEnd(26)} ${String(r.principal_kind).padEnd(10)} ${String(r.n).padStart(5)} grants · ${r.sujetos} sujetos`);
    }
  } else {
    // El esquema puede no tener `principals`: se cae a la forma plana.
    const plano = await q(`select privilege, count(*)::int as n from principal_grants group by privilege order by privilege`);
    for (const r of plano) console.log(`   ${String(r.privilege).padEnd(26)} ${String(r.n).padStart(5)} grants`);
    if (!plano.length) console.log('   (sin `principal_grants` legible)');
  }

  // ── ③ ⭐⭐ el ALCANCE: ¿objeto o workspace? ──────────────────────────────────
  //
  // Es LA pregunta. Autorizar «este usuario borra de ESTA tabla» exige un grant cuyo
  // alcance sea el OBJETO. Si todos los grants son de workspace, la lista de verbos
  // sigue siendo el único freno y su condición de retirada NO se cumple todavía.
  console.log('\n── ③ ⭐⭐ el ALCANCE de los grants (¿se puede decir «ESTA tabla»?)');
  const cols = await q(`
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'principal_grants' order by ordinal_position`);
  console.log(`   columnas de principal_grants: ${cols.map((r) => r.column_name).join(', ') || '(no existe)'}`);

  const alcance = await q(`
    select
      count(*) filter (where dataset_id is not null)::int as sobre_dataset,
      count(*) filter (where dataset_id is null)::int as sin_dataset,
      count(*)::int as total
    from principal_grants`);
  if (alcance.length) {
    const a = alcance[0];
    console.log(`   grants SOBRE UN DATASET: ${a.sobre_dataset} · sin dataset (heredados): ${a.sin_dataset} · total ${a.total}`);
  }

  // ── ④ el modelo de políticas ────────────────────────────────────────────────
  console.log('\n── ④ el modelo de POLÍTICAS');
  const polCols = await q(`
    select column_name, data_type from information_schema.columns
    where table_schema = 'public' and table_name = 'policies' order by ordinal_position`);
  if (polCols.length) {
    console.log(`   \`policies\` existe · columnas: ${polCols.map((r) => r.column_name).join(', ')}`);
    const pol = await q(`select count(*)::int as n from policies`);
    console.log(`   filas: ${pol[0]?.n ?? '?'}`);
    const tipos = await q(`select * from policies limit 3`);
    for (const p of tipos) console.log(`      ${JSON.stringify(p).slice(0, 220)}`);
  } else {
    console.log('   ⛔ no existe `policies`');
  }

  // ── ⑤ las etiquetas ─────────────────────────────────────────────────────────
  console.log('\n── ⑤ las ETIQUETAS (el sustantivo de la política madura)');
  const tagT = tablas.filter((t) => /tag|classif/.test(String(t.tabla)));
  if (tagT.length) {
    for (const t of tagT) {
      const cs = await q(`select column_name from information_schema.columns
        where table_schema='public' and table_name=$1 order by ordinal_position`, [t.tabla]);
      const n = await q(`select count(*)::int as n from ${String(t.tabla).replace(/[^a-z_]/g, '')}`);
      console.log(`   ${t.tabla} · ${n[0]?.n ?? '?'} filas · ${cs.map((r) => r.column_name).join(', ')}`);
    }
  } else {
    console.log('   ⛔ ninguna tabla de etiquetas/clasificaciones');
  }

  await c.end();
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
