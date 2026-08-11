#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ N·3·a · RECONCILIAR EL TOKEN DE ENTORNO
//
//   # ver qué haría, sin tocar nada (por defecto):
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n3a-reconciliar-token.ts
//   # aplicarlo:
//   … n3a-reconciliar-token.ts --aplicar
//
// Approach: docs/architecture/namespace-paradigm-approach.md §5 (N·3·a).
//
// ── QUÉ ARREGLA ─────────────────────────────────────────────────────────────
//
// `n3a-token-de-entorno.ts` midió que 4 inquilinos están provisionados como
// `carbon-test-w-…` y 4 como `carbon-prod-w-…`, **en el mismo Lakekeeper y desde el
// mismo producto**. El token se acuña PERMANENTE en el namespace de cada tabla que
// nazca (`datasets.iceberg_namespace`), así que acuñar con esa deriva encima dejaría
// namespaces `prod.*` dentro de warehouses `test` — funciona, y es un sinsentido
// para siempre.
//
// ── LO QUE HACE, Y LO QUE NO ────────────────────────────────────────────────
//
//   HACE   · provisiona el warehouse que falta bajo el token elegido (idempotente)
//          · reapunta la fila de `tenant_warehouses` al nuevo
//   NO HACE· NO borra el warehouse viejo ni sus tablas
//          · NO mueve datos — mover entre warehouses es COPIAR BYTES (Lakekeeper
//            valida el `key-prefix` antes de leer la metadata ⇒ `register_table`
//            no adopta cross-warehouse)
//
// ⚠️⚠️ Y POR ESO DECLARA LO QUE DEJA ATRÁS. Medido el 2026-08-11: dos warehouses
// `test` contienen **15 tablas** que la cara ya no alcanza hoy (`isDedicated`=false
// para todos, así que sirve el compartido). Reapuntar no las pierde —siguen donde
// están— pero tampoco las recupera. Se enumeran antes de tocar nada: un
// reconciliador que no dice qué abandona es un borrado con otro nombre.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { provisionTenantWarehouse, tenantWarehouseName } from '../../lib/storage/tenant-warehouse';

const APLICAR = process.argv.includes('--aplicar');
const TOKEN = process.env.N3A_TOKEN ?? 'prod';

const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';

let _t: string | null = null;
async function tok(): Promise<string> {
  if (_t) return _t;
  const [i, s] = CRED.split(':');
  const r = await fetch(OAUTH, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: i!, client_secret: s!, scope: 'openid' }),
  });
  if (!r.ok) throw new Error(`OAuth ${r.status}`);
  _t = (await r.json()).access_token as string;
  return _t;
}

/** Qué hay dentro de un warehouse, con nombre y todo. Un conteo no basta: lo que se
 *  abandona hay que poder mirarlo. */
async function contenido(warehouse: string): Promise<string[]> {
  const h = { authorization: `Bearer ${await tok()}` };
  const rc = await fetch(`${URI}/v1/config?warehouse=${encodeURIComponent(warehouse)}`, { headers: h });
  if (!rc.ok) return [`⛔ no se pudo mirar (config ${rc.status})`];
  const cfg = await rc.json() as any;
  const p = cfg.overrides?.prefix ?? cfg.defaults?.prefix ?? '';
  const base = p ? `${URI}/v1/${p}` : `${URI}/v1`;
  const out: string[] = [];
  const rec = async (padre?: string[]): Promise<void> => {
    const q = padre?.length ? `?parent=${padre.map(encodeURIComponent).join('%1F')}` : '';
    const r = await fetch(`${base}/namespaces${q}`, { headers: h });
    if (!r.ok) return;
    for (const ns of ((await r.json()).namespaces ?? []) as string[][]) {
      const rt = await fetch(`${base}/namespaces/${ns.map(encodeURIComponent).join('%1F')}/tables`, { headers: h });
      const n = rt.ok ? ((await rt.json()).identifiers ?? []).length : 0;
      if (n) out.push(`${ns.join('.')} (${n} tablas)`);
      await rec(ns);
    }
  };
  await rec();
  return out;
}

