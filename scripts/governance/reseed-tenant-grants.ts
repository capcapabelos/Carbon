#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/reseed-tenant-grants.ts
//
// ⭐ Reconcilia los grants de TODOS los inquilinos contra la plantilla.
// Plantilla: lib/governance/tenant-template.ts
//
// ── POR QUÉ HACE FALTA ─────────────────────────────────────────────
// `seedTenantGrants` sólo se invocaba desde el ALTA (`provisionTenant`). Es
// decir: **cambiar la plantilla no cambiaba nada** para los inquilinos que ya
// existían — la regla nueva sólo aplicaba a los que nacieran después. Una
// plantilla que no se puede reconciliar es una plantilla muerta a medias, y el
// síntoma es el peor posible: el permiso «está declarado» y no existe.
//
// Es idempotente por construcción: la siembra reconcilia por NOMBRE de rol, así
// que correrlo repetido no duplica nada.
//
// ⚠️ **Esto concede permisos.** Se corre a sabiendas, y por eso `--dry-run`
// enseña a quién se le tocaría antes de tocar.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/reseed-tenant-grants.ts --dry-run
//   npx dotenv -e .env.local -- npx tsx scripts/governance/reseed-tenant-grants.ts
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { seedTenantGrants, ROLES_DE_PRINCIPAL } from '../../lib/governance/tenant-template';

async function main() {
  const seco = process.argv.includes('--dry-run');

  console.log('═══ plantilla vigente ═══');
  for (const r of ROLES_DE_PRINCIPAL) {
    console.log(`  ${r.nombre.padEnd(18)} principals=[${r.principals.join(', ')}]  roles=[${r.roles.join(', ')}]`);
  }

  const { data, error } = await supabaseAdmin
    .from('workspaces')
    .select('id, name')
    .is('deleted_at', null);
  if (error) throw new Error(`workspaces: ${error.message}`);
  const ws = data ?? [];
  console.log(`\n═══ ${ws.length} inquilinos ═══`);

  if (seco) {
    for (const w of ws) console.log(`  (dry-run) ${w.id}  ${w.name}`);
    console.log('\n--dry-run: no se tocó nada.');
    return;
  }

  let ok = 0;
  let fallos = 0;
  for (const w of ws) {
    try {
      const r = await seedTenantGrants(w.id as string, 'reseed-tenant-grants');
      console.log(`  ✅ ${String(w.name).slice(0, 28).padEnd(30)} roles=${r.catalogRoles} principales=${r.principalRoles}`);
      ok++;
    } catch (e) {
      console.log(`  ❌ ${String(w.name).slice(0, 28).padEnd(30)} ${(e as Error).message.slice(0, 140)}`);
      fallos++;
    }
  }

  // El gate: que el principal nuevo exista de verdad en la tabla de grants. Que
  // la siembra no lance NO prueba que haya escrito lo que se esperaba.
  const nuevos = ROLES_DE_PRINCIPAL.flatMap((r) => r.principals);
  const { data: vistos } = await supabaseAdmin
    .from('principal_role_members')
    .select('principal_id')
    .in('principal_id', nuevos);
  const presentes = new Set((vistos ?? []).map((v) => v.principal_id as string));
  console.log(`\n═══ GATE ═══`);
  for (const p of new Set(nuevos)) {
    console.log(`  ${presentes.has(p) ? '✅' : '❌'} ${p}`);
  }
  console.log(`\nresultado: ${ok} ok · ${fallos} fallos`);
  if (fallos || [...new Set(nuevos)].some((p) => !presentes.has(p))) process.exit(1);
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
