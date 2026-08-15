#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⛔ K·5·d · LAS CUENTAS DE DESARROLLO CON GRANTS EN PRODUCCIÓN
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/k5d-retirar-cuentas-dev.ts [--aplicar]
//
// ── QUÉ SON, Y CÓMO LLEGARON AHÍ ───────────────────────────────────
// La base de control es UNA sola para local y para producción, pero Clerk son DOS
// instancias. Durante el desarrollo local contra la instancia de dev, sus usuarios se
// escribieron en `workspace_members` de producción — y de esa tabla se DERIVAN los grants
// (`membership-grants.ts`), con `USER_AUTHZ=enforce`.
//
// ⇒ Cuentas que sólo existen en el Clerk de desarrollo tienen permisos vivos sobre el
// catálogo de producción. No es un ataque ni un descuido de nadie: es la consecuencia de
// compartir base y no compartir instancia de identidad.
//
// ── 🪤 Y CÓMO CASI SE CUENTA MAL ───────────────────────────────────
// La primera medición usó la clave de DEV y concluyó «7 personas borradas con 35 grants».
// Con la clave live se invierte: esos 7 son los miembros de VERDAD y el residuo son estos
// 5. **El censo no estaba roto: el instrumento apuntaba a otra instancia.**
// ⇒ Este script exige `sk_live_`: medir esto con la clave equivocada da el conjunto
//    complementario, que es exactamente la lista de gente a la que NO hay que tocar.
//
// ── POR QUÉ SE BORRA `workspace_members` Y NO LOS GRANTS ───────────
// Los grants son DERIVADOS. Borrar `principal_role_members` los quitaría… hasta la
// siguiente reconciliación, que los volvería a poner porque la membresía sigue ahí.
// Se retira la CAUSA, no el síntoma.
//
// ⚠️ Es DESTRUCTIVO sobre una tabla de producción. Sin `--aplicar` sólo enseña el plan.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { getUsersByIds } from '@/lib/clerk/backend-api';

