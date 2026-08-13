#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ D·4 · LA REPARACIÓN — con el derivador como autoridad.
//
//   ensayo:    npx dotenv -e .env.local -- npx tsx scripts/storage/d4-reparar-tenencia.ts
//   aplicar:   $env:D4_APPLY="1"; npx dotenv -e .env.local -- npx tsx …
//
// Approach: docs/architecture/tenencia-derivada-approach.md
//
// ── QUÉ REPARA, Y QUÉ NO ─────────────────────────────────────────────────────
// Escribe UNA cosa: que lo almacenado en `tenant_warehouses` coincida con lo que
// el derivador deduce de `(workspaceId, env)`. Nada más.
//
//   ✅ `key_prefix` / `warehouse_name`  → se ponen a su valor DERIVADO
//   ⛔ `dedicated_storage`              → NO se toca: si un inquilino debe tener
//      espacio propio es una decisión de producto (D·7), no una divergencia
//   ⛔ los BYTES                         → no se mueve ni se borra ninguno
//
// ── ⭐ POR QUÉ EL `env` ES `prod`, Y NO SE ADIVINA ───────────────────────────
// D·3 lo dejó decidido con evidencia, no con criterio:
//   · Lakekeeper conoce los 8 `carbon-prod-w-…` que Index nombra (D·2 ⑤);
//   · ningún inquilino tiene bytes bajo un prefijo dedicado — los 123 datasets
//     viven en `warehouse/<uuid>/`, el espacio del compartido;
//   · ⇒ **cambiar el prefijo no mueve nada**, porque nada lo usa todavía.
// Se puede forzar otro con `D4_ENV`, y entonces el script lo dice en la cabecera.
//
// ── ⚠️ LO QUE DEJA DETRÁS, Y SE DICE ─────────────────────────────────────────
// D·3 midió residuo bajo `test/w_…` (17 y 51 objetos, de ensayos de aislamiento) y
// cuatro warehouses `carbon-test-w-…` que nadie reclama. **Esto no los toca.**
// Borrar bytes es una operación distinta, con otra confirmación — y se listan al
// final para que no queden en silencio.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { coordenadasDeInquilino, divergencias } from '@/lib/storage/tenant-coordinates';

const APPLY = process.env.D4_APPLY === '1';
const ENV = (process.env.D4_ENV ?? 'prod').trim();

async function main(): Promise<void> {
  console.log(`\n⭐⭐ D·4 · reparación de tenencia — env='${ENV}'${ENV === 'prod' ? ' (el que D·3 dejó decidido)' : '  ⚠️ FORZADO por D4_ENV'}`);
  console.log(`   modo: ${APPLY ? '🔴 APLICAR' : '🟢 ENSAYO (nada se escribe) — pon D4_APPLY=1 para aplicar'}\n`);

  const { data, error } = await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_name, key_prefix, dedicated_storage');
  if (error) throw new Error(`tenant_warehouses: ${error.message}`);
  const filas = data ?? [];

  const { data: ds } = await supabaseAdmin
    .from('datasets').select('workspace_id').not('workspace_id', 'is', null);
  const nPorWs = new Map<string, number>();
  for (const d of ds ?? []) nPorWs.set(d.workspace_id as string, (nPorWs.get(d.workspace_id as string) ?? 0) + 1);

  let aReparar = 0;
  let yaBien = 0;
  const plan: { ws: string; campo: string; de: string | null; a: string }[] = [];

  for (const f of filas) {
    const ws = f.workspace_id as string;
    const c = coordenadasDeInquilino(ws, ENV);
    const div = divergencias(c, {
      warehouseName: f.warehouse_name as string | null,
      keyPrefix: f.key_prefix as string | null,
    });
    if (!div.length) { yaBien++; continue; }
    aReparar++;
    console.log(`  ${ws.slice(0, 8)}  (${nPorWs.get(ws) ?? 0} datasets · ${f.dedicated_storage ? 'dedicado' : 'compartido'})`);
    for (const d of div) {
      const campo = d.codificacion === 'keyPrefix' ? 'key_prefix' : 'warehouse_name';
      console.log(`     ${campo}:  '${d.encontrado}'  →  '${d.esperado}'   [${d.motivo}]`);
      plan.push({ ws, campo, de: d.encontrado, a: d.esperado });
    }
  }

  console.log(`\n  ${filas.length} filas · ${yaBien} ya coherentes · ${aReparar} a reparar (${plan.length} campos)\n`);

  if (!plan.length) {
    console.log('  ✅ nada que reparar.\n');
    return;
  }

  if (!APPLY) {
    console.log('  🟢 ENSAYO — no se ha escrito nada. Repite con D4_APPLY=1.\n');
  } else {
    console.log('  🔴 aplicando…\n');
    for (const f of filas) {
      const ws = f.workspace_id as string;
      const c = coordenadasDeInquilino(ws, ENV);
      const cambios = plan.filter((p) => p.ws === ws);
      if (!cambios.length) continue;
      const patch: Record<string, string> = {};
      for (const p of cambios) patch[p.campo] = p.campo === 'key_prefix' ? c.keyPrefix : c.warehouseName;
      const { error: e } = await supabaseAdmin
        .from('tenant_warehouses').update(patch).eq('workspace_id', ws);
      console.log(`     ${e ? '⛔' : '✅'} ${ws.slice(0, 8)}  ${Object.keys(patch).join(', ')}${e ? ' — ' + e.message : ''}`);
    }

    // ⭐ CONTROL NEGATIVO, en la misma pasada: se vuelve a LEER y se vuelve a
    // derivar. Un script que informa de lo que INTENTÓ escribir no prueba nada;
    // sólo la relectura dice que quedó.
    const { data: despues } = await supabaseAdmin
      .from('tenant_warehouses').select('workspace_id, warehouse_name, key_prefix');
    let quedan = 0;
    for (const f of despues ?? []) {
      const ws = f.workspace_id as string;
      quedan += divergencias(coordenadasDeInquilino(ws, ENV), {
        warehouseName: f.warehouse_name as string | null,
        keyPrefix: f.key_prefix as string | null,
      }).length;
    }
    console.log(`\n  ${quedan === 0 ? '✅' : '⛔'} divergencias tras releer: ${quedan}\n`);
  }

  // ── Lo que NO se toca, dicho ─────────────────────────────────────────────
  console.log('─'.repeat(74));
  console.log('  ⚠️ Lo que esto NO ha tocado, y sigue ahí:\n');
  console.log('     · el residuo bajo `test/w_…` (D·3: 17 objetos en 7b500f4d, 51 en cccc70a5)');
  console.log('     · los 4 warehouses `carbon-test-w-…` que ninguna fila reclama (D·2 ⑤·bis)');
  console.log('     · los 116 datasets cuyo namespace no es el de su inquilino (D·2 ④)');
  console.log('\n     Borrar bytes es otra operación, con otra confirmación. Se listan para');
  console.log('     que no queden en silencio, que es como se convierten en deriva.\n');
}

main().catch((e) => { console.error(e); process.exit(2); });
