#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ T·2 · EL RE-ANCLAJE — el workspace de los datos pasa a una organización LIVE.
//
//   CLERK_SECRET_KEY_LIVE=… npx dotenv -e .env.local -- \
//     npx tsx scripts/governance/t2-reanclar-a-organizacion-live.ts            # PLAN
//   … t2-reanclar-a-organizacion-live.ts --aplicar                             # ESCRIBE
//
// ── QUÉ ARREGLA ──────────────────────────────────────────────────────────────
// `node-development-2` tiene los 128 datasets y está anclado a una organización que
// **sólo existe en la instancia de DESARROLLO** ⇒ ningún usuario live puede entrar.
//
// ── LA FORMA: UN SWAP, PORQUE EL ANCLA ES ÚNICA ──────────────────────────────
// Medido: `workspaces.clerk_org_id` es **NOT NULL** y tiene **índice ÚNICO**. La
// organización LIVE gemela («Node Development») ya la usa `node-development`, que tiene
// **0 datasets**. Así que los dos intercambian ancla, con un valor intermedio porque el
// índice no es diferible y un swap directo violaría la unicidad a mitad de sentencia.
//
// ⭐ **No mueve un solo byte.** Las coordenadas de datos (catálogo, storage, las 128
// tablas) derivan del `workspace_id`, que no cambia. Sólo cambia quién puede entrar.
//
// ── ⚠️ POR QUÉ EL ANCLA NO BASTA ─────────────────────────────────────────────
// La frontera de inquilino la decide la ORGANIZACIÓN (`checkTenantHeader`), pero el ROL
// y los grants derivados salen de `workspace_members`, que guarda ids de la instancia
// DEV. Re-anclar sin remapear dejaría a la gente **entrando a un workspace donde el
// catálogo les deniega todo** — con `USER_AUTHZ=enforce`, media puerta abierta.
//
// ── ⭐ EL MAPEO SE RESUELVE, NO SE ESCRIBE ───────────────────────────────────
// Los ids dev→live se preguntan a las dos instancias **por email, en cada corrida**. Un
// id copiado a mano en un script de permisos es exactamente la clase de dato que nadie
// vuelve a verificar. Si un email no resuelve, el script se planta antes de tocar nada.
//
// ── LO QUE DELIBERADAMENTE NO HACE ───────────────────────────────────────────
// **No remapea la autoría histórica**: 110 columnas y 57.392 filas llevan ids dev
// (`net_mutations`, `objects`, `datasets.created_by`…). Decidido el 08-16: sólo se
// remapea lo que GOBIERNA el acceso. Lo demás se verá como «creado por desconocido» y
// es una migración aparte, medible con `t1-alcance-del-reanclaje.ts`.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
const SK_DEV = process.env.CLERK_SECRET_KEY ?? '';
const SK_LIVE = process.env.CLERK_SECRET_KEY_LIVE ?? '';
const APLICAR = process.argv.includes('--aplicar');

/** El de los datos. */
const WS_DATOS = 'node-development-2';
/** El gemelo vacío, que hoy ocupa el ancla LIVE. */
const WS_GEMELO = 'node-development';

interface Fila { id: string; slug: string; clerk_org_id: string; owner_user_id: string }

async function clerk<T>(sk: string, ruta: string): Promise<T | null> {
  const r = await fetch(`https://api.clerk.com/v1${ruta}`, { headers: { Authorization: `Bearer ${sk}` } });
  return r.ok ? ((await r.json()) as T) : null;
}

async function emailDe(sk: string, userId: string): Promise<string | null> {
  const u = await clerk<{ email_addresses?: Array<{ email_address: string }> }>(sk, `/users/${userId}`);
  return u?.email_addresses?.[0]?.email_address ?? null;
}

