#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ N·6 — ¿QUÉ CUESTA DE VERDAD `catalog = warehouse`?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n6-coste-de-la-mudanza.ts
//
// ── LO QUE N·6 ERA, Y LO QUE ES AHORA ───────────────────────────────────────
//
// N·6 se planteó como «adoptar el mapeo canónico: el catálogo del usuario ES un
// warehouse de Lakekeeper». Era una pregunta de NOMBRES.
//
// ⭐ Pero N·1 y N·4 ya resolvieron los nombres: el namespace físico es
// `{env}.w_{workspace}` y la taxonomía vive en Index. La tenencia YA está expresada en
// el namespace, y OpenFGA hereda jerárquicamente sobre namespaces.
//
// ⇒ Lo que queda de N·6 no es naming: es **AISLAMIENTO DE ALMACENAMIENTO** — prefijo
// propio en R2, credencial propia, residencia. Que es exactamente lo que el código ya
// modela como opt-in por inquilino (`dedicated_storage`, `jurisdiction`).
//
// ── Y LA PREGUNTA QUE DECIDE, MEDIDA AQUÍ ───────────────────────────────────
//
// El coste de cómputo ya se descartó (N·1: ~1 s por catálogo, perezoso). El obstáculo
// que queda es la MUDANZA — y hay una propiedad de la cara que la hace todo-o-nada:
//
//     prefijoDestino = tenantUpstreamPrefix(workspaceId) ?? upstreamPrefix()
//
// se resuelve **por PETICIÓN y por INQUILINO**, no por tabla. ⇒ un inquilino no puede
// estar a caballo entre dos warehouses: en cuanto `isDedicated` sea cierto, TODAS sus
// peticiones van al warehouse propio, y lo que siga en el compartido **deja de ser
// alcanzable**. Es lo que ya le pasó a 15 tablas en `carbon-test-w-*`.
//
//   ① cuántas tablas quedarían inalcanzables por inquilino si se enciende
//   ② cuánto pesa la mudanza (filas, como proxy del byte)
//   ③ ⭐ el control: ¿hay algún inquilino donde encenderlo sea GRATIS?
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ N·6 · ¿qué cuesta de verdad la mudanza?\n');

  const { data: ws } = (await supabaseAdmin.from('workspaces').select('id, name')) as any;
  const { data: tw } = (await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_name, state, dedicated_storage, jurisdiction')) as any;
  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('workspace_id, name, row_count, iceberg_namespace').limit(3000)) as any;

  const porWs = new Map<string, any[]>();
  for (const d of ds ?? []) porWs.set(d.workspace_id, [...(porWs.get(d.workspace_id) ?? []), d]);
  const twPorWs = new Map((tw ?? []).map((t: any) => [t.workspace_id, t]));

  console.log(`  ${'inquilino'.padEnd(24)} ${'tablas'.padStart(7)} ${'filas'.padStart(12)}   encender le costaría`);
  console.log(`  ${'─'.repeat(24)} ${'─'.repeat(7)} ${'─'.repeat(12)}   ${'─'.repeat(28)}`);

  let gratis = 0;
  let conCoste = 0;
  let filasTotales = 0;
  for (const w of ws ?? []) {
    const suyos = porWs.get(w.id) ?? [];
    const filas = suyos.reduce((a: number, d: any) => a + (Number(d.row_count) || 0), 0);
    const t: any = twPorWs.get(w.id);
    const yaDedicado = Boolean(t?.dedicated_storage);
    filasTotales += filas;
    // ⭐ El coste NO es el número de warehouses: es cuántas tablas se quedarían del
    // lado equivocado. Con 0 tablas, encenderlo es un UPDATE de un booleano.
    const veredicto = yaDedicado
      ? 'ya dedicado'
      : suyos.length === 0
        ? '✅ GRATIS (no tiene nada)'
        : `⛔ ${suyos.length} tablas INALCANZABLES`;
    if (!yaDedicado && suyos.length === 0) gratis++;
    if (!yaDedicado && suyos.length > 0) conCoste++;
    console.log(`  ${String(w.name ?? '').slice(0, 22).padEnd(24)} ${String(suyos.length).padStart(7)} ${String(filas).padStart(12)}   ${veredicto}`);
  }

  console.log(`\n${'─'.repeat(72)}`);
  console.log(`  inquilinos donde encender es GRATIS ..... ${gratis}`);
  console.log(`  inquilinos donde exige MUDAR datos ...... ${conCoste}`);
  console.log(`  filas a copiar si se hace entero ........ ${filasTotales}`);
  console.log(`${'─'.repeat(72)}`);
  console.log('  ⚠️ La cara resuelve el warehouse POR INQUILINO, no por tabla, así que no');
  console.log('     hay versión incremental: encenderlo deja atrás TODO lo que ya existe.');
  console.log('     Es lo que ya le pasó a 15 tablas en `carbon-test-w-*`.\n');
}

main().catch((e) => { console.error(e); process.exit(2); });