const APLICAR = process.argv.includes('--aplicar');
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const key = process.env.CLERK_SECRET_KEY ?? '';
  if (!key.startsWith('sk_live_')) {
    throw new Error(
      `la clave es '${key.slice(0, 8)}…'. Este script EXIGE la instancia live: con la de ` +
      `desarrollo la lista sale invertida y borrarías a los miembros reales.`,
    );
  }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const { rows: miembros } = await c.query<{ user_id: string; role: string; workspace_id: string }>(
    `select user_id, role, workspace_id from workspace_members where user_id like 'user_%'`);

  const vivos = new Set((await getUsersByIds(miembros.map((m) => m.user_id))).map((u) => u.id));
  const ajenos = miembros.filter((m) => !vivos.has(m.user_id));

  console.log(`\n⛔ K·5·d · cuentas que la instancia LIVE no conoce`);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR (destructivo)' : 'en seco'}\n`);
  console.log(`── filas de workspace_members : ${miembros.length}`);
  console.log(`── que la instancia live conoce: ${vivos.size}`);
  console.log(`── ⛔ ajenas                   : ${ajenos.length}`);

  if (ajenos.length === 0) { await c.end(); console.log('\n   nada que retirar.\n'); return; }

  const ids = ajenos.map((a) => a.user_id);

  // El detalle de lo que cuelga de cada una: sin esto, «10 grants» es un número y no una
  // decisión. Se enseña QUÉ pierde cada cuenta antes de tocar nada.
  const { rows: detalle } = await c.query<{ principal_id: string; principal_role: string; privilege: string; securable_kind: string }>(
    `select principal_id, principal_role, privilege, securable_kind
       from principal_grants
      where principal_kind = 'user' and principal_id = any($1)
      order by principal_id, privilege`, [ids]);

  console.log('\n── LO QUE SE RETIRARÍA');
  for (const a of ajenos) {
    const suyos = detalle.filter((d) => d.principal_id === a.user_id);
    const roles = [...new Set(suyos.map((d) => d.principal_role))];
    console.log(`   · ${a.user_id}  [${a.role}]  → ${suyos.length} grants` +
                (roles.length ? `  vía ${roles.join(', ')}` : '  (sin grants)'));
    for (const d of suyos) console.log(`       ${d.privilege} sobre ${d.securable_kind}`);
  }

  const { rows: prm } = await c.query<{ n: number }>(
    `select count(*)::int as n from principal_role_members
      where principal_kind = 'user' and principal_id = any($1)`, [ids]);
  console.log(`\n   membresías de rol derivadas: ${prm[0]!.n}`);
  console.log(`   grants que resuelven a ellas: ${detalle.length}`);

  // ── ⛔⛔ EL GUARDA QUE FALTABA — no vaciar un workspace ───────────
  //
  // El 2026-08-15 este script borró las cinco cuentas del workspace PRINCIPAL creyéndolas
  // residuo, porque «la instancia live no las conoce». Y no lo eran: ese workspace
  // pertenece a una organización de la instancia de DESARROLLO, y esas cinco eran TODOS
  // sus miembros. La aplicación empezó a devolver 404 en su dashboard.
  //
  // ⭐ La regla era razonable; la PREMISA era falsa. Lo que salva no es afinar el
  // criterio de «quién sobra» —cualquier criterio puede tener una premisa equivocada—,
  // sino vigilar el DAÑO: **un workspace sin miembros es inalcanzable**, no hay nadie que
  // pueda entrar ni concederse permiso para volver a entrar.
  const { rows: quedarian } = await c.query<{ slug: string; restantes: number; datasets: number }>(`
    select w.slug,
           (select count(*)::int from workspace_members m
             where m.workspace_id = w.id and not (m.user_id = any($1))) as restantes,
           (select count(*)::int from datasets d where d.workspace_id = w.id) as datasets
      from workspaces w
     where exists (select 1 from workspace_members m
                    where m.workspace_id = w.id and m.user_id = any($1))`, [ids]);

  const vaciados = quedarian.filter((w) => w.restantes === 0);
  if (vaciados.length > 0) {
    console.log(`\n⛔⛔ BLOQUEADO — esto dejaría ${vaciados.length} workspace(s) SIN NINGÚN MIEMBRO:`);
    for (const v of vaciados) {
      console.log(`      · ${v.slug} — quedarían 0 miembros y tiene ${v.datasets} datasets`);
    }
    console.log(`\n   Un workspace sin miembros es inalcanzable: nadie puede abrirlo ni`);
    console.log(`   concederse permiso para hacerlo. Si de verdad hay que retirar a esas`);
    console.log(`   cuentas, primero mete a alguien que sí deba estar.`);
    console.log(`\n   (verificable en cualquier momento con \`npm run check:workspaces\`)\n`);
    await c.end();
    process.exit(2);
  }
  console.log(`   ✅ ningún workspace se quedaría sin miembros`);

  if (!APLICAR) {
    console.log('\n   (en seco) con `--aplicar` se borrarían sus filas de `workspace_members`');
    console.log('   y las de `principal_role_members`. Los grants caen solos: son derivados.\n');
    await c.end();
    return;
  }

  // ── Aplicar, en UNA transacción ─────────────────────────────────
  // Si se borrara la membresía y fallara lo derivado, quedarían membresías de rol sin
  // membresía de workspace: grants huérfanos que ninguna reconciliación volvería a mirar
  // porque su causa ya no existe. Todo o nada.
  await c.query('begin');
  try {
    const { rowCount: nPrm } = await c.query(
      `delete from principal_role_members where principal_kind = 'user' and principal_id = any($1)`, [ids]);
    const { rowCount: nWm } = await c.query(
      `delete from workspace_members where user_id = any($1)`, [ids]);
    await c.query('commit');
    console.log(`\n   ✅ principal_role_members borradas: ${nPrm}`);
    console.log(`   ✅ workspace_members borradas      : ${nWm}`);
  } catch (e) {
    await c.query('rollback');
    throw e;
  }

  // ── Verificar LEYENDO ───────────────────────────────────────────
  const { rows: quedan } = await c.query<{ n: number }>(
    `select count(*)::int as n from principal_grants
      where principal_kind = 'user' and principal_id = any($1)`, [ids]);
  const { rows: total } = await c.query<{ n: number }>(
    `select count(*)::int as n from workspace_members where user_id like 'user_%'`);
  console.log(`\n── VERIFICACIÓN`);
  console.log(`   ${Number(quedan[0]!.n) === 0 ? '✅' : '⛔'} grants que aún resuelven a esas cuentas: ${quedan[0]!.n}`);
  console.log(`   miembros que quedan en workspace_members: ${total[0]!.n}`);

  await c.end();
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
