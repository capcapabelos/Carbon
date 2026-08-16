#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ T·1 · EL ALCANCE DEL RE-ANCLAJE — preguntado a la BASE, no estimado.
//
//   CLERK_SECRET_KEY_LIVE=… npx dotenv -e .env.local -- \
//     npx tsx scripts/governance/t1-alcance-del-reanclaje.ts
//
// ── POR QUÉ ESTE SCRIPT EXISTE ───────────────────────────────────────────────
// T·0 dejó claro que el problema no es sólo el ancla: **los `user_id` de Clerk son
// distintos en cada instancia**. Los cinco miembros del workspace de los 128 datasets
// existen en LIVE por email, con OTRO id. Mover la organización sin mover los sujetos
// deja el workspace igual de inalcanzable, sólo que apuntando a otro sitio.
//
// ⇒ La pregunta es **dónde vive un id de Clerk**. Y no se contesta de memoria: el 08-15
// una estimación escrita a mano dijo «1 afectado» y el motor dijo «5», incluido el único
// actor vivo. Así que aquí no se enumeran columnas: se le pregunta a Postgres **por
// todas las columnas de texto del esquema** cuáles contienen valores `user_…`.
//
// **SOLO LECTURA.** No escribe una fila.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
const SK_LIVE = process.env.CLERK_SECRET_KEY_LIVE ?? '';

const WS_DATOS = 'node-development-2';
const ORG_LIVE = 'org_3CPJD81EmStcmSiuDTHN1P4mtNt'; // «Node Development», 6 miembros

async function main(): Promise<void> {
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⭐⭐⭐ T·1 · alcance del re-anclaje\n');

  // ── ① ¿Puede una organización anclar DOS workspaces? ─────────────────────
  // Si `clerk_org_id` es único, re-anclar a la org LIVE choca con el workspace que ya la
  // usa, y eso cambia el plan entero. Se pregunta a los índices, no al diseño.
  const { rows: idx } = await c.query<{ indexname: string; indexdef: string }>(`
    select indexname, indexdef from pg_indexes
     where tablename = 'workspaces' and indexdef ilike '%clerk_org_id%'`);
  console.log('── ① ¿es única el ancla? ────────────────────────────────────────\n');
  if (idx.length === 0) console.log('   ⚪ ningún índice sobre `clerk_org_id`');
  for (const i of idx) console.log(`   ${i.indexdef.includes('UNIQUE') ? '⛔ ÚNICO' : '·'}  ${i.indexname}\n      ${i.indexdef}`);

  const { rows: trg } = await c.query<{ tgname: string; def: string }>(`
    select t.tgname, pg_get_triggerdef(t.oid) as def
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relname = 'workspaces' and not t.tgisinternal`);
  for (const t of trg) console.log(`   ⚠️ trigger ${t.tgname}: ${t.def.slice(0, 140)}`);

  // ── ② ¿Dónde vive un id de Clerk? Preguntado, no listado ─────────────────
  console.log('\n── ② TODAS las columnas de texto que contienen `user_…` ─────────\n');
  console.log('   (escaneo empírico del esquema público — puede tardar)\n');
  const { rows: sitios } = await c.query<{ tabla: string; columna: string; n: number }>(`
    select c.table_name as tabla, c.column_name as columna,
           (xpath('/row/cnt/text()',
              query_to_xml(format('select count(*) as cnt from public.%I where %I like ''user\\_%%''',
                                  c.table_name, c.column_name),
                           false, true, '')))[1]::text::int as n
      from information_schema.columns c
      join pg_tables t on t.tablename = c.table_name and t.schemaname = 'public'
     where c.table_schema = 'public'
       and c.data_type in ('text', 'character varying')`);

  const conDatos = sitios.filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  console.log(`   columnas de texto escaneadas: ${sitios.length}`);
  console.log(`   ⇒ columnas que CONTIENEN ids de Clerk: ${conDatos.length}\n`);
  for (const s of conDatos) console.log(`      ${String(s.n).padStart(6)}  ${s.tabla}.${s.columna}`);

  // ── ③ Y de esos, cuántos son de los CINCO que hay que remapear ───────────
  const { rows: miembros } = await c.query<{ user_id: string; role: string }>(`
    select m.user_id, m.role from workspace_members m
      join workspaces w on w.id = m.workspace_id
     where w.slug = $1`, [WS_DATOS]);
  const ids = miembros.map((m) => m.user_id);

  console.log(`\n── ③ cuántas filas son de los ${ids.length} sujetos a remapear ───────────\n`);
  let totalAfectado = 0;
  for (const s of conDatos) {
    const { rows } = await c.query<{ n: number }>(
      `select count(*)::int as n from public.${s.tabla} where ${s.columna} = any($1)`, [ids],
    );
    if (rows[0]!.n > 0) {
      totalAfectado += rows[0]!.n;
      console.log(`      ${String(rows[0]!.n).padStart(6)}  ${s.tabla}.${s.columna}`);
    }
  }
  console.log(`\n      ⇒ ${totalAfectado} filas llevan uno de los cinco ids DEV`);

  // ── ④ El mapeo email → id LIVE, que es lo que hay que escribir ───────────
  console.log('\n── ④ EL MAPEO que haría falta (dev → live, por email) ───────────\n');
  if (!SK_LIVE.startsWith('sk_')) {
    console.log('   ⛔ sin CLERK_SECRET_KEY_LIVE: no se puede resolver. Se abstiene.');
  } else {
    const r = await fetch(`https://api.clerk.com/v1/organizations/${ORG_LIVE}/memberships?limit=100`, {
      headers: { Authorization: `Bearer ${SK_LIVE}` },
    });
    const body = (await r.json()) as { data: Array<{ role: string; public_user_data?: { user_id: string; identifier: string } }> };
    const porEmail = new Map(body.data.map((m) => [m.public_user_data?.identifier ?? '?', m.public_user_data?.user_id ?? '?']));

    for (const m of miembros) {
      // El email del lado DEV: se pregunta por el id, uno a uno.
      const rd = await fetch(`https://api.clerk.com/v1/users/${m.user_id}`, {
        headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}` },
      });
      const u = rd.ok ? ((await rd.json()) as { email_addresses?: Array<{ email_address: string }> }) : null;
      const email = u?.email_addresses?.[0]?.email_address ?? '?';
      const live = porEmail.get(email);
      console.log(`   ${live ? '✅' : '⛔'} ${email.padEnd(34)} ${m.role.padEnd(6)} ${m.user_id}  →  ${live ?? 'NO ESTÁ EN LA ORG LIVE'}`);
    }
    const huerfanosLive = [...porEmail.keys()].filter((e) => !miembros.length || true);
    console.log(`\n   ⚠️ la org LIVE tiene ${huerfanosLive.length} miembros; el workspace tiene ${miembros.length}.`);
    console.log('      Los que sobran ENTRARÍAN al workspace de los 128 datasets si se');
    console.log('      derivara la membresía de la organización. Es una decisión, no un detalle.');
  }

  await c.end();
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
