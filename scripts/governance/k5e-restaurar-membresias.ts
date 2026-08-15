#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⛔ K·5·e · DESHACER K·5·d — restaurar las membresías del workspace principal
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/k5e-restaurar-membresias.ts [--aplicar]
//
// ── EL ERROR QUE ESTO REPARA ───────────────────────────────────────
// `k5d` borró de `workspace_members` las cuentas «que la instancia live de Clerk no
// conoce», dando por hecho que eran residuo de desarrollo escrito en la base de
// producción. La regla era razonable y **la premisa estaba mal**:
//
//   ⛔ **El workspace PRINCIPAL de la plataforma pertenece a una organización de la
//      instancia de DESARROLLO** (`node-development-2` → `org_3CLz6s24…`).
//
// Así que esas cinco cuentas no eran residuo: eran **sus únicos miembros**. Al borrarlas,
// el workspace se quedó con cero y la aplicación empezó a devolver 404 en
// `/node-development-2/dashboard` — un workspace sin miembros es inalcanzable.
//
// ── ⭐ LA LECCIÓN, Y EL INVARIANTE QUE FALTABA ─────────────────────
// «Desconocido para la instancia live» **no** implica «sobra». Lo que había que vigilar no
// era la procedencia del sujeto, sino el efecto:
//
//   ⇒ **Ninguna limpieza puede dejar un workspace con cero miembros.**
//
// Ese invariante no depende de qué instancia de identidad esté de moda, y habría parado
// esto sin necesidad de entender el enredo de instancias. Va a `k5d` como guarda.
//
// ── POR QUÉ SE PUEDE RESTAURAR CON CERTEZA ─────────────────────────
// No es una reconstrucción aproximada. Había 12 filas, se borraron 5, y las 7
// supervivientes están **todas** en otros workspaces (`node-development` 6 +
// `realtecs` 1). Por eliminación, las 5 borradas estaban todas en el principal — y
// `access_events` confirma que el `owner` actuó ahí.
//
// ⚠️ `principal_role_members` no se restaura a mano: es DERIVADO. Se repuebla corriendo
//    la derivación, que es su única fuente legítima.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const APLICAR = process.argv.includes('--aplicar');
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

/** El workspace principal — `node-development-2`. */
const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';

/** Lo que `k5d` imprimió antes de borrar. Es la fuente de esta restauración. */
const BORRADAS: Array<{ user: string; role: string }> = [
  { user: 'user_3AaI8oSNZdw66cAiJlCyyAximhe', role: 'owner' },
  { user: 'user_3COANm7uXTYcN1dDdVkYgQ21Chs', role: 'admin' },
  { user: 'user_3BidLLe6qkqiFWLgxk9uirk01Ob', role: 'admin' },
  { user: 'user_3BvRog3jTqaGU9WzI7DBPwotSms', role: 'admin' },
  { user: 'user_3DOJCcv3wXJU0cTrRyj3HHNyf19', role: 'admin' },
];

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⛔ K·5·e · restaurar las membresías del workspace principal');
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'en seco'}\n`);

  const { rows: ws } = await c.query<{ slug: string; n: number }>(
    `select w.slug, (select count(*)::int from workspace_members m where m.workspace_id = w.id) as n
       from workspaces w where w.id = $1`, [WS]);
  if (ws.length === 0) throw new Error(`el workspace ${WS} no existe`);
  console.log(`── workspace: ${ws[0]!.slug}  ·  miembros ahora: ${ws[0]!.n}`);

  const { rows: yaEstan } = await c.query<{ user_id: string }>(
    `select user_id from workspace_members where workspace_id = $1 and user_id = any($2)`,
    [WS, BORRADAS.map((b) => b.user)]);
  const presentes = new Set(yaEstan.map((r) => r.user_id));

  console.log('\n── PLAN');
  for (const b of BORRADAS) {
    console.log(`   ${presentes.has(b.user) ? '✅ ya está ' : '➕ restaurar'}  ${b.user}  [${b.role}]`);
  }
  const pendientes = BORRADAS.filter((b) => !presentes.has(b.user));
  console.log(`\n   a restaurar: ${pendientes.length}`);

  if (!APLICAR || pendientes.length === 0) {
    if (!APLICAR) console.log('\n   (en seco) con `--aplicar` se restaurarían.\n');
    await c.end();
    return;
  }

  await c.query('begin');
  try {
    for (const b of pendientes) {
      await c.query(
        `insert into workspace_members (workspace_id, user_id, role, joined_at)
         values ($1, $2, $3, now())
         on conflict do nothing`, [WS, b.user, b.role]);
      console.log(`   ➕ ${b.user} [${b.role}]`);
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback');
    throw e;
  }

  // ── Verificación, releyendo ──────────────────────────────────────
  const { rows: despues } = await c.query<{ n: number }>(
    `select count(*)::int as n from workspace_members where workspace_id = $1`, [WS]);
  console.log(`\n── VERIFICACIÓN`);
  console.log(`   ${Number(despues[0]!.n) === BORRADAS.length ? '✅' : '⛔'} miembros del workspace principal: ${despues[0]!.n}`);
  console.log(`\n   ⏭️ los grants derivados se repueblan con la derivación, que es su única`);
  console.log(`      fuente legítima — no se escriben a mano:`);
  console.log(`      npx dotenv -e .env.local -- npx tsx scripts/governance/g1-derivar-grants-de-usuario.ts\n`);

  await c.end();
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
