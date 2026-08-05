#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/p2-duck-tenant-routing-gate.ts
//
// P2 · El gate del enrutado por inquilino de `duck-server`.
// Approach: docs/architecture/duck-server-tenant-warehouse-routing.md §7·F-A
//           docs/architecture/substrate-critique-distributed-engine.md §6·P2
//
// Contesta tres preguntas contra el servicio VIVO, y la tercera es la que
// gobierna si el enrutado se puede encender:
//
//   ① sin `warehouse` todo sigue igual                (P2 no toca a nadie)
//   ② con el warehouse SERVIDO, la query pasa         (no-op explicito)
//   ③ ⭐ con un warehouse AJENO → 409, no 200          (no hay sustitucion muda)
//   ④ ⭐⭐ ¿el warehouse del inquilino tiene TABLAS?    (el bloqueante: P5)
//
// ④ no es una comprobacion del codigo: es del TERRENO. Medido el 2026-08-05, los
// ocho warehouses de inquilino estan `active` y VACIOS — P1 los creo, P5 (mover
// las tablas que ya existen) nunca ocurrio. Encender el enrutado hoy dejaria al
// unico workspace con datos mirando un espacio sin namespaces.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/p2-duck-tenant-routing-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { signWorkspaceToken } from '../../lib/warehouse/query/duck-client';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

const URL_DUCK = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');

async function query(ws: string, body: Record<string, unknown>) {
  const res = await fetch(`${URL_DUCK}/query`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${signWorkspaceToken(ws, 'p2-gate')}`,
    },
    body: JSON.stringify({ format: 'json', ...body }),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

/** Los namespaces de un warehouse, preguntandoselo al catalogo. */
async function namespacesDe(warehouse: string): Promise<string[] | string> {
  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '').replace(/\/catalog$/, '');
  const jwt = await upstreamToken(process.env);
  const H = { authorization: `Bearer ${jwt}` };
  const cfg = await fetch(`${base}/catalog/v1/config?warehouse=${encodeURIComponent(warehouse)}`, { headers: H });
  if (!cfg.ok) return `config ${cfg.status}`;
  // ⚠️ El `prefix` viene en `defaults`, NO en `overrides`. Buscarlo en el sitio
  // equivocado da `undefined` y Lakekeeper contesta «WarehouseId is not a valid
  // UUID» — un error que suena a permisos y es una ruta mal construida.
  const prefix = ((await cfg.json()) as any)?.defaults?.prefix;
  if (!prefix) return 'sin prefix en /v1/config';
  const ns = await fetch(`${base}/catalog/v1/${prefix}/namespaces`, { headers: H });
  if (!ns.ok) return `namespaces ${ns.status}`;
  return (((await ns.json()) as any).namespaces ?? []).map((n: string[]) => n.join('.'));
}

async function main() {
  console.log('═══ P2 · ENRUTADO POR INQUILINO DE duck-server ═══\n');
  if (!URL_DUCK || !process.env.DUCK_JWT_SECRET) {
    console.log('❌ faltan DUCK_SERVER_URL / DUCK_JWT_SECRET');
    process.exit(1);
  }

  const salud = await (await fetch(`${URL_DUCK}/health`)).json() as any;
  const servido = salud.warehouse;
  if (!servido) {
    console.log('❌ /health no publica `warehouse` — el build desplegado es anterior a P2');
    process.exit(1);
  }
  console.log(`duck-server sirve el warehouse: ${servido}\n`);

  // El inquilino real con más datasets: el que se rompería primero.
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const { rows } = await c.query(`
    select tw.workspace_id, tw.warehouse_name, tw.state, w.name as ws,
           (select count(*)::int from datasets d where d.workspace_id = tw.workspace_id) as datasets
      from tenant_warehouses tw left join workspaces w on w.id = tw.workspace_id
     where tw.state = 'active'
     order by datasets desc limit 1`);
  await c.end();
  const inquilino = rows[0];
  if (!inquilino) { console.log('❌ no hay ningún tenant_warehouse activo'); process.exit(1); }
  console.log(`inquilino de referencia: «${inquilino.ws}» · ${inquilino.warehouse_name} · ${inquilino.datasets} datasets\n`);

  const WS = inquilino.workspace_id as string;
  const SQL = 'SELECT 1 AS n';

  // ── ① sin warehouse ────────────────────────────────────────────────────────
  console.log('① sin `warehouse` — el comportamiento de siempre');
  const a = await query(WS, { sql: SQL });
  a.status === 200 ? ok('200', `${a.body?.rows?.length ?? 0} fila(s)`) : ko(`${a.status}`, JSON.stringify(a.body).slice(0, 150));

  // ── ② el warehouse servido ─────────────────────────────────────────────────
  console.log('\n② con el warehouse SERVIDO — no-op explícito');
  const b = await query(WS, { sql: SQL, warehouse: servido });
  b.status === 200 ? ok('200') : ko(`${b.status}`, JSON.stringify(b.body).slice(0, 150));

  // ── ③ ⭐ el warehouse ajeno ─────────────────────────────────────────────────
  console.log('\n③ ⭐ con el warehouse del INQUILINO — debe rechazar, no sustituir');
  const d = await query(WS, { sql: SQL, warehouse: inquilino.warehouse_name });
  if (d.status === 409 && d.body?.detail?.error_type === 'warehouse_no_servido') {
    ok('409 warehouse_no_servido', `servido=${d.body.detail.warehouse_servido}`);
  } else if (d.status === 200) {
    ko('200 con un warehouse que NO sirve', 'sustitución silenciosa — es la fuga que P2 cierra');
  } else {
    ko(`${d.status}`, JSON.stringify(d.body).slice(0, 200));
  }

  // ── ④ ⭐⭐ el terreno: ¿hay algo en el warehouse del inquilino? ──────────────
  console.log('\n④ ⭐⭐ EL BLOQUEANTE — ¿el warehouse del inquilino tiene tablas?');
  const nsInq = await namespacesDe(inquilino.warehouse_name);
  const nsCom = await namespacesDe(servido);
  console.log(`   compartido «${servido}»: ${Array.isArray(nsCom) ? nsCom.join(', ') || '(vacío)' : nsCom}`);
  console.log(`   inquilino «${inquilino.warehouse_name}»: ${Array.isArray(nsInq) ? nsInq.join(', ') || '(VACÍO)' : nsInq}`);
  if (Array.isArray(nsInq) && nsInq.length === 0) {
    console.log('   ⛔ VACÍO — encender `DUCK_TENANT_WAREHOUSE_ROUTING` hoy dejaría a esta');
    console.log('      organización sin ver ninguna de sus tablas. El gate de P2 no es');
    console.log('      código: es P5 (mover las tablas al espacio del inquilino).');
  } else if (Array.isArray(nsInq)) {
    ok('el warehouse del inquilino tiene namespaces', nsInq.join(', '));
  }

  console.log(`\n${'═'.repeat(60)}`);
  console.log(`   ${pass} ✅   ${fail} ❌`);
  console.log(
    Array.isArray(nsInq) && nsInq.length === 0
      ? '\n   El camino está construido y APAGADO, que es lo correcto hoy.'
      : '\n   Terreno listo: el enrutado se puede evaluar.',
  );
  return fail > 0 ? 1 : 0;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(e); process.exit(1); });
