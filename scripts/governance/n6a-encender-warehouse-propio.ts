#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ N·6·a — EL WAREHOUSE PROPIO, DONDE ES GRATIS
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n6a-encender-warehouse-propio.ts
//   … --aplicar    para ejecutarlo (por defecto simula)
//
// ── LO QUE HACE, Y POR QUÉ SÓLO ESO ─────────────────────────────────────────
//
// Enciende `dedicated_storage` **únicamente en los inquilinos SIN NINGUNA TABLA**.
//
// ⛔ Y se NIEGA a tocar los que tienen datos, a propósito. La cara resuelve el
// warehouse **por inquilino y por petición**, no por tabla:
//
//     prefijoDestino = tenantUpstreamPrefix(workspaceId) ?? upstreamPrefix()
//
// ⇒ no hay versión incremental. En cuanto `isDedicated` sea cierto, TODAS las
// peticiones de ese inquilino van a su warehouse, y lo que siga en el compartido
// **deja de ser alcanzable**. Ya le pasó a 15 tablas en `carbon-test-w-*`: existen, y
// la puerta no llega. Un flag que parece un interruptor y es una mudanza.
//
// ── POR QUÉ ESTO SIGUE MERECIENDO LA PENA ───────────────────────────────────
//
// Porque es forward-only y gratis: cada inquilino vacío que se encienda hoy **nace ya**
// en el mapeo canónico —su propio warehouse, su propio prefijo en R2, su propia
// credencial acotada— sin mover un byte. Es la única parte de N·6 que no cuesta una
// migración, y no hacerla ahora sólo garantiza que mañana cueste más.
//
// ⚠️ Lo que NO resuelve: el inquilino que ya tiene 123 tablas. Ése exige copiar bytes
// (Lakekeeper valida el `key-prefix` antes de leer la metadata ⇒ `register_table` no
// adopta cross-warehouse) y es decisión del owner, no de este script.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';

const APLICAR = process.argv.includes('--aplicar');

async function main(): Promise<void> {
  console.log(`\n⭐⭐ N·6·a · el warehouse propio, donde es gratis   ${APLICAR ? '(APLICANDO)' : '(simulación — usa --aplicar)'}\n`);

  const { data: tw, error } = (await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_name, warehouse_id, state, dedicated_storage, jurisdiction')) as any;
  if (error) { console.error(`⛔ tenant_warehouses: ${error.message}`); process.exit(2); }

  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('workspace_id').limit(3000)) as any;
  const conDatos = new Map<string, number>();
  for (const d of ds ?? []) conDatos.set(d.workspace_id, (conDatos.get(d.workspace_id) ?? 0) + 1);

  let encendidos = 0;
  const rechazados: string[] = [];
  for (const t of tw ?? []) {
    const n = conDatos.get(t.workspace_id) ?? 0;
    const ya = Boolean(t.dedicated_storage);
    const listo = t.state === 'active' && Boolean(t.warehouse_id);

    if (ya) { console.log(`  · ${t.warehouse_name}\n      ya dedicado — nada que hacer`); continue; }
    if (!listo) { console.log(`  · ${t.warehouse_name}\n      ⛔ no está listo (state=${t.state} id=${t.warehouse_id ? 'sí' : 'NO'})`); continue; }
    if (n > 0) {
      console.log(`  · ${t.warehouse_name}\n      ⛔ NO SE TOCA: tiene ${n} tablas en el compartido que quedarían inalcanzables`);
      rechazados.push(`${t.workspace_id} (${n} tablas)`);
      continue;
    }

    console.log(`  · ${t.warehouse_name}\n      ✅ vacío ⇒ encender es gratis`);
    if (APLICAR) {
      const { error: e } = await supabaseAdmin
        .from('tenant_warehouses')
        .update({ dedicated_storage: true })
        .eq('workspace_id', t.workspace_id);
      if (e) { console.log(`      ⛔ falló: ${e.message}`); continue; }
      // ⭐ Se COMPRUEBA releyendo. Que el UPDATE no lance no significa que haya cambiado
      // nada — es la lección que dejó el reconciliador de N·3·a con su falso verde.
      const { data: post } = (await supabaseAdmin
        .from('tenant_warehouses').select('dedicated_storage')
        .eq('workspace_id', t.workspace_id).maybeSingle()) as any;
      if (post?.dedicated_storage) { encendidos++; console.log('      🏁 VERIFICADO: dedicated_storage = true'); }
      else console.log('      ⛔ NO cambió — la fila sigue diciendo false');
    }
  }

  console.log(`\n${'─'.repeat(72)}`);
  console.log(APLICAR
    ? `  🏁 encendidos y verificados: ${encendidos}`
    : '  (simulación: no se ha tocado nada. Añade --aplicar.)');
  if (rechazados.length) {
    console.log(`\n  ⚠️ NO tocados por tener datos (exigen mudanza, decisión del owner):`);
    for (const r of rechazados) console.log(`     · ${r}`);
  }
  console.log(`${'─'.repeat(72)}\n`);
}

main().catch((e) => { console.error(e); process.exit(2); });
