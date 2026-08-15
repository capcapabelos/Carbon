#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ G·0 · LA PREGUNTA PREVIA — ¿de dónde saldría un grant de TABLA?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g0-fuente-del-ambito-objeto.ts
//
// El mapa del pipeline dejó el ámbito de objeto como el frente que abarata todo lo demás:
// hoy `principal_grants` sólo tiene `workspace` y `schema`, así que la política discrimina
// por rol de workspace y **no por persona sobre tabla**.
//
// ── PERO ANTES DE PONER UNA FILA HAY QUE SABER QUÉ LA JUSTIFICA ─────────────
// La frase que gobierna este plano ya está escrita en `membership-grants.ts`:
//
//   «Un tipo que no deriva del catálogo es una DECLARACIÓN; uno derivado es un CONTRATO.»
//
// Los grants de workspace se **derivan** de `workspace_members`, que es verdad mantenida
// por Clerk. Un grant de TABLA no tiene hoy una fuente equivalente, y el propio módulo
// avisa de por qué el candidato obvio no vale:
//
//   ⛔ **`datasets.created_by` no es «el dueño»: es «quién lo tecleó»** — medido el 08-12,
//      14 datasets tenían por dueño un SERVICIO. Derivar de ahí metería servicios como
//      sujetos humanos.
//
// ⇒ Este script **no construye nada**: mide qué fuentes hay hoy para sostener un grant de
// objeto, para que la decisión se tome sobre datos y no sobre intuición. Si la respuesta
// es «ninguna», el frente no es «poblar grants»: es **crear la fuente**.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const q = async (titulo: string, sql: string, params: unknown[] = []): Promise<void> => {
    try {
      const r = await c.query(sql, params as never[]);
      console.log(`\n── ${titulo}`);
      if (r.rows.length === 0) console.log('   (vacío)');
      for (const f of r.rows.slice(0, 12)) console.log(`   ${JSON.stringify(f)}`);
      if (r.rows.length > 12) console.log(`   … y ${r.rows.length - 12} más`);
    } catch (e) {
      console.log(`\n── ${titulo}\n   ⛔ ${(e as Error).message.slice(0, 100)}`);
    }
  };

  console.log('\n⭐⭐⭐ G·0 · ¿qué fuente podría sostener un grant de TABLA?');

  // ① El estado del plano de autorización, por ámbito.
  await q('① `principal_grants` por ámbito — ¿llega alguno al objeto?',
    'select securable_kind, count(*)::int as n from principal_grants group by 1 order by 2 desc');

  // ② ¿Admite el esquema siquiera un ámbito de objeto? Un CHECK o un enum decidiría
  //    que esto es una migración y no sólo un INSERT.
  await q('② ¿qué ámbitos ADMITE la columna? (CHECK / enum)',
    `select pg_get_constraintdef(oid) as def from pg_constraint
     where conrelid = 'principal_grants'::regclass and contype = 'c'`);

  // ③ El candidato obvio, y por qué se descartó en 08-12. Se vuelve a medir: los números
  //    de entonces pueden haber cambiado, y una decisión heredada sin re-medir es
  //    exactamente lo que este repositorio persigue.
  await q('③ ⭐ `datasets.created_by`: ¿humano o servicio? (el motivo del descarte)',
    `select case when created_by is null then '(null)'
                 when created_by ~ '^[0-9a-f-]{36}$' then 'uuid (¿humano?)'
                 else 'texto (servicio)' end as forma,
            count(*)::int as n
     from datasets group by 1 order by 2 desc`);

  // ④ ¿Existe ya alguna columna que signifique DUEÑO de verdad?
  await q('④ ¿hay columna de propiedad en `datasets`?',
    `select column_name, data_type from information_schema.columns
     where table_name = 'datasets'
       and (column_name ilike '%owner%' or column_name ilike '%created_by%'
            or column_name ilike '%domain%' or column_name ilike '%steward%')
     order by column_name`);

  // ⑤ La otra vía posible: las ETIQUETAS (S·6). Si los objetos ya nacen etiquetados,
  //    una política sobre etiqueta alcanza al objeto sin una fila por tabla.
  await q('⑤ ⭐ `object_tags` — ¿hay germen para gobernar por etiqueta?',
    `select count(*)::int as filas,
            count(distinct object_id)::int as objetos,
            count(distinct category)::int as categorias
     from object_tags`);

  // ⑥ Y cuántos sujetos humanos hay realmente a quienes conceder.
  await q('⑥ sujetos: miembros por rol',
    `select role, count(*)::int as n from workspace_members group by 1 order by 2 desc`);

  await c.end();

  console.log('\n── LO QUE DECIDE');
  console.log('   Si ② no admite «dataset», esto es una MIGRACIÓN, no un INSERT.');
  console.log('   Si ③ sigue mezclando servicios, `created_by` NO puede ser la fuente.');
  console.log('   Si ④ está vacío, hace falta CREAR la noción de dueño antes de derivarla.');
  console.log('   Y ⑤ es la alternativa: gobernar por ETIQUETA en vez de por objeto —');
  console.log('   N tablas dejarían de costar N filas.\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
