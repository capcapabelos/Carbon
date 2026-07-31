#!/usr/bin/env tsx
// scripts/dataspaces/warehouse-p3-soft-delete.ts
// ═══════════════════════════════════════════════════════════════════════════════
// P3 · Poner una RED bajo el `DROP TABLE` del warehouse.
//
// Hoy el warehouse está en `delete-profile: hard`: un `DROP` borra de verdad, sin
// ventana de recuperación. Con tablas de KB es una anécdota; con el target de
// petabytes es una pérdida irreversible a un comando de distancia.
//
// ── Por qué 7 días y no un número inventado ────────────────────────────────────
// Es el consenso medido de la industria (warehouse-industry-baselines.md):
//   · Databricks  UNDROP 7 días por defecto, configurable a 0 o 7-30 — NO permite
//                 1..6, y advierte de que por debajo de 7 se corrompen las
//                 transacciones largas en vuelo. No es prudencia: es correctitud.
//   · Snowflake   Time Travel (defecto 1 día) + Fail-safe de 7 días NO configurable.
//
// ⚠️ Y la diferencia que más pesa: **nosotros no tenemos Fail-safe.** No hay un
// proveedor detrás que pueda rescatar lo que se pasó de la ventana. La retención que
// se configure aquí es el ÚNICO colchón que existe.
//
// Correr:  npx tsx scripts/dataspaces/warehouse-p3-soft-delete.ts [--apply]
// Sin `--apply` sólo informa: no cambia nada.
// ═══════════════════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RETENTION_DAYS = 7;
const RETENTION_SECONDS = RETENTION_DAYS * 24 * 60 * 60; // 604.800

function env(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const f = readFileSync(join(__dirname, '..', '..', '.env.local'), 'utf-8');
    for (const line of f.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* noop */ }
  return undefined;
}

const BASE = (env('LAKEHOUSE_REST_URI') ?? '').replace(/\/$/, '').replace(/\/catalog$/, '');

async function token(): Promise<string> {
  const uri = env('LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  const cred = env('LAKEHOUSE_CATALOG_CREDENTIAL');
  if (!uri || !cred || uri.includes('PLACEHOLDER')) throw new Error('faltan credenciales OIDC del catálogo');
  const [id, secret] = cred.split(':');
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: id!, client_secret: secret!,
      scope: env('LAKEHOUSE_CATALOG_SCOPE') ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`OIDC ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

interface Warehouse {
  id: string;
  name: string;
  'delete-profile'?: { type: string; 'expiration-seconds'?: number };
}

async function loadWarehouses(tok: string): Promise<Warehouse[]> {
  const r = await fetch(`${BASE}/management/v1/warehouse`, {
    headers: { Authorization: `Bearer ${tok}` },
  });
  if (!r.ok) throw new Error(`GET warehouse ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { warehouses?: Warehouse[] }).warehouses ?? [];
}

const describe = (w: Warehouse): string => {
  const dp = w['delete-profile'];
  if (!dp) return 'sin delete-profile';
  if (dp.type === 'soft') {
    const s = dp['expiration-seconds'] ?? 0;
    return `soft · ${(s / 86400).toFixed(1)} días (${s}s)`;
  }
  return dp.type;
};

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  console.log('═══ P3 · red bajo el DROP del warehouse ═══');
  console.log(`Lakekeeper: ${BASE}`);
  console.log(`objetivo:   soft · ${RETENTION_DAYS} días (${RETENTION_SECONDS}s)\n`);

  const tok = await token();
  const before = await loadWarehouses(tok);

  console.log('── ANTES ──');
  for (const w of before) console.log(`   ${w.name.padEnd(16)} ${describe(w)}`);
  console.log('');

  const pending = before.filter((w) => {
    const dp = w['delete-profile'];
    return !(dp?.type === 'soft' && dp['expiration-seconds'] === RETENTION_SECONDS);
  });

  if (pending.length === 0) {
    console.log('✅ Todos los warehouses ya tienen la red puesta. Nada que hacer.');
    return;
  }

  if (!apply) {
    console.log(`Se cambiarían ${pending.length} warehouse(s): ${pending.map((w) => w.name).join(', ')}`);
    console.log('\n(ejecución en seco — vuelve a correr con --apply para aplicarlo)');
    return;
  }

  for (const w of pending) {
    const r = await fetch(`${BASE}/management/v1/warehouse/${w.id}/delete-profile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        'delete-profile': { type: 'soft', 'expiration-seconds': RETENTION_SECONDS },
      }),
    });
    if (!r.ok) {
      console.error(`   ⛔ ${w.name}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      process.exitCode = 1;
      continue;
    }
    console.log(`   aplicado a ${w.name}`);
  }

  // ── La verificación: NO basta con que el POST devuelva 2xx ──
  // Es la lección que esta plataforma ha aprendido tres veces: hay que mirar el
  // RESULTADO. Un `delete-profile` que dijera `soft` con expiración 0 sería PEOR que
  // `hard`, porque parece que protege.
  console.log('\n── DESPUÉS (releído del catálogo) ──');
  const after = await loadWarehouses(tok);
  let ok = true;
  for (const w of after) {
    const dp = w['delete-profile'];
    const good = dp?.type === 'soft' && dp['expiration-seconds'] === RETENTION_SECONDS;
    if (!good) ok = false;
    console.log(`   ${good ? '✅' : '⛔'} ${w.name.padEnd(16)} ${describe(w)}`);
  }

  console.log('');
  if (ok) {
    console.log(`✅ P3 APLICADO — un DROP es recuperable durante ${RETENTION_DAYS} días.`);
    console.log('   Recuerda: no hay Fail-safe detrás. Ésta es la única red.');
  } else {
    console.log('⛔ El catálogo NO refleja lo pedido. Revisa lo marcado arriba.');
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
