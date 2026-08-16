#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ T·3 · LAS MEMBRESÍAS QUE EL ALTA NUNCA ESCRIBIÓ.
//
//   CLERK_SECRET_KEY_LIVE=… npx dotenv -e .env.local -- \
//     npx tsx scripts/governance/t3-restaurar-membresias.ts            # PLAN
//   … t3-restaurar-membresias.ts --aplicar                             # ESCRIBE
//
// ── QUÉ REPARA, Y POR QUÉ NO ES LO QUE PARECÍA ───────────────────────────────
// Medido el 08-16: **5 de 8 workspaces con 0 miembros**. La primera hipótesis fue que
// eran daño de la limpieza del 08-15 — y la desmintió la cabecera de `k5e`: allí había
// **12 filas, 5 borradas**, y las 7 supervivientes estaban todas en otros tres
// workspaces. Estos cinco **nunca tuvieron ninguna**.
//
// ⛔⛔ La causa está en `handleMembershipCreated`: si el workspace aún no existe —porque
// `organizationMembership.created` puede llegar antes que `organization.created`— el
// handler salía **con 200**. Y su comentario decía «Clerk retries», que es justo lo
// contrario de lo que pasa: **Clerk reintenta con no-2xx**. El evento quedaba entregado
// y la fila del creador se perdía para siempre.
//
// ⇒ El patrón encaja exacto: los workspaces con miembros son los que recibieron
// invitaciones POSTERIORES; los que sólo habrían tenido a su creador están a cero.
// La causa ya está corregida (ahora se lanza y Clerk reintenta). Esto repara el pasado.
//
// ── ⭐ SE DERIVA DE CLERK, NO SE INVENTA ─────────────────────────────────────
// Cada fila sale de la membresía que Clerk YA tiene, y el rol lo resuelve
// `resolveAppRole` — **la misma función que el webhook**. Reparar con otra regla daría un
// estado que el siguiente evento deshace: un arreglo con caducidad.
//
// ⚠️ `principal_role_members` NO se toca: es DERIVADO. Se repuebla corriendo
//    `g1-derivar-grants-de-usuario.ts --apply`, que es su única fuente legítima.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { resolveAppRole } from '../../lib/workspace/rol-de-clerk';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
const SK_DEV = process.env.CLERK_SECRET_KEY ?? '';
const SK_LIVE = process.env.CLERK_SECRET_KEY_LIVE ?? '';
const APLICAR = process.argv.includes('--aplicar');

interface Ws { id: string; slug: string; clerk_org_id: string; owner_user_id: string; datasets: number }

interface MiembroClerk { userId: string; email: string; rolClerk: string }

async function membresias(sk: string, orgId: string): Promise<MiembroClerk[] | null> {
  const r = await fetch(`https://api.clerk.com/v1/organizations/${orgId}/memberships?limit=100`, {
    headers: { Authorization: `Bearer ${sk}` },
  });
  if (!r.ok) return null; // la org no vive en esta instancia
  const b = (await r.json()) as { data: Array<{ role: string; public_user_data?: { user_id: string; identifier: string } }> };
  return b.data.map((m) => ({
    userId: m.public_user_data?.user_id ?? '',
    email: m.public_user_data?.identifier ?? '?',
    rolClerk: m.role,
  })).filter((m) => m.userId);
}