async function main(): Promise<void> {
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }
  if (!SK_DEV.startsWith('sk_') || !SK_LIVE.startsWith('sk_')) {
    console.log('⛔ hacen falta CLERK_SECRET_KEY (dev) y CLERK_SECRET_KEY_LIVE. Se abstiene.');
    process.exit(4);
  }

  console.log('\n⭐⭐⭐ T·2 · re-anclaje a la organización LIVE');
  console.log(APLICAR ? '   ⚠️  MODO APLICAR — se ESCRIBE en producción\n' : '   — MODO PLAN — no se escribe nada. Añade `--aplicar`.\n');

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  // ── ① El estado de partida ───────────────────────────────────────────────
  const { rows: ws } = await c.query<Fila>(
    'select id, slug, clerk_org_id, owner_user_id from workspaces where slug = any($1)',
    [[WS_DATOS, WS_GEMELO]],
  );
  const datos = ws.find((w) => w.slug === WS_DATOS);
  const gemelo = ws.find((w) => w.slug === WS_GEMELO);
  if (!datos || !gemelo) { console.log('⛔ no están los dos workspaces'); process.exit(3); }

  const ORG_DEV = datos.clerk_org_id;
  const ORG_LIVE = gemelo.clerk_org_id;

  // ⚠️ Precondición, no suposición: se comprueba contra Clerk que cada ancla está donde
  // se cree que está. Si alguien ya movió algo, este script no debe adivinar.
  const [devEnDev, devEnLive, liveEnLive] = await Promise.all([
    clerk<unknown>(SK_DEV, `/organizations/${ORG_DEV}`),
    clerk<unknown>(SK_LIVE, `/organizations/${ORG_DEV}`),
    clerk<unknown>(SK_LIVE, `/organizations/${ORG_LIVE}`),
  ]);
  console.log('── ① precondiciones ─────────────────────────────────────────────\n');
  console.log(`   ${WS_DATOS.padEnd(20)} → ${ORG_DEV}  dev:${devEnDev ? '✅' : '—'} live:${devEnLive ? '✅' : '—'}`);
  console.log(`   ${WS_GEMELO.padEnd(20)} → ${ORG_LIVE}  live:${liveEnLive ? '✅' : '—'}`);
  if (devEnLive) { console.log('\n   ✅ el ancla actual YA existe en LIVE: no hace falta re-anclar nada.'); process.exit(0); }
  if (!devEnDev || !liveEnLive) { console.log('\n   ⛔ el estado no es el medido. Se planta.'); process.exit(1); }

  // ── ② El mapeo dev → live, resuelto por email ────────────────────────────
  const { rows: miembros } = await c.query<{ user_id: string; role: string }>(
    'select user_id, role from workspace_members where workspace_id = $1', [datos.id],
  );
  const memLive = await clerk<{ data: Array<{ role: string; public_user_data?: { user_id: string; identifier: string } }> }>(
    SK_LIVE, `/organizations/${ORG_LIVE}/memberships?limit=100`,
  );
  const idLivePorEmail = new Map((memLive?.data ?? []).map((m) => [m.public_user_data?.identifier ?? '?', m.public_user_data?.user_id ?? '?']));

  console.log('\n── ② el mapeo (por email, resuelto ahora) ───────────────────────\n');
  const mapeo: Array<{ dev: string; live: string; email: string; role: string }> = [];
  for (const m of miembros) {
    const email = await emailDe(SK_DEV, m.user_id);
    const live = email ? idLivePorEmail.get(email) : undefined;
    console.log(`   ${live ? '✅' : '⛔'} ${(email ?? '?').padEnd(34)} ${m.role.padEnd(6)} ${m.user_id} → ${live ?? 'SIN EQUIVALENTE LIVE'}`);
    if (!live || !email) { console.log('\n   ⛔ un miembro no resuelve. Se planta ANTES de tocar nada.'); process.exit(1); }
    mapeo.push({ dev: m.user_id, live, email, role: m.role });
  }

  // Los de la org LIVE que no están en el workspace: entrarían por la organización, así
  // que se les da fila explícita. Sin ella pasan el perímetro y el catálogo les deniega
  // — el estado que ninguna de las dos mitades prevé.
  const yaMapeados = new Set(mapeo.map((x) => x.live));
  const nuevos = (memLive?.data ?? [])
    .map((m) => ({ id: m.public_user_data?.user_id ?? '?', email: m.public_user_data?.identifier ?? '?', rolClerk: m.role }))
    .filter((x) => !yaMapeados.has(x.id));
  console.log('\n── ③ miembros de la org LIVE sin fila en el workspace ───────────\n');
  for (const n of nuevos) console.log(`   + ${n.email.padEnd(34)} ${n.rolClerk} → se le da fila \`viewer\``);
  if (nuevos.length === 0) console.log('   (ninguno)');

  const ownerLive = mapeo.find((x) => x.dev === datos.owner_user_id)?.live;
  console.log('\n── ④ lo que se va a escribir ────────────────────────────────────\n');
  console.log(`   workspaces[${WS_DATOS}].clerk_org_id   ${ORG_DEV} → ${ORG_LIVE}`);
  console.log(`   workspaces[${WS_GEMELO}].clerk_org_id  ${ORG_LIVE} → ${ORG_DEV}`);
  console.log(`   workspaces[${WS_DATOS}].owner_user_id  ${datos.owner_user_id} → ${ownerLive ?? '(sin cambio)'}`);
  console.log(`   workspace_members: ${mapeo.length} ids remapeados (rol INTACTO) + ${nuevos.length} altas`);
  console.log('\n   ⚠️ NO se toca la autoría histórica: 110 columnas / 57.392 filas siguen');
  console.log('      con ids dev. Es una migración aparte (t1-alcance-del-reanclaje.ts).');

  if (!APLICAR) {
    console.log('\n— PLAN. Nada escrito. —\n');
    await c.end();
    return;
  }

  // ── ⑤ La escritura, en UNA transacción ───────────────────────────────────
  const TMP = `org_SWAP_TMP_${Date.now()}`;
  try {
    await c.query('begin');

    // El valor intermedio es obligatorio: el índice único no es diferible, así que un
    // intercambio directo viola la unicidad a mitad de la sentencia.
    await c.query('update workspaces set clerk_org_id = $1 where id = $2', [TMP, gemelo.id]);
    await c.query('update workspaces set clerk_org_id = $1 where id = $2', [ORG_LIVE, datos.id]);
    await c.query('update workspaces set clerk_org_id = $1 where id = $2', [ORG_DEV, gemelo.id]);

    if (ownerLive) {
      await c.query('update workspaces set owner_user_id = $1 where id = $2', [ownerLive, datos.id]);
    }

    for (const m of mapeo) {
      await c.query('update workspace_members set user_id = $1 where workspace_id = $2 and user_id = $3',
        [m.live, datos.id, m.dev]);
    }
    for (const n of nuevos) {
      await c.query(
        `insert into workspace_members (workspace_id, user_id, role, joined_at)
         values ($1, $2, 'viewer', now())
         on conflict (workspace_id, user_id) do nothing`,
        [datos.id, n.id],
      );
    }

    await c.query('commit');
    console.log('\n   ✅ COMMIT\n');
  } catch (e) {
    await c.query('rollback');
    console.log(`\n   ⛔ ROLLBACK — ${e instanceof Error ? e.message : e}\n`);
    await c.end();
    process.exit(1);
  }

  // ── ⑥ Verificación por RELECTURA, no por el hecho de no haber fallado ────
  const { rows: despues } = await c.query<Fila>(
    'select id, slug, clerk_org_id, owner_user_id from workspaces where slug = any($1)', [[WS_DATOS, WS_GEMELO]],
  );
  const { rows: memDespues } = await c.query<{ user_id: string; role: string }>(
    'select user_id, role from workspace_members where workspace_id = $1 order by role', [datos.id],
  );
  console.log('── ⑥ estado resultante, releído ─────────────────────────────────\n');
  for (const w of despues) console.log(`   ${w.slug.padEnd(20)} → ${w.clerk_org_id}  owner=${w.owner_user_id}`);
  console.log(`\n   miembros de ${WS_DATOS}: ${memDespues.length}`);
  for (const m of memDespues) console.log(`      ${m.role.padEnd(7)} ${m.user_id}`);

  await c.end();
  console.log('\n⏭️  AHORA: re-derivar los grants —los sujetos han cambiado—');
  console.log('    npx dotenv -e .env.local -- npx tsx scripts/governance/g1-derivar-grants-de-usuario.ts --apply');
  console.log('    npm run check:workspaces\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