async function main(): Promise<void> {
  console.log(`\n⭐⭐ N·3·a · reconciliar el token → ${JSON.stringify(TOKEN)}   ${APLICAR ? '(APLICANDO)' : '(simulación — usa --aplicar)'}\n`);

  const { data: filas, error } = await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_id, warehouse_name, state');
  if (error) { console.error(`⛔ tenant_warehouses: ${error.message}`); process.exit(2); }

  // El token se lee del NOMBRE con el que se acuñó, no se recalcula con la fórmula:
  // lo que hay que comparar es con qué se provisionó de verdad (regla de P·3-bis).
  const derivados = (filas ?? []).filter((f: any) => {
    const m = /^carbon-([a-z][a-z0-9]*)-w-[0-9a-f]{32}$/.exec(String(f.warehouse_name ?? ''));
    return (m?.[1] ?? '') !== TOKEN;
  }) as any[];

  if (!derivados.length) {
    console.log(`  ✅ nada que reconciliar: los ${(filas ?? []).length} inquilinos ya están bajo ${TOKEN}.\n`);
    process.exit(0);
  }

  console.log(`  ${derivados.length} inquilinos a reconciliar:\n`);
  for (const f of derivados) {
    const destino = tenantWarehouseName(f.workspace_id, { ...process.env, LAKEHOUSE_ENV: TOKEN });
    console.log(`  · ${f.workspace_id}`);
    console.log(`      de : ${f.warehouse_name}`);
    console.log(`      a  : ${destino}`);
    const dentro = await contenido(String(f.warehouse_name));
    if (dentro.length) {
      console.log(`      ⚠️ SE QUEDA ATRÁS en el viejo (no se borra, no se mueve):`);
      for (const d of dentro) console.log(`           ${d}`);
    } else {
      console.log('      ✅ el viejo está vacío: reconciliar cuesta cero');
    }

    if (APLICAR) {
      try {
        // ⚠️⚠️ `provisionTenantWarehouse` es IDEMPOTENTE POR WORKSPACE, no por token:
        // lleva un early-return —*«si ya está activo, no se toca nada»*— y devuelve la
        // fila vieja **sin mirar el token que le pases**. La primera versión de este
        // script lo llamaba a pelo y cantó 🏁 cuatro veces sin cambiar nada.
        // ⇒ hay que sacar la fila de `active` para que el provisionador vuelva a
        // trabajar. El estado intermedio es SEGURO: con `state != active`,
        // `isDedicated()` es falso y la cara sigue sirviendo el compartido —
        // exactamente lo que ya hacía.
        const { error: eReset } = await supabaseAdmin
          .from('tenant_warehouses')
          .update({ state: 'provisioning', warehouse_name: destino, warehouse_id: null })
          .eq('workspace_id', f.workspace_id);
        if (eReset) throw new Error(`no se pudo abrir la fila: ${eReset.message}`);

        await provisionTenantWarehouse(f.workspace_id, {
          createdBy: 'n3a-reconciliar',
          env: { ...process.env, LAKEHOUSE_ENV: TOKEN } as NodeJS.ProcessEnv,
        });

        // ⭐⭐ Y SE COMPRUEBA EL RESULTADO, no que la llamada no lanzara. Ésa es
        // literalmente la regla que este script incumplió en su primera corrida:
        // «no basta con que el comando no falle, hay que mirar el RESULTADO».
        const { data: despues } = await supabaseAdmin
          .from('tenant_warehouses')
          .select('warehouse_name, warehouse_id, state')
          .eq('workspace_id', f.workspace_id)
          .maybeSingle();
        const casa = (despues as any)?.warehouse_name === destino && Boolean((despues as any)?.warehouse_id);
        console.log(casa
          ? `      🏁 VERIFICADO → ${(despues as any).warehouse_name} (${(despues as any).warehouse_id}) · state=${(despues as any).state}`
          : `      ⛔ NO reapuntó · la fila dice ${JSON.stringify((despues as any)?.warehouse_name)} · state=${(despues as any)?.state}`);
      } catch (e) {
        console.log(`      ⛔ falló: ${(e as Error).message.slice(0, 200)}`);
      }
    }
    console.log('');
  }

  if (!APLICAR) {
    console.log('  (simulación: no se ha tocado nada. Añade --aplicar para ejecutarlo.)\n');
  } else {
    console.log('  ⇒ comprueba con:  npx dotenv -e .env.local -- npx tsx \\');
    console.log('     scripts/governance/n3a-token-de-entorno.ts\n');
  }
}

main().catch((e) => { console.error(e); process.exit(2); });