async function main(): Promise<void> {
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }
  if (!SK_DEV.startsWith('sk_') || !SK_LIVE.startsWith('sk_')) {
    console.log('⛔ hacen falta CLERK_SECRET_KEY (dev) y CLERK_SECRET_KEY_LIVE. Se abstiene.');
    process.exit(4);
  }

  console.log('\n⭐⭐ T·3 · restaurar las membresías que el alta nunca escribió');
  console.log(APLICAR ? '   ⚠️  MODO APLICAR — se ESCRIBE\n' : '   — MODO PLAN — no se escribe nada. Añade `--aplicar`.\n');

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  // ⭐ No se cablea ningún slug: se pregunta por el EFECTO —workspaces sin nadie
  // dentro—, que es el invariante que importa y el que sobrevive al próximo caso.
  const { rows: huerfanos } = await c.query<Ws>(`
    select w.id, w.slug, w.clerk_org_id, w.owner_user_id,
           (select count(*)::int from datasets d where d.workspace_id = w.id) as datasets
      from workspaces w
     where w.deleted_at is null
       and not exists (select 1 from workspace_members m where m.workspace_id = w.id)
     order by w.created_at`);

  if (huerfanos.length === 0) {
    console.log('   ✅ ningún workspace sin miembros. Nada que reparar.\n');
    await c.end();
    return;
  }

  let totalFilas = 0;
  const plan: Array<{ ws: Ws; miembros: Array<MiembroClerk & { rol: string }>; instancia: string }> = [];

  for (const w of huerfanos) {
    // La org puede vivir en cualquiera de las dos instancias: se pregunta a las dos en
    // vez de suponerlo. Suponerlo con la clave equivocada es cómo se midió al revés el
    // 08-15.
    let inst = 'LIVE';
    let ms = await membresias(SK_LIVE, w.clerk_org_id);
    if (ms === null) { inst = 'DEV'; ms = await membresias(SK_DEV, w.clerk_org_id); }

    console.log(`── ${w.slug}  (${w.datasets} datasets)  org=${w.clerk_org_id}`);
    if (ms === null) {
      console.log('   ⛔ la organización no existe en NINGUNA instancia — se deja como está.\n');
      continue;
    }
    if (ms.length === 0) {
      console.log(`   ⚪ la org existe en ${inst} pero no tiene miembros: no hay nada que copiar.\n`);
      continue;
    }
    const conRol = ms.map((m) => ({ ...m, rol: resolveAppRole(m.userId, m.rolClerk, w.owner_user_id) }));
    for (const m of conRol) {
      console.log(`   + ${m.email.padEnd(34)} ${m.rolClerk.padEnd(11)} → ${m.rol}`);
    }
    console.log('');
    plan.push({ ws: w, miembros: conRol, instancia: inst });
    totalFilas += conRol.length;
  }

  console.log(`Σ  ${totalFilas} filas en ${plan.length} workspaces\n`);

  if (!APLICAR) {
    console.log('— PLAN. Nada escrito. —\n');
    await c.end();
    return;
  }

  try {
    await c.query('begin');
    for (const p of plan) {
      for (const m of p.miembros) {
        await c.query(
          `insert into workspace_members (workspace_id, user_id, role, joined_at)
           values ($1, $2, $3, now())
           on conflict (workspace_id, user_id) do update set role = excluded.role`,
          [p.ws.id, m.userId, m.rol],
        );
      }
    }
    await c.query('commit');
    console.log('   ✅ COMMIT\n');
  } catch (e) {
    await c.query('rollback');
    console.log(`   ⛔ ROLLBACK — ${e instanceof Error ? e.message : e}\n`);
    await c.end();
    process.exit(1);
  }

  // Relectura: que no haya fallado no es lo mismo que que esté bien.
  const { rows: despues } = await c.query<{ slug: string; n: number }>(`
    select w.slug, (select count(*)::int from workspace_members m where m.workspace_id = w.id) as n
      from workspaces w where w.deleted_at is null order by w.created_at`);
  console.log('── estado resultante, releído ───────────────────────────────────\n');
  for (const r of despues) console.log(`   ${r.n === 0 ? '⛔' : '✅'} ${r.slug.padEnd(24)} miembros=${r.n}`);

  await c.end();
  console.log('\n⏭️  AHORA: derivar los grants de los sujetos nuevos');
  console.log('    npx dotenv -e .env.local -- npx tsx scripts/governance/g1-derivar-grants-de-usuario.ts --apply\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
